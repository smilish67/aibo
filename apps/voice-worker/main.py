"""FastAPI entrypoint for the isolated Aibo voice worker."""
from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from typing import Iterator

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile as StarletteUploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException

from backends import VoiceEngine
from characters import CharacterRegistry
from config import VALID_LANGUAGES, WorkerConfig
from schemas import PreloadRequest, SpeakRequest

logger = logging.getLogger("aibo.voice_worker")


class ApiError(Exception):
    def __init__(self, status: int, code: str) -> None:
        super().__init__(code)
        self.status = status
        self.code = code


def _error_response(status: int, code: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"code": code, "status": status})


def create_app(config: WorkerConfig | None = None) -> FastAPI:
    cfg = config or WorkerConfig.from_env()
    registry = CharacterRegistry(cfg.character_root)
    engine = VoiceEngine(cfg)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if cfg.preload:
            try:
                await run_in_threadpool(engine.preload, cfg.preload)
            except Exception as exc:
                logger.warning("Startup preload failed (%s).", type(exc).__name__)
        yield

    app = FastAPI(
        title="Aibo Voice Worker",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    app.state.config = cfg
    app.state.registry = registry
    app.state.engine = engine

    @app.exception_handler(ApiError)
    async def handle_api_error(_request: Request, exc: ApiError) -> JSONResponse:
        return _error_response(exc.status, exc.code)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_request: Request, _exc: RequestValidationError) -> JSONResponse:
        # Never echo request bodies or framework diagnostics.
        return _error_response(400, "invalid_input")

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = "not_found" if exc.status_code == 404 else "invalid_request"
        if exc.status_code == 405:
            code = "method_not_allowed"
        return _error_response(exc.status_code, code)

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.error("Unhandled voice worker error (%s).", type(exc).__name__)
        return _error_response(500, "internal_error")

    @app.get("/health")
    async def health() -> dict:
        characters = registry.list_characters()
        return engine.health_snapshot(
            character_count=len(characters),
            runtime_sdk_present=registry.runtime_sdk_present(),
        )

    @app.post("/preload")
    async def preload(request: Request) -> dict:
        body = await request.body()
        if not body.strip():
            req = PreloadRequest()
        else:
            try:
                req = PreloadRequest.model_validate_json(body)
            except ValidationError as exc:
                raise ApiError(400, "invalid_input") from exc
        try:
            results = await run_in_threadpool(engine.preload, req.targets)
        except Exception as exc:
            logger.warning("Preload failed (%s).", type(exc).__name__)
            raise ApiError(503, "preload_failed") from exc
        characters = registry.list_characters()
        return {
            "results": results,
            "health": engine.health_snapshot(
                character_count=len(characters),
                runtime_sdk_present=registry.runtime_sdk_present(),
            ),
        }

    @app.get("/characters")
    async def list_characters() -> list[dict]:
        return [manifest.to_wire_dict() for manifest in registry.list_characters()]

    @app.get("/characters/{handle}")
    async def get_character(handle: str) -> dict:
        manifest, err = registry.load_character(handle)
        if err == "invalid_handle":
            raise ApiError(400, "invalid_handle")
        if err is not None or manifest is None:
            raise ApiError(404, "character_not_found")
        return manifest.to_wire_dict()

    @app.post("/speak")
    async def speak(req: SpeakRequest) -> StreamingResponse:
        if len(req.text) > cfg.max_text_chars:
            raise ApiError(400, "text_too_long")

        tts_ok, _tts_reason = engine.tts_ready()
        if not tts_ok:
            raise ApiError(503, "tts_not_ready")

        requested_provider = (
            req.voice.provider if req.voice and req.voice.provider is not None else req.provider
        )
        if not engine.validate_voice_provider(requested_provider):
            raise ApiError(400, "unsupported_voice_provider")

        manifest, err = registry.load_character(req.handle)
        if err == "invalid_handle":
            raise ApiError(400, "invalid_handle")
        if err == "invalid_manifest":
            raise ApiError(422, "invalid_character_manifest")
        if err == "not_found" and cfg.require_character:
            raise ApiError(404, "character_not_found")

        def ndjson_stream() -> Iterator[bytes]:
            for record in engine.speak_stream(req, manifest):
                yield (json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")

        return StreamingResponse(
            ndjson_stream(),
            media_type="application/x-ndjson",
            headers={"Cache-Control": "no-store"},
        )

    @app.post("/transcribe")
    async def transcribe(
        request: Request,
        language: str | None = Query(default=None),
    ) -> dict:
        stt_ok, _stt_reason = engine.stt_ready()
        if not stt_ok:
            raise ApiError(503, "stt_not_ready")

        content_type = (request.headers.get("content-type") or "").lower()
        if "multipart/form-data" not in content_type:
            raise ApiError(400, "invalid_multipart")

        try:
            form = await request.form()
        except Exception as exc:
            raise ApiError(400, "invalid_multipart") from exc

        upload = form.get("file") or form.get("audio")
        if not isinstance(upload, StarletteUploadFile):
            raise ApiError(400, "missing_audio_file")

        form_lang = form.get("language")
        lang_raw = (form_lang if isinstance(form_lang, str) and form_lang.strip() else language)
        selected_lang: str | None = None
        if lang_raw is not None:
            cleaned_lang = lang_raw.strip().lower()
            if cleaned_lang not in VALID_LANGUAGES:
                raise ApiError(400, "invalid_language")
            selected_lang = cleaned_lang

        try:
            raw_bytes = await upload.read(cfg.max_upload_bytes + 1)
        finally:
            await upload.close()

        if not raw_bytes:
            raise ApiError(400, "empty_audio")
        if len(raw_bytes) > cfg.max_upload_bytes:
            raise ApiError(413, "payload_too_large")

        try:
            return await run_in_threadpool(engine.transcribe, raw_bytes, selected_lang)
        except ValueError as exc:
            raise ApiError(400, "invalid_audio") from exc
        except RuntimeError as exc:
            logger.warning("STT transcription failed (%s).", type(exc).__name__)
            raise ApiError(503, "stt_not_ready") from exc

    return app


app = create_app()
