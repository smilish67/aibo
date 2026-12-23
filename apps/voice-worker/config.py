"""Configuration for the isolated Aibo voice worker."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

VALID_DEVICES = frozenset({"auto", "cuda", "cpu"})
VALID_STT_BACKENDS = frozenset({"auto", "whisper", "faster-whisper", "sensevoice", "synthetic", "none"})
VALID_TTS_BACKENDS = frozenset({"auto", "qwen3", "piper", "espeak", "synthetic", "none"})
VALID_LANGUAGES = frozenset({"ko", "ja", "en", "zh", "auto"})


def _parse_bool(raw: str | None, default: bool = False) -> bool:
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _parse_int(raw: str | None, default: int, minimum: int, maximum: int) -> int:
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw.strip())
    except ValueError:
        return default
    return max(minimum, min(maximum, value))


def _parse_float(raw: str | None, default: float, minimum: float, maximum: float) -> float:
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw.strip())
    except ValueError:
        return default
    return max(minimum, min(maximum, value))


def _parse_preload(raw: str | None) -> tuple[str, ...]:
    if not raw or not raw.strip():
        return ()
    cleaned = raw.strip().lower()
    if cleaned in {"0", "false", "no", "none", "off"}:
        return ()
    if cleaned in {"1", "true", "yes", "all", "on"}:
        return ("stt", "tts")
    targets: list[str] = []
    for part in cleaned.split(","):
        token = part.strip()
        if token in {"stt", "tts"} and token not in targets:
            targets.append(token)
    return tuple(targets)


def _parse_speaker_map(raw: str | None) -> dict[str, str]:
    if not raw or not raw.strip():
        return {}
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    if not isinstance(data, dict):
        return {}
    out: dict[str, str] = {}
    for k, v in data.items():
        if isinstance(k, str) and isinstance(v, str) and k.strip() and v.strip():
            out[k.strip()] = v.strip()
    return out


def _optional_path(raw: str | None) -> Path | None:
    if not raw or not raw.strip():
        return None
    return Path(raw.strip()).expanduser()


@dataclass(frozen=True)
class WorkerConfig:
    character_root: Path = Path("/data/characters")
    models_dir: Path = Path("/data/models")
    device: str = "auto"
    stt_backend: str = "auto"
    stt_model_path: Path | None = None
    tts_backend: str = "auto"
    tts_model_path: Path | None = None
    tts_speaker_map: dict[str, str] = field(default_factory=dict)
    tts_default_speaker: str | None = None
    default_language: str = "auto"
    frame_ms: int = 40
    preload: tuple[str, ...] = ()
    require_character: bool = False
    max_upload_bytes: int = 32 * 1024 * 1024
    max_audio_seconds: float = 120.0
    max_text_chars: int = 4000
    cpu_threads: int = 4
    gpu_min_free_mb: int = 1536

    @classmethod
    def from_env(cls) -> WorkerConfig:
        device = (os.getenv("VOICE_DEVICE") or "auto").strip().lower()
        if device not in VALID_DEVICES:
            device = "auto"

        stt_backend = (os.getenv("VOICE_STT_BACKEND") or "auto").strip().lower()
        if stt_backend not in VALID_STT_BACKENDS:
            stt_backend = "auto"

        tts_backend = (os.getenv("VOICE_TTS_BACKEND") or "auto").strip().lower()
        if tts_backend not in VALID_TTS_BACKENDS:
            tts_backend = "auto"

        default_language = (os.getenv("VOICE_DEFAULT_LANGUAGE") or "auto").strip().lower()
        if default_language not in VALID_LANGUAGES:
            default_language = "auto"

        default_speaker = (os.getenv("VOICE_TTS_DEFAULT_SPEAKER") or "").strip() or None

        return cls(
            character_root=Path(os.getenv("CHARACTER_ROOT") or "/data/characters").expanduser(),
            models_dir=Path(os.getenv("VOICE_MODELS_DIR") or "/data/models").expanduser(),
            device=device,
            stt_backend=stt_backend,
            stt_model_path=_optional_path(os.getenv("VOICE_STT_MODEL_PATH")),
            tts_backend=tts_backend,
            tts_model_path=_optional_path(os.getenv("VOICE_TTS_MODEL_PATH")),
            tts_speaker_map=_parse_speaker_map(os.getenv("VOICE_TTS_SPEAKER_MAP")),
            tts_default_speaker=default_speaker,
            default_language=default_language,
            frame_ms=_parse_int(os.getenv("VOICE_FRAME_MS"), 40, 20, 100),
            preload=_parse_preload(os.getenv("VOICE_PRELOAD")),
            require_character=_parse_bool(os.getenv("VOICE_REQUIRE_CHARACTER"), False),
            max_upload_bytes=_parse_int(
                os.getenv("VOICE_MAX_UPLOAD_BYTES"), 32 * 1024 * 1024, 1024, 64 * 1024 * 1024
            ),
            max_audio_seconds=_parse_float(os.getenv("VOICE_MAX_AUDIO_SECONDS"), 120.0, 1.0, 600.0),
            max_text_chars=_parse_int(os.getenv("VOICE_MAX_TEXT_CHARS"), 4000, 1, 16000),
            cpu_threads=_parse_int(os.getenv("VOICE_CPU_THREADS"), 4, 1, 32),
            gpu_min_free_mb=_parse_int(os.getenv("VOICE_GPU_MIN_FREE_MB"), 1536, 0, 65536),
        )
