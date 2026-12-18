"""Deterministic isolated tests for apps/voice-worker using tiny generated fixtures."""
from __future__ import annotations

import base64
import io
import json
import sys
import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

WORKER_DIR = Path(__file__).resolve().parents[1]
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

from audio import apply_speed_and_pitch, decode_audio_to_mono_f32, encode_wav_pcm16  # noqa: E402
from config import WorkerConfig  # noqa: E402
from main import create_app  # noqa: E402

STRICT_VOICE_FRAME_KEYS = frozenset(
    {"type", "sessionId", "seq", "tsMs", "rms", "viseme", "emotion", "captionDelta"}
)
STRICT_VOICE_AUDIO_KEYS = frozenset({"type", "sessionId", "seq", "format", "data"})


def _make_manifest(
    handle: str = "amadeus",
    *,
    model_path: str | None = None,
    include_apologetic: bool = False,
    speed: float = 1.0,
    pitch: float = 0.0,
    voice_id: str = "local_ko_v1",
) -> dict:
    emotion_map: dict = {
        "neutral": {"expression": "exp_normal", "motion": "Idle"},
        "thinking": {"expression": "exp_think", "motion": "TapHead"},
        "alert": {"expression": "exp_serious", "motion": "Shake"},
        "happy": {"expression": "exp_smile", "motion": "Nod"},
    }
    if include_apologetic:
        emotion_map["apologetic"] = {"expression": "exp_sorry", "motion": "Bow"}
    return {
        "handle": handle,
        "displayName": "아마데우스",
        "live2d": {
            "modelJsonPath": model_path or f"/data/characters/{handle}/character.json",
            "idleMotion": "Idle",
            "lipSyncParam": "ParamMouthOpenY",
        },
        "voice": {
            "provider": "local-tts",
            "voiceId": voice_id,
            "speed": speed,
            "pitch": pitch,
        },
        "personaPrompt": "직설적이고 논리적인 페어 빌더이자 개인 비서.",
        "emotionMap": emotion_map,
    }


