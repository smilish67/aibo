# Aibo Voice Worker (`apps/voice-worker`)

Internal-only Python FastAPI service providing local STT, local GPU/CPU TTS, ordered `voice:audio` + `voice:frame` NDJSON lip-sync streaming, and read-only validation of externally mounted character packages (`/data/characters/<handle>`).

## Endpoints

- `GET /health`: Truthful readiness (`status`, `ready`, `stt`, `tts`, `voices`, `gpu`, `characters`, `reason`). Includes available local voice IDs in `voices: string[]` when a TTS backend is ready, and returns `ready: false` with `voices: []` when no real backend is available so Aibo Core degrades cleanly to text mode.
- `POST /preload`: Optional warmup endpoint (`{"targets": ["stt", "tts"]}`).
- `GET /characters`: Lists valid `CharacterManifest[]` from `CHARACTER_ROOT` (skips `runtime/` and invalid/escaping directories).
- `GET /characters/{handle}`: Returns one validated `CharacterManifest`.
- `POST /speak`: Accepts `{sessionId, handle, text, emotion, voice?: {provider?, voiceId?, speed?, pitch?}, voiceId?, speed?, pitch?, language?}` (with `voice.provider` strictly allowlisted; never executes paths) and streams `application/x-ndjson` records containing `{type: "voice:audio", sessionId, seq, format: "wav", data}` and strict 8-field `VoiceFrame` objects (`type: "voice:frame"`).
- `POST /transcribe`: Accepts `multipart/form-data` (`file` or `audio` WAV/audio upload, optional `language`) and returns `{text, language, backend, durationMs}`.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `CHARACTER_ROOT` | `/data/characters` | Read-only external character mount root (`<handle>/manifest.json`, model JSON, and `runtime/` SDK). |
| `VOICE_MODELS_DIR` | `/data/models` | Local model directory scanned in `auto` mode (`whisper-turbo/`, `sensevoice/`, `faster-whisper/`, Qwen3-TTS dir, `piper/`). |
| `VOICE_DEVICE` | `auto` | `auto`, `cuda`, or `cpu`. |
| `VOICE_STT_BACKEND` | `auto` | `auto`, `whisper`, `faster-whisper`, `sensevoice`, `synthetic` (isolated tests only), or `none`. |
| `VOICE_STT_MODEL_PATH` | unset | Explicit path to local STT model directory. |
| `VOICE_TTS_BACKEND` | `auto` | `auto`, `qwen3`, `piper`, `espeak`, `synthetic` (isolated tests only), or `none`. |
| `VOICE_TTS_MODEL_PATH` | unset | Explicit path to local TTS model directory or Piper `.onnx` file. |
| `VOICE_TTS_SPEAKER_MAP` | `{}` | JSON mapping from manifest `voiceId` to local model speaker name. |
| `VOICE_TTS_DEFAULT_SPEAKER` | unset | Default local speaker name when manifest `voiceId` has no exact match. |
| `VOICE_DEFAULT_LANGUAGE` | `auto` | `ko`, `ja`, `en`, or `auto`. |
| `VOICE_FRAME_MS` | `40` | Lip-sync `VoiceFrame` interval in ms (`20..100`). |
| `VOICE_PRELOAD` | `none` | Startup preload targets: `none`, `stt`, `tts`, or `all`. |
| `VOICE_REQUIRE_CHARACTER` | `false` | Require `handle` to exist in `CHARACTER_ROOT` for `POST /speak`. |

## Running on Host (Python GPU)

```bash
cd apps/voice-worker
CHARACTER_ROOT=/path/to/characters \
VOICE_MODELS_DIR=/path/to/local/models \
VOICE_DEVICE=cuda \
uvicorn main:app --host 127.0.0.1 --port 8000 --no-access-log
```

## Docker (CPU Default & GPU Overlay)

- **CPU-only default** (`deploy/docker-compose.yml` + `apps/voice-worker/Dockerfile`): boots without GPU drivers or bundled weights; `/health` reports `ready: false` until local CPU models are mounted.
- **NVIDIA GPU overlay**: combine `deploy/docker-compose.yml` with `apps/voice-worker/docker-compose.gpu.example.yml` (`Dockerfile.gpu` + NVIDIA Container Toolkit reservation + read-only host model mount). No model weights or Live2D Cubism SDK files are ever built into the image.

## Tests

```bash
# Isolated deterministic tests (tiny generated fixtures, no external downloads)
python3 -m pip install -r requirements-test.txt
python3 -m unittest discover -s tests -p "test_worker.py" -v

# Optional real GPU/local audio backend test (uses existing local models via env)
VOICE_REAL_TEST_MODELS_DIR=/path/to/local/models \
python3 -m unittest discover -s tests -p "test_real_backends.py" -v
```
