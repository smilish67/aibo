"""Optional real GPU/local audio backend round-trip tests (skips if models/libs unavailable)."""
from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

WORKER_DIR = Path(__file__).resolve().parents[1]
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

from audio import decode_audio_to_mono_f32, encode_wav_pcm16  # noqa: E402
from config import WorkerConfig  # noqa: E402
from main import create_app  # noqa: E402

MODELS_DIR_ENV = os.getenv("VOICE_REAL_TEST_MODELS_DIR", "").strip()
TTS_PATH_ENV = os.getenv("VOICE_REAL_TEST_TTS_PATH", "").strip()
STT_PATH_ENV = os.getenv("VOICE_REAL_TEST_STT_PATH", "").strip()


@unittest.skipUnless(
    MODELS_DIR_ENV or (TTS_PATH_ENV and STT_PATH_ENV),
    "Set VOICE_REAL_TEST_MODELS_DIR (or VOICE_REAL_TEST_TTS_PATH + VOICE_REAL_TEST_STT_PATH) to run real audio tests.",
)
class RealAudioBackendTests(unittest.TestCase):
    def test_real_korean_gpu_tts_and_stt_roundtrip(self) -> None:
        models_dir = Path(MODELS_DIR_ENV).expanduser() if MODELS_DIR_ENV else Path("/nonexistent")
        tts_path = Path(TTS_PATH_ENV).expanduser() if TTS_PATH_ENV else None
        stt_path = Path(STT_PATH_ENV).expanduser() if STT_PATH_ENV else None

        with tempfile.TemporaryDirectory() as tmp:
            chars = Path(tmp) / "characters"
            char_dir = chars / "amadeus"
            char_dir.mkdir(parents=True)
            manifest = {
                "handle": "amadeus",
                "displayName": "아마데우스",
                "live2d": {
                    "modelJsonPath": "/data/characters/amadeus/character.json",
                    "idleMotion": "Idle",
                    "lipSyncParam": "ParamMouthOpenY",
                },
                "voice": {
                    "provider": "local-tts",
                    "voiceId": "default",
                    "speed": 1.0,
                    "pitch": 0.0,
                },
                "personaPrompt": "로컬 테스트 캐릭터.",
                "emotionMap": {
                    "neutral": {"expression": "exp_normal", "motion": "Idle"},
                    "thinking": {"expression": "exp_think", "motion": "TapHead"},
                    "alert": {"expression": "exp_serious", "motion": "Shake"},
                    "happy": {"expression": "exp_smile", "motion": "Nod"},
                },
            }
            (char_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
            (char_dir / "character.json").write_text('{"Version": 3}', encoding="utf-8")

            cfg = WorkerConfig(
                character_root=chars,
                models_dir=models_dir,
                device="auto",
                stt_backend="auto",
                stt_model_path=stt_path,
                tts_backend="auto",
                tts_model_path=tts_path,
                default_language="ko",
            )
            client = TestClient(create_app(cfg))
            health = client.get("/health").json()
            if not health["ready"]:
                self.skipTest(f"Real backends not ready in current environment: {health}")

            self.assertNotEqual(health["stt"]["backend"], "synthetic")
            self.assertNotEqual(health["tts"]["backend"], "synthetic")
            self.assertIsInstance(health["voices"], list)
            self.assertGreaterEqual(len(health["voices"]), 1)

            # Reject synthetic provider override when running a real backend.
            bad_prov = client.post(
                "/speak",
                json={
                    "sessionId": "real_ko_bad_prov",
                    "handle": "amadeus",
                    "text": "테스트",
                    "emotion": "neutral",
                    "voice": {"provider": "synthetic", "voiceId": health["voices"][0], "speed": 1.0, "pitch": 0.0},
                },
            )
            self.assertEqual(bad_prov.status_code, 400)

            spoken_text = "안녕하세요. 배포 전 확인을 시작합니다."
            speak_res = client.post(
                "/speak",
                json={
                    "sessionId": "real_ko_01",
                    "handle": "amadeus",
                    "text": spoken_text,
                    "emotion": "neutral",
                    "language": "ko",
                    "voice": {
                        "provider": "local-tts",
                        "voiceId": health["voices"][0],
                        "speed": 1.0,
                        "pitch": 0.0,
                    },
                },
            )
            self.assertEqual(speak_res.status_code, 200)
            records = [json.loads(line) for line in speak_res.text.strip().splitlines() if line.strip()]
            audios = [r for r in records if r["type"] == "voice:audio"]
            frames = [r for r in records if r["type"] == "voice:frame"]

            self.assertGreaterEqual(len(audios), 1)
            self.assertGreaterEqual(len(frames), 5)
            self.assertEqual([f["seq"] for f in frames], list(range(len(frames))))
            self.assertEqual("".join(f["captionDelta"] for f in frames), spoken_text)

            # Reassemble synthesized WAV strictly in memory (never saved to disk) and feed to real STT.
            pcm_parts: list[np.ndarray] = []
            sample_rate = 0
            for chunk in audios:
                samples, rate = decode_audio_to_mono_f32(base64.b64decode(chunk["data"]))
                sample_rate = rate
                pcm_parts.append(samples)

            full_samples = np.concatenate(pcm_parts)
            self.assertGreater(float(np.sqrt(np.mean(full_samples * full_samples))), 0.01)
            wav_in_mem = encode_wav_pcm16(full_samples, sample_rate)

            tr_res = client.post(
                "/transcribe",
                files={"file": ("roundtrip.wav", wav_in_mem, "audio/wav")},
                data={"language": "ko"},
            )
            self.assertEqual(tr_res.status_code, 200)
            tr_body = tr_res.json()
            self.assertTrue(tr_body["text"].strip(), f"Expected non-empty Korean transcript, got: {tr_body}")
            self.assertTrue(
                any(0xAC00 <= ord(ch) <= 0xD7A3 for ch in tr_body["text"]),
                f"Expected Hangul in transcript, got: {tr_body['text']!r}",
            )


if __name__ == "__main__":
    unittest.main()