def _write_character(
    root: Path,
    handle: str,
    manifest: dict | None = None,
    *,
    model_filename: str = "character.json",
    model_payload: dict | str | None = None,
    create_model: bool = True,
) -> Path:
    char_dir = root / handle
    char_dir.mkdir(parents=True, exist_ok=True)
    data = manifest if manifest is not None else _make_manifest(handle)
    (char_dir / "manifest.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    if create_model:
        model_file = char_dir / model_filename
        model_file.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(model_payload, str):
            model_file.write_text(model_payload, encoding="utf-8")
        else:
            payload = model_payload if model_payload is not None else {"Version": 3, "FileReferences": {"Moc": "fixture.bin"}}
            model_file.write_text(json.dumps(payload), encoding="utf-8")
    return char_dir


def _tone_wav(freq_hz: float = 440.0, duration_s: float = 0.25, rate: int = 16000, channels: int = 1) -> bytes:
    n = int(rate * duration_s)
    t = np.arange(n, dtype=np.float32) / float(rate)
    mono = (0.3 * np.sin(2.0 * np.pi * freq_hz * t)).astype(np.float32)
    pcm_mono = np.round(mono * 32767.0).astype("<i2")
    if channels == 2:
        pcm = np.stack([pcm_mono, pcm_mono], axis=1).reshape(-1).tobytes()
    else:
        pcm = pcm_mono.tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buf.getvalue()


def _dominant_freq(samples: np.ndarray, sample_rate: int) -> float:
    windowed = samples * np.hanning(samples.size)
    spectrum = np.abs(np.fft.rfft(windowed))
    freqs = np.fft.rfftfreq(samples.size, d=1.0 / sample_rate)
    mask = (freqs >= 60.0) & (freqs <= 2000.0)
    idx = int(np.argmax(spectrum[mask]))
    return float(freqs[mask][idx])


class VoiceWorkerTests(unittest.TestCase):
    def test_truthful_unready_default_auto_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cfg = WorkerConfig(
                character_root=root / "characters",
                models_dir=root / "empty_models",
                device="cpu",
                stt_backend="auto",
                tts_backend="auto",
            )
            client = TestClient(create_app(cfg))

            res = client.get("/health")
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertEqual(body["status"], "ok")
            self.assertFalse(body["ready"])
            self.assertFalse(body["stt"]["ready"])
            self.assertEqual(body["stt"]["backend"], "none")
            self.assertEqual(body["gpu"]["resolvedDevice"], "cpu")
            self.assertEqual(body["voices"], [])

            # Transcribe must fail truthfully with 503 when no STT backend is available.
            tr = client.post(
                "/transcribe",
                files={"file": ("clip.wav", _tone_wav(), "audio/wav")},
            )
            self.assertEqual(tr.status_code, 503)
            self.assertEqual(tr.json(), {"code": "stt_not_ready", "status": 503})

            # Speak must fail truthfully with 503 if TTS backend is not ready.
            if not body["tts"]["ready"]:
                sp = client.post(
                    "/speak",
                    json={"sessionId": "sess_01", "handle": "amadeus", "text": "안녕하세요", "emotion": "neutral"},
                )
                self.assertEqual(sp.status_code, 503)
                self.assertEqual(sp.json(), {"code": "tts_not_ready", "status": 503})

    def test_character_mount_validation_and_security(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            chars = base / "characters"
            chars.mkdir()
            outside = base / "outside"
            outside.mkdir()
            (outside / "secret.json").write_text('{"secret": true}', encoding="utf-8")

            # Valid Korean manifest (apologetic omitted)
            _write_character(chars, "amadeus", _make_manifest("amadeus", include_apologetic=False))
            # Valid manifest with apologetic included
            _write_character(chars, "luna", _make_manifest("luna", include_apologetic=True, speed=1.1, pitch=1.5))

            # Invalid: handle mismatch
            _write_character(chars, "mismatch", _make_manifest("other"))
            # Invalid: cross-mount modelJsonPath
            _write_character(
                chars,
                "cross",
                _make_manifest("cross", model_path="/data/characters/amadeus/character.json"),
            )
            # Invalid: traversal in modelJsonPath
            _write_character(
                chars,
                "trav",
                _make_manifest("trav", model_path="/data/characters/trav/../secret.json"),
            )
            # Invalid: missing model file
            _write_character(chars, "missing", _make_manifest("missing"), create_model=False)
            # Invalid: corrupt model JSON
            _write_character(chars, "corrupt", _make_manifest("corrupt"), model_payload="{not-json")
            # Invalid: escaping FileReferences inside model JSON
            _write_character(
                chars,
                "badref",
                _make_manifest("badref"),
                model_payload={"Version": 3, "FileReferences": {"Moc": "../../outside/secret.json"}},
            )
            # Invalid: symlink escaping handle directory
            sym_dir = _write_character(chars, "symlinked", _make_manifest("symlinked"), create_model=False)
            (sym_dir / "character.json").symlink_to(outside / "secret.json")

            # Reserved runtime directory (should be skipped in /characters, reflected in /health)
            runtime_dir = chars / "runtime"
            runtime_dir.mkdir()

            cfg = WorkerConfig(
                character_root=chars,
                models_dir=base / "models",
                stt_backend="synthetic",
                tts_backend="synthetic",
            )
            client = TestClient(create_app(cfg))

            h1 = client.get("/health").json()
            self.assertEqual(h1["characters"]["count"], 2)
            self.assertFalse(h1["characters"]["runtimeSdkPresent"])

            (runtime_dir / "placeholder.txt").write_text("sdk", encoding="utf-8")
            h2 = client.get("/health").json()
            self.assertTrue(h2["characters"]["runtimeSdkPresent"])

            listed = client.get("/characters")
            self.assertEqual(listed.status_code, 200)
            handles = [c["handle"] for c in listed.json()]
            self.assertEqual(handles, ["amadeus", "luna"])

            # Verify omitted apologetic is absent (not null) to satisfy Zod Motion.optional()
            amadeus = client.get("/characters/amadeus")
            self.assertEqual(amadeus.status_code, 200)
            amadeus_data = amadeus.json()
            self.assertNotIn("apologetic", amadeus_data["emotionMap"])

            luna = client.get("/characters/luna")
            self.assertEqual(luna.status_code, 200)
            self.assertEqual(luna.json()["emotionMap"]["apologetic"]["expression"], "exp_sorry")

            # Invalid / escaping handles return 404 or 400 with clean error body
            for bad in ("mismatch", "cross", "trav", "missing", "corrupt", "badref", "symlinked", "nonexistent"):
                r = client.get(f"/characters/{bad}")
                self.assertEqual(r.status_code, 404, f"Expected 404 for {bad}")
                self.assertEqual(r.json(), {"code": "character_not_found", "status": 404})

            for bad_slug in ("runtime", "InvalidUpper", "has space"):
                r = client.get(f"/characters/{bad_slug}")
                self.assertEqual(r.status_code, 400)
                self.assertEqual(r.json(), {"code": "invalid_handle", "status": 400})

    def test_speak_korean_ndjson_strict_frames_and_controls(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            chars = base / "characters"
            chars.mkdir()
            _write_character(chars, "amadeus", _make_manifest("amadeus", include_apologetic=False))
            _write_character(chars, "broken", _make_manifest("broken"), create_model=False)

            cfg = WorkerConfig(
                character_root=chars,
                models_dir=base / "models",
                stt_backend="synthetic",
                tts_backend="synthetic",
                frame_ms=40,
            )
            client = TestClient(create_app(cfg))

            text = "스테이징 배포 전 2FA 코드가 필요합니다. 확인해 주세요."
            res = client.post(
                "/speak",
                json={
                    "sessionId": "sess_01",
                    "handle": "amadeus",
                    "text": text,
                    "emotion": "apologetic",
                },
            )
            self.assertEqual(res.status_code, 200)
            self.assertIn("application/x-ndjson", res.headers["content-type"])

            records = [json.loads(line) for line in res.text.strip().splitlines() if line.strip()]
            audios = [r for r in records if r["type"] == "voice:audio"]
            frames = [r for r in records if r["type"] == "voice:frame"]

            self.assertGreaterEqual(len(audios), 2)
            self.assertGreaterEqual(len(frames), 10)
            self.assertEqual(len(audios) + len(frames), len(records))
            self.assertEqual(records[0]["type"], "voice:audio")

            # Verify strict audio chunks and decodable non-silent WAV
            decoded_chunks: list[np.ndarray] = []
            for idx, audio_rec in enumerate(audios):
                self.assertEqual(set(audio_rec.keys()), STRICT_VOICE_AUDIO_KEYS)
                self.assertEqual(audio_rec["sessionId"], "sess_01")
                self.assertEqual(audio_rec["seq"], idx)
                self.assertEqual(audio_rec["format"], "wav")
                wav_bytes = base64.b64decode(audio_rec["data"])
                samples, rate = decode_audio_to_mono_f32(wav_bytes)
                self.assertEqual(rate, 16000)
                self.assertGreater(samples.size, 0)
                decoded_chunks.append(samples)

            merged = np.concatenate(decoded_chunks)
            self.assertGreater(float(np.sqrt(np.mean(merged * merged))), 0.02)

            # Verify strict 8-key VoiceFrame contract & exact ordering + caption reconstruction
            prev_ts = -1
            visemes_seen: set[str] = set()
            for idx, frame in enumerate(frames):
                self.assertEqual(set(frame.keys()), STRICT_VOICE_FRAME_KEYS)
                self.assertEqual(frame["sessionId"], "sess_01")
                self.assertEqual(frame["seq"], idx)
                self.assertGreaterEqual(frame["tsMs"], prev_ts)
                prev_ts = frame["tsMs"]
                self.assertGreaterEqual(frame["rms"], 0.0)
                self.assertLessEqual(frame["rms"], 1.0)
                self.assertLessEqual(len(frame["viseme"]), 32)
                self.assertEqual(frame["emotion"], "apologetic")
                visemes_seen.add(frame["viseme"])

            self.assertEqual("".join(f["captionDelta"] for f in frames), text)
            self.assertTrue(visemes_seen - {"SIL"}, "Expected active speech visemes")

            # Speed control: 0.6x must be significantly longer than 1.8x
            def _collect_audio(speed: float, pitch: float) -> np.ndarray:
                r = client.post(
                    "/speak",
                    json={
                        "sessionId": "sess_ctrl",
                        "handle": "amadeus",
                        "text": "안녕하세요 테스트 문장입니다",
                        "emotion": "happy",
                        "speed": speed,
                        "pitch": pitch,
                    },
                )
                self.assertEqual(r.status_code, 200)
                recs = [json.loads(line) for line in r.text.strip().splitlines()]
                chunks = [
                    decode_audio_to_mono_f32(base64.b64decode(rec["data"]))[0]
                    for rec in recs
                    if rec["type"] == "voice:audio"
                ]
                return np.concatenate(chunks)

            slow = _collect_audio(speed=0.6, pitch=0.0)
            fast = _collect_audio(speed=1.8, pitch=0.0)
            self.assertGreater(slow.size, fast.size * 2.0)

            # Pitch control: +6 semitones must shift dominant spectral frequency higher than -6
            low_p = _collect_audio(speed=1.0, pitch=-6.0)
            high_p = _collect_audio(speed=1.0, pitch=6.0)
            self.assertGreater(_dominant_freq(high_p, 16000), _dominant_freq(low_p, 16000) * 1.3)

            # Corrupt character directory must be rejected cleanly
            bad_char = client.post(
                "/speak",
                json={"sessionId": "sess_bad", "handle": "broken", "text": "안녕", "emotion": "neutral"},
            )
            self.assertEqual(bad_char.status_code, 422)
            self.assertEqual(bad_char.json(), {"code": "invalid_character_manifest", "status": 422})

            # Unknown extra fields must be rejected without echoing body
            extra_field = client.post(
                "/speak",
                json={
                    "sessionId": "sess_x",
                    "handle": "amadeus",
                    "text": "secret-payload-never-echo",
                    "emotion": "neutral",
                    "unexpected": True,
                },
            )
            self.assertEqual(extra_field.status_code, 400)
            self.assertEqual(extra_field.json(), {"code": "invalid_input", "status": 400})
            self.assertNotIn("secret-payload-never-echo", extra_field.text)

    def test_speak_voice_object_override_and_health_voices(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            chars = base / "characters"
            chars.mkdir()
            _write_character(chars, "amadeus", _make_manifest("amadeus", speed=1.0, pitch=0.0, voice_id="local_ko_v1"))

            cfg = WorkerConfig(
                character_root=chars,
                models_dir=base / "models",
                stt_backend="synthetic",
                tts_backend="synthetic",
                tts_speaker_map={"workspace_preview": "local_ko_v1"},
            )
            client = TestClient(create_app(cfg))

            health = client.get("/health").json()
            self.assertIsInstance(health["voices"], list)
            self.assertIn("local_ko_v1", health["voices"])
            self.assertIn("workspace_preview", health["voices"])

            # Full CharacterManifest.voice object override changes speed and pitch cleanly
            def _speak_with_voice(voice_obj: dict) -> np.ndarray:
                r = client.post(
                    "/speak",
                    json={
                        "sessionId": "sess_voice_obj",
                        "handle": "amadeus",
                        "text": "워크스페이스 음성 미리보기 테스트입니다",
                        "emotion": "neutral",
                        "voice": voice_obj,
                    },
                )
                self.assertEqual(r.status_code, 200)
                recs = [json.loads(line) for line in r.text.strip().splitlines()]
                chunks = [
                    decode_audio_to_mono_f32(base64.b64decode(rec["data"]))[0]
                    for rec in recs
                    if rec["type"] == "voice:audio"
                ]
                return np.concatenate(chunks)

            slow_low = _speak_with_voice(
                {"provider": "local-tts", "voiceId": "workspace_preview", "speed": 0.65, "pitch": -5.0}
            )
            fast_high = _speak_with_voice(
                {"provider": "local-tts", "voiceId": "workspace_preview", "speed": 1.75, "pitch": 5.0}
            )
            self.assertGreater(slow_low.size, fast_high.size * 1.8)
            self.assertGreater(_dominant_freq(fast_high, 16000), _dominant_freq(slow_low, 16000) * 1.25)

            # Disallowed provider paths/commands/URLs and traversal voiceIds must fail with 400
            for bad_voice in (
                {"provider": "/bin/sh", "voiceId": "local_ko_v1", "speed": 1.0, "pitch": 0.0},
                {"provider": "./custom-tts.py", "voiceId": "local_ko_v1", "speed": 1.0, "pitch": 0.0},
                {"provider": "https://example.invalid/tts", "voiceId": "local_ko_v1", "speed": 1.0, "pitch": 0.0},
                {"provider": "local-tts", "voiceId": "../secret", "speed": 1.0, "pitch": 0.0},
                {"provider": "local-tts", "voiceId": "/etc/passwd", "speed": 1.0, "pitch": 0.0},
                {"provider": "local-tts", "voiceId": "local_ko_v1", "speed": 9.0, "pitch": 0.0},
                {"provider": "local-tts", "voiceId": "local_ko_v1", "speed": 1.0, "pitch": 36.0},
                {"provider": "local-tts", "voiceId": "local_ko_v1", "extraCmd": "id"},
            ):
                bad = client.post(
                    "/speak",
                    json={
                        "sessionId": "sess_bad_voice",
                        "handle": "amadeus",
                        "text": "안녕",
                        "emotion": "neutral",
                        "voice": bad_voice,
                    },
                )
                self.assertEqual(bad.status_code, 400, f"Expected 400 for {bad_voice}")
                self.assertEqual(bad.json(), {"code": "invalid_input", "status": 400})

            # Allowlisted provider not matching active backend fails cleanly with 400
            mismatch = client.post(
                "/speak",
                json={
                    "sessionId": "sess_mismatch",
                    "handle": "amadeus",
                    "text": "안녕",
                    "emotion": "neutral",
                    "voice": {"provider": "qwen3", "voiceId": "local_ko_v1", "speed": 1.0, "pitch": 0.0},
                },
            )
            self.assertEqual(mismatch.status_code, 400)
            self.assertEqual(mismatch.json(), {"code": "unsupported_voice_provider", "status": 400})

    def test_transcribe_multipart_resampling_and_limits(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            cfg = WorkerConfig(
                character_root=base / "characters",
                models_dir=base / "models",
                stt_backend="synthetic",
                tts_backend="synthetic",
                max_upload_bytes=128 * 1024,
            )
            client = TestClient(create_app(cfg))

            # 44.1kHz stereo WAV upload via 'file' field
            wav_stereo = _tone_wav(freq_hz=330.0, duration_s=0.3, rate=44100, channels=2)
            res = client.post(
                "/transcribe",
                files={"file": ("voice.wav", wav_stereo, "audio/wav")},
                data={"language": "ko"},
            )
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertIn("로컬 음성 테스트", body["text"])
            self.assertEqual(body["language"], "ko")
            self.assertEqual(body["backend"], "synthetic")
            self.assertGreaterEqual(body["durationMs"], 280)

            # Silence returns empty text
            silence_wav = encode_wav_pcm16(np.zeros(8000, dtype=np.float32), 16000)
            res_sil = client.post(
                "/transcribe",
                files={"audio": ("silence.wav", silence_wav, "audio/wav")},
                data={"language": "en"},
            )
            self.assertEqual(res_sil.status_code, 200)
            self.assertEqual(res_sil.json()["text"], "")

            # Invalid audio bytes -> 400
            res_bad = client.post(
                "/transcribe",
                files={"file": ("bad.wav", b"not a wav file", "audio/wav")},
            )
            self.assertEqual(res_bad.status_code, 400)
            self.assertEqual(res_bad.json(), {"code": "invalid_audio", "status": 400})

            # Empty audio -> 400
            res_empty = client.post(
                "/transcribe",
                files={"file": ("empty.wav", b"", "audio/wav")},
            )
            self.assertEqual(res_empty.status_code, 400)
            self.assertEqual(res_empty.json(), {"code": "empty_audio", "status": 400})

            # Oversize upload -> 413
            res_big = client.post(
                "/transcribe",
                files={"file": ("big.wav", b"\x00" * (128 * 1024 + 16), "audio/wav")},
            )
            self.assertEqual(res_big.status_code, 413)
            self.assertEqual(res_big.json(), {"code": "payload_too_large", "status": 413})

    def test_preload_endpoint_and_startup_preload(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            cfg = WorkerConfig(
                character_root=base / "characters",
                models_dir=base / "models",
                stt_backend="synthetic",
                tts_backend="synthetic",
                preload=(),
            )
            with TestClient(create_app(cfg)) as client:
                h_before = client.get("/health").json()
                self.assertTrue(h_before["ready"])
                self.assertFalse(h_before["stt"]["loaded"])
                self.assertFalse(h_before["tts"]["loaded"])

                pre = client.post("/preload", json={"targets": ["stt", "tts"]})
                self.assertEqual(pre.status_code, 200)
                pre_body = pre.json()
                self.assertEqual(pre_body["results"], {"stt": "loaded", "tts": "loaded"})
                self.assertTrue(pre_body["health"]["stt"]["loaded"])
                self.assertTrue(pre_body["health"]["tts"]["loaded"])

            # Startup preload via WorkerConfig.preload
            cfg_boot = WorkerConfig(
                character_root=base / "characters",
                models_dir=base / "models",
                stt_backend="synthetic",
                tts_backend="synthetic",
                preload=("stt", "tts"),
            )
            with TestClient(create_app(cfg_boot)) as client_boot:
                h_boot = client_boot.get("/health").json()
                self.assertTrue(h_boot["stt"]["loaded"])
                self.assertTrue(h_boot["tts"]["loaded"])

    def test_dsp_speed_and_pitch_accuracy(self) -> None:
        rate = 16000
        t = np.arange(rate, dtype=np.float32) / float(rate)
        sine_440 = (0.4 * np.sin(2.0 * np.pi * 440.0 * t)).astype(np.float32)

        # +12 semitones doubles pitch (~880 Hz) while keeping duration (~1.0s)
        up_octave = apply_speed_and_pitch(sine_440, rate, speed=1.0, pitch_semitones=12.0)
        self.assertAlmostEqual(up_octave.size / rate, 1.0, delta=0.1)
        self.assertAlmostEqual(_dominant_freq(up_octave, rate), 880.0, delta=25.0)

        # 2.0x speed halves duration (~0.5s) while keeping pitch (~440 Hz)
        faster = apply_speed_and_pitch(sine_440, rate, speed=2.0, pitch_semitones=0.0)
        self.assertAlmostEqual(faster.size / rate, 0.5, delta=0.08)
        self.assertAlmostEqual(_dominant_freq(faster, rate), 440.0, delta=25.0)


if __name__ == "__main__":
    unittest.main()
