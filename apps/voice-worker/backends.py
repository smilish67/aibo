"""Truthful local GPU/CPU STT & TTS backends and NDJSON streaming engine."""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import threading
from dataclasses import dataclass
from importlib.util import find_spec
from pathlib import Path
from typing import Iterator

import numpy as np

from audio import (
    apply_speed_and_pitch,
    decode_audio_to_mono_f32,
    detect_language,
    encode_wav_pcm16,
    extract_voice_frames,
    iter_with_lookahead,
    resample_audio,
    split_speech_segments,
)
from config import WorkerConfig
from schemas import CharacterManifest, Emotion, SpeakRequest, VoiceAudioChunk

logger = logging.getLogger(__name__)

_SENSEVOICE_FILES = ("model.int8.onnx", "tokens.txt")
_WHISPER_HF_FILES = (
    "model.safetensors",
    "config.json",
    "preprocessor_config.json",
    "tokenizer.json",
)
_FASTER_WHISPER_FILES = ("model.bin", "config.json")
_QWEN3_FILES = (
    "model.safetensors",
    "speech_tokenizer/model.safetensors",
    "tokenizer.json",
    "config.json",
)

_EMOTION_INSTRUCT: dict[Emotion, str | None] = {
    "neutral": None,
    "thinking": "Calm, thoughtful, and analytical tone.",
    "alert": "Clear, urgent, focused alert tone.",
    "happy": "Warm, upbeat, cheerful tone.",
    "apologetic": "Gentle, polite, and apologetic tone.",
}

_QWEN_LANG_MAP = {
    "ko": "Korean",
    "ja": "Japanese",
    "en": "English",
    "zh": "Chinese",
}


@dataclass(frozen=True)
class GpuInfo:
    available: bool
    device_name: str | None
    requested_device: str
    resolved_device: str

    def to_dict(self) -> dict:
        return {
            "available": self.available,
            "deviceName": self.device_name,
            "requestedDevice": self.requested_device,
            "resolvedDevice": self.resolved_device,
        }


def detect_gpu(requested_device: str = "auto") -> GpuInfo:
    available = False
    device_name: str | None = None
    if find_spec("torch") is not None:
        try:
            import torch  # type: ignore[import-not-found]

            if torch.cuda.is_available():
                available = True
                device_name = str(torch.cuda.get_device_name(0))
        except Exception:
            available = False
            device_name = None

    if requested_device == "cpu":
        resolved = "cpu"
    elif requested_device == "cuda":
        resolved = "cuda" if available else "none"
    else:
        resolved = "cuda" if available else "cpu"

    return GpuInfo(
        available=available,
        device_name=device_name,
        requested_device=requested_device,
        resolved_device=resolved,
    )


def _has_files(directory: Path | None, names: tuple[str, ...]) -> bool:
    if directory is None or not directory.is_dir():
        return False
    return all((directory / name).is_file() for name in names)


def _find_qwen3_dir(models_dir: Path) -> Path | None:
    if not models_dir.is_dir():
        return None
    if _has_files(models_dir, _QWEN3_FILES):
        return models_dir
    for entry in sorted(models_dir.iterdir(), key=lambda p: p.name):
        if entry.is_dir() and _has_files(entry, _QWEN3_FILES):
            return entry
    return None


def _find_piper_onnx(path: Path | None) -> Path | None:
    if path is None:
        return None
    if path.is_file() and path.suffix == ".onnx":
        return path
    if path.is_dir():
        for entry in sorted(path.glob("*.onnx")):
            if entry.is_file():
                return entry
    return None


class SttBackend:
    name: str = "none"
    device: str = "none"

    def is_ready(self) -> tuple[bool, str | None]:
        return False, "no_stt_backend"

    @property
    def loaded(self) -> bool:
        return False

    def preload(self) -> None:
        return None

    def transcribe(self, samples_16k: np.ndarray, language: str) -> str:
        raise RuntimeError("STT backend unavailable")


class TtsBackend:
    name: str = "none"
    device: str = "none"

    def is_ready(self) -> tuple[bool, str | None]:
        return False, "no_tts_backend"

    @property
    def loaded(self) -> bool:
        return False

    def preload(self) -> None:
        return None

    def available_voices(self) -> list[str]:
        return []

    def synthesize_segment(
        self,
        text: str,
        *,
        language: str,
        voice_id: str,
        speed: float,
        pitch: float,
        emotion: Emotion,
    ) -> Iterator[tuple[np.ndarray, int]]:
        raise RuntimeError("TTS backend unavailable")


class WhisperTransformersSttBackend(SttBackend):
    """Local HuggingFace Whisper (e.g. Whisper Large v3 Turbo) running strictly offline."""

    name = "whisper-gpu"

    def __init__(self, model_path: Path, gpu: GpuInfo, min_free_mb: int) -> None:
        self._model_path = model_path
        self._gpu = gpu
        self._min_free_mb = min_free_mb
        self.device = "cuda" if gpu.resolved_device == "cuda" else "cpu"
        self.name = "whisper-gpu" if self.device == "cuda" else "whisper-cpu"
        self._lock = threading.Lock()
        self._weights = None

    def is_ready(self) -> tuple[bool, str | None]:
        if find_spec("torch") is None or find_spec("transformers") is None:
            return False, "missing_dependency:transformers"
        if not _has_files(self._model_path, _WHISPER_HF_FILES):
            return False, "missing_whisper_model"
        if self._gpu.requested_device == "cuda" and not self._gpu.available:
            return False, "cuda_unavailable"
        return True, None

    @property
    def loaded(self) -> bool:
        return self._weights is not None

    def preload(self) -> None:
        ready, reason = self.is_ready()
        if not ready:
            raise RuntimeError(reason or "whisper_unavailable")
        with self._lock:
            if self._weights is not None:
                return
            import torch  # type: ignore[import-not-found]
            from transformers import (  # type: ignore[import-not-found]
                WhisperForConditionalGeneration,
                WhisperProcessor,
            )

            use_cuda = self.device == "cuda" and torch.cuda.is_available()
            if use_cuda:
                free_bytes, _ = torch.cuda.mem_get_info()
                if free_bytes < self._min_free_mb * 1024 * 1024:
                    use_cuda = False
                    self.device = "cpu"
                    self.name = "whisper-cpu"

            processor = WhisperProcessor.from_pretrained(self._model_path, local_files_only=True)
            dtype = torch.float16 if use_cuda else torch.float32
            model = WhisperForConditionalGeneration.from_pretrained(
                self._model_path,
                dtype=dtype,
                local_files_only=True,
                use_safetensors=True,
            ).eval()
            if use_cuda:
                model = model.to("cuda")
            self._weights = (processor, model, use_cuda, dtype)

    def transcribe(self, samples_16k: np.ndarray, language: str) -> str:
        if not np.any(samples_16k):
            return ""
        self.preload()
        with self._lock:
            import torch  # type: ignore[import-not-found]

            assert self._weights is not None
            processor, model, use_cuda, dtype = self._weights
            target_device = "cuda" if use_cuda else "cpu"
            with torch.inference_mode():
                features = processor(
                    samples_16k,
                    sampling_rate=16000,
                    return_tensors="pt",
                    return_attention_mask=True,
                )
                input_features = features.input_features.to(target_device, dtype=dtype)
                attention_mask = features.attention_mask.to(target_device)
                gen_kwargs = {
                    "attention_mask": attention_mask,
                    "task": "transcribe",
                    "num_beams": 1,
                    "do_sample": False,
                    "max_new_tokens": 256,
                }
                if language in {"ko", "ja", "en", "zh"}:
                    gen_kwargs["language"] = language
                tokens = model.generate(input_features, **gen_kwargs)
                if not tokens.numel():
                    return ""
                decoded = processor.batch_decode(
                    tokens, skip_special_tokens=True, clean_up_tokenization_spaces=False
                )[0].strip()
                return decoded


class FasterWhisperSttBackend(SttBackend):
    """Local CTranslate2 faster-whisper backend (offline)."""

    name = "faster-whisper"

    def __init__(self, model_path: Path, gpu: GpuInfo, cpu_threads: int) -> None:
        self._model_path = model_path
        self._gpu = gpu
        self._cpu_threads = cpu_threads
        self.device = "cuda" if gpu.resolved_device == "cuda" else "cpu"
        self._lock = threading.Lock()
        self._model = None

    def is_ready(self) -> tuple[bool, str | None]:
        if find_spec("faster_whisper") is None:
            return False, "missing_dependency:faster_whisper"
        if not _has_files(self._model_path, _FASTER_WHISPER_FILES):
            return False, "missing_faster_whisper_model"
        if self._gpu.requested_device == "cuda" and not self._gpu.available:
            return False, "cuda_unavailable"
        return True, None

    @property
    def loaded(self) -> bool:
        return self._model is not None

    def preload(self) -> None:
        ready, reason = self.is_ready()
        if not ready:
            raise RuntimeError(reason or "faster_whisper_unavailable")
        with self._lock:
            if self._model is not None:
                return
            from faster_whisper import WhisperModel  # type: ignore[import-not-found]

            compute_type = "float16" if self.device == "cuda" else "int8"
            self._model = WhisperModel(
                str(self._model_path),
                device=self.device,
                compute_type=compute_type,
                cpu_threads=self._cpu_threads,
                local_files_only=True,
            )

    def transcribe(self, samples_16k: np.ndarray, language: str) -> str:
        if not np.any(samples_16k):
            return ""
        self.preload()
        with self._lock:
            assert self._model is not None
            lang_arg = language if language in {"ko", "ja", "en", "zh"} else None
            segments, _ = self._model.transcribe(samples_16k, language=lang_arg, beam_size=1)
            return " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()


class SherpaSenseVoiceSttBackend(SttBackend):
    """Local sherpa-onnx SenseVoice multilingual (ko/ja/en/auto) backend."""

    name = "sherpa-sensevoice"
    device = "cpu"

    def __init__(self, model_path: Path, cpu_threads: int) -> None:
        self._model_path = model_path
        self._cpu_threads = cpu_threads
        self._lock = threading.Lock()
        self._recognizers: dict[str, object] = {}

    def is_ready(self) -> tuple[bool, str | None]:
        if find_spec("sherpa_onnx") is None:
            return False, "missing_dependency:sherpa_onnx"
        if not _has_files(self._model_path, _SENSEVOICE_FILES):
            return False, "missing_sensevoice_model"
        return True, None

    @property
    def loaded(self) -> bool:
        return bool(self._recognizers)

    def _get_recognizer(self, language: str):
        lang_key = language if language in {"ko", "ja", "en", "zh", "auto"} else "auto"
        rec = self._recognizers.get(lang_key)
        if rec is None:
            import sherpa_onnx  # type: ignore[import-not-found]

            rec = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                model=str(self._model_path / "model.int8.onnx"),
                tokens=str(self._model_path / "tokens.txt"),
                language=lang_key,
                use_itn=True,
                num_threads=self._cpu_threads,
                provider="cpu",
            )
            self._recognizers[lang_key] = rec
        return rec

    def preload(self) -> None:
        ready, reason = self.is_ready()
        if not ready:
            raise RuntimeError(reason or "sensevoice_unavailable")
        with self._lock:
            self._get_recognizer("auto")

    def transcribe(self, samples_16k: np.ndarray, language: str) -> str:
        if not np.any(samples_16k):
            return ""
        ready, reason = self.is_ready()
        if not ready:
            raise RuntimeError(reason or "sensevoice_unavailable")
        with self._lock:
            recognizer = self._get_recognizer(language)
            stream = recognizer.create_stream()
            stream.accept_waveform(16000, samples_16k.astype(np.float32, copy=False))
            recognizer.decode_stream(stream)
            result = stream.result
            raw_text = re.sub(r"<\|[^|]+\|>", "", getattr(result, "text", "") or "").strip()
            return raw_text if any(ch.isalnum() for ch in raw_text) else ""


class SyntheticSttBackend(SttBackend):
    """Deterministic isolated-test STT backend. Enabled ONLY via VOICE_STT_BACKEND=synthetic."""

    name = "synthetic"
    device = "cpu"

    def __init__(self) -> None:
        self._loaded = False

    def is_ready(self) -> tuple[bool, str | None]:
        return True, None

    @property
    def loaded(self) -> bool:
        return self._loaded

    def preload(self) -> None:
        self._loaded = True

    def available_voices(self) -> list[str]:
        return ["default", "local_ko_v1"]

    def transcribe(self, samples_16k: np.ndarray, language: str) -> str:
        self._loaded = True
        if samples_16k.size == 0:
            return ""
        rms = float(np.sqrt(np.mean(samples_16k * samples_16k)))
        if rms < 0.005:
            return ""
        duration_ms = int(round(samples_16k.size / 16.0))
        if language == "en":
            return f"local test transcript ({duration_ms}ms)"
        if language == "ja":
            return f"ローカル音声テスト ({duration_ms}ms)"
        return f"로컬 음성 테스트 ({duration_ms}ms)"


class FasterQwen3TtsBackend(TtsBackend):
    """Streaming GPU neural TTS using local FasterQwen3TTS checkpoint (offline CUDA)."""

    name = "faster-qwen3-tts"
    device = "cuda"

    def __init__(
        self,
        model_path: Path,
        gpu: GpuInfo,
        speaker_map: dict[str, str],
        default_speaker: str | None,
    ) -> None:
        self._model_path = model_path
        self._gpu = gpu
        self._speaker_map_orig = dict(speaker_map)
        self._speaker_map = {k.lower(): v for k, v in speaker_map.items()}
        self._default_speaker = default_speaker
        self._lock = threading.Lock()
        self._engine = None

    def available_voices(self) -> list[str]:
        ok, _ = self.is_ready()
        if not ok:
            return []
        voices: list[str] = []

        def _add(v: str | None) -> None:
            if isinstance(v, str) and v.strip() and v.strip() not in voices:
                voices.append(v.strip())

        for alias in self._speaker_map_orig.keys():
            _add(alias)

        if self._engine is not None:
            inner = self._engine.model.model
            spk_table = getattr(getattr(inner, "config", None), "talker_config", None)
            spk_map = getattr(spk_table, "spk_id", None) or {}
            for spk in spk_map.keys():
                _add(str(spk))
        else:
            cfg_file = self._model_path / "config.json"
            try:
                raw_cfg = json.loads(cfg_file.read_text(encoding="utf-8"))
                spk_map = (raw_cfg.get("talker_config") or {}).get("spk_id") or {}
                if isinstance(spk_map, dict):
                    for spk in spk_map.keys():
                        _add(str(spk))
            except (OSError, UnicodeDecodeError, json.JSONDecodeError, AttributeError):
                pass

        _add(self._default_speaker)
        return voices

    def is_ready(self) -> tuple[bool, str | None]:
        if find_spec("torch") is None or find_spec("faster_qwen3_tts") is None:
            return False, "missing_dependency:faster_qwen3_tts"
        if not self._gpu.available or self._gpu.resolved_device != "cuda":
            return False, "cuda_unavailable"
        if not _has_files(self._model_path, _QWEN3_FILES):
            return False, "missing_qwen3_model"
        return True, None

    @property
    def loaded(self) -> bool:
        return self._engine is not None

    def preload(self) -> None:
        ready, reason = self.is_ready()
        if not ready:
            raise RuntimeError(reason or "qwen3_unavailable")
        with self._lock:
            if self._engine is not None:
                return
            from faster_qwen3_tts import FasterQwen3TTS  # type: ignore[import-not-found]

            engine = FasterQwen3TTS.from_pretrained(str(self._model_path), max_seq_len=1536)
            engine.warmup()
            self._engine = engine

    def _resolve_speaker(self, voice_id: str) -> str:
        assert self._engine is not None
        inner = self._engine.model.model
        spk_table = getattr(getattr(inner, "config", None), "talker_config", None)
        spk_map = getattr(spk_table, "spk_id", None) or {}
        if not spk_map:
            return self._default_speaker or voice_id

        lower_to_actual = {str(k).lower(): str(k) for k in spk_map.keys()}
        mapped = self._speaker_map.get(voice_id.lower())
        if mapped and mapped.lower() in lower_to_actual:
            return lower_to_actual[mapped.lower()]
        if voice_id.lower() in lower_to_actual:
            return lower_to_actual[voice_id.lower()]
        if self._default_speaker and self._default_speaker.lower() in lower_to_actual:
            return lower_to_actual[self._default_speaker.lower()]
        return next(iter(spk_map.keys()))

    def _resolve_language(self, language: str) -> str:
        assert self._engine is not None
        candidate = _QWEN_LANG_MAP.get(language, "English")
        supported_fn = getattr(self._engine.model, "_supported_languages_set", None)
        supported = supported_fn() if callable(supported_fn) else None
        if not supported:
            return candidate
        if candidate.lower() in supported:
            return candidate
        if "english" in supported:
            return "English"
        return next(iter(supported))

    def synthesize_segment(
        self,
        text: str,
        *,
        language: str,
        voice_id: str,
        speed: float,
        pitch: float,
        emotion: Emotion,
    ) -> Iterator[tuple[np.ndarray, int]]:
        self.preload()
        with self._lock:
            assert self._engine is not None
            speaker = self._resolve_speaker(voice_id)
            qwen_lang = self._resolve_language(language)
            instruct = _EMOTION_INSTRUCT.get(emotion)
            stream = self._engine.generate_custom_voice_streaming(
                text=text,
                speaker=speaker,
                language=qwen_lang,
                instruct=instruct,
                chunk_size=12,
            )
            for chunk_audio, sample_rate, _timing in stream:
                samples = np.asarray(chunk_audio, dtype=np.float32).reshape(-1)
                if samples.size == 0:
                    continue
                adjusted = apply_speed_and_pitch(samples, int(sample_rate), speed=speed, pitch_semitones=pitch)
                yield adjusted, int(sample_rate)


class PiperTtsBackend(TtsBackend):
    """Local Piper ONNX TTS backend (CPU-friendly)."""

    name = "piper"
    device = "cpu"

    def __init__(self, onnx_path: Path | None) -> None:
        self._onnx_path = onnx_path
        self._lock = threading.Lock()
        self._voice = None

    def is_ready(self) -> tuple[bool, str | None]:
        if find_spec("piper") is None:
            return False, "missing_dependency:piper"
        if self._onnx_path is None or not self._onnx_path.is_file():
            return False, "missing_piper_model"
        return True, None

    @property
    def loaded(self) -> bool:
        return self._voice is not None

    def preload(self) -> None:
        ready, reason = self.is_ready()
        if not ready:
            raise RuntimeError(reason or "piper_unavailable")
        with self._lock:
            if self._voice is not None:
                return
            from piper.voice import PiperVoice  # type: ignore[import-not-found]

            self._voice = PiperVoice.load(str(self._onnx_path))

    def available_voices(self) -> list[str]:
        ok, _ = self.is_ready()
        if not ok or self._onnx_path is None:
            return []
        return [self._onnx_path.stem]

    def synthesize_segment(
        self,
        text: str,
        *,
        language: str,
        voice_id: str,
        speed: float,
        pitch: float,
        emotion: Emotion,
    ) -> Iterator[tuple[np.ndarray, int]]:
        self.preload()
        with self._lock:
            assert self._voice is not None
            chunks: list[np.ndarray] = []
            rate = int(getattr(self._voice.config, "sample_rate", 22050))
            for audio_bytes in self._voice.synthesize_stream_raw(text):
                arr = np.frombuffer(audio_bytes, dtype="<i2").astype(np.float32) / 32768.0
                chunks.append(arr)
            if not chunks:
                return
            merged = np.concatenate(chunks)
            adjusted = apply_speed_and_pitch(merged, rate, speed=speed, pitch_semitones=pitch)
            yield adjusted, rate


class EspeakTtsBackend(TtsBackend):
    """Local espeak-ng CLI TTS backend (CPU fallback when installed)."""

    name = "espeak-ng"
    device = "cpu"

    def __init__(self) -> None:
        self._binary = shutil.which("espeak-ng") or shutil.which("espeak")

    def is_ready(self) -> tuple[bool, str | None]:
        if not self._binary:
            return False, "missing_binary:espeak-ng"
        return True, None

    @property
    def loaded(self) -> bool:
        return self._binary is not None

    def preload(self) -> None:
        ready, reason = self.is_ready()
        if not ready:
            raise RuntimeError(reason or "espeak_unavailable")

    def available_voices(self) -> list[str]:
        return ["ko", "en", "ja"] if self.is_ready()[0] else []

    def synthesize_segment(
        self,
        text: str,
        *,
        language: str,
        voice_id: str,
        speed: float,
        pitch: float,
        emotion: Emotion,
    ) -> Iterator[tuple[np.ndarray, int]]:
        if not self._binary:
            raise RuntimeError("espeak_unavailable")
        voice_code = {"ko": "ko", "ja": "ja", "en": "en", "zh": "cmn"}.get(language, "en")
        wpm = max(80, min(450, int(round(175 * speed))))
        pitch_val = max(0, min(99, int(round(50 + pitch * 2.0))))
        proc = subprocess.run(
            [self._binary, "-v", voice_code, "-s", str(wpm), "-p", str(pitch_val), "--stdout", text],
            capture_output=True,
            check=True,
            timeout=15,
        )
        samples, rate = decode_audio_to_mono_f32(proc.stdout, max_seconds=60.0)
        yield samples, rate


class SyntheticTtsBackend(TtsBackend):
    """Deterministic formant audio generator for isolated tests (VOICE_TTS_BACKEND=synthetic only)."""

    name = "synthetic"
    device = "cpu"
    sample_rate = 16000

    def __init__(self) -> None:
        self._loaded = False

    def is_ready(self) -> tuple[bool, str | None]:
        return True, None

    @property
    def loaded(self) -> bool:
        return self._loaded

    def preload(self) -> None:
        self._loaded = True

    def available_voices(self) -> list[str]:
        return ["default", "local_ko_v1"]

    def synthesize_segment(
        self,
        text: str,
        *,
        language: str,
        voice_id: str,
        speed: float,
        pitch: float,
        emotion: Emotion,
    ) -> Iterator[tuple[np.ndarray, int]]:
        self._loaded = True
        rate = self.sample_rate
        digest = hashlib.sha256(voice_id.encode("utf-8")).digest()
        base_f0 = 175.0 + (digest[0] % 90)
        emotion_semitone = {
            "neutral": 0.0,
            "thinking": -1.0,
            "alert": 2.0,
            "happy": 2.5,
            "apologetic": -2.0,
        }[emotion]
        f0 = base_f0 * (2.0 ** ((pitch + emotion_semitone) / 12.0))
        f0 = max(65.0, min(880.0, f0))

        syllable_sec = max(0.03, 0.095 / max(0.25, min(4.0, speed)))
        pause_sec = max(0.02, 0.06 / max(0.25, min(4.0, speed)))

        parts: list[np.ndarray] = []
        for idx, ch in enumerate(text):
            if ch.isspace() or ch in ",.;:!?。！？、":
                parts.append(np.zeros(int(round(rate * pause_sec)), dtype=np.float32))
                continue
            n = max(160, int(round(rate * syllable_sec)))
            t = np.arange(n, dtype=np.float32) / float(rate)
            env = np.maximum(0.0, np.sin(np.pi * np.linspace(0.0, 1.0, n, dtype=np.float32))) ** 0.7
            # Vary second formant subtly per character so audio energy and spectrum vary naturally.
            char_mod = 1.0 + ((ord(ch) + idx) % 7) * 0.04
            sig = (
                0.24 * np.sin(2.0 * np.pi * f0 * char_mod * t)
                + 0.14 * np.sin(2.0 * np.pi * (f0 * 2.0 * char_mod) * t)
                + 0.08 * np.sin(2.0 * np.pi * (f0 * 3.1) * t)
            ) * env
            parts.append(sig.astype(np.float32))

        if not parts:
            parts.append(np.zeros(int(round(rate * 0.08)), dtype=np.float32))

        full = np.concatenate(parts)
        # Emit in ~0.4s chunks so streaming multi-chunk NDJSON is exercised deterministically.
        chunk_samples = int(rate * 0.4)
        for start in range(0, full.size, chunk_samples):
            yield full[start : start + chunk_samples], rate


class VoiceEngine:
    """Coordinates STT, TTS, truthful readiness, and ordered NDJSON speech streaming."""

    def __init__(self, config: WorkerConfig) -> None:
        self._config = config
        self._gpu = detect_gpu(config.device)
        self._stt = self._select_stt_backend()
        self._tts = self._select_tts_backend()

    @property
    def gpu(self) -> GpuInfo:
        return self._gpu

    def _select_stt_backend(self) -> SttBackend:
        cfg = self._config
        mode = cfg.stt_backend

        if mode == "none":
            return SttBackend()
        if mode == "synthetic":
            return SyntheticSttBackend()

        explicit_path = cfg.stt_model_path
        models_dir = cfg.models_dir

        if mode == "whisper":
            path = explicit_path or self._first_existing(
                models_dir / "whisper-turbo", models_dir / "whisper", models_dir
            )
            return WhisperTransformersSttBackend(path or (models_dir / "whisper-turbo"), self._gpu, cfg.gpu_min_free_mb)

        if mode == "faster-whisper":
            path = explicit_path or self._first_existing(models_dir / "faster-whisper", models_dir)
            return FasterWhisperSttBackend(path or (models_dir / "faster-whisper"), self._gpu, cfg.cpu_threads)

        if mode == "sensevoice":
            path = explicit_path or self._first_existing(models_dir / "sensevoice", models_dir)
            return SherpaSenseVoiceSttBackend(path or (models_dir / "sensevoice"), cfg.cpu_threads)

        # Auto discovery (strictly real backends, never synthetic).
        candidates: list[SttBackend] = []
        if explicit_path is not None:
            if _has_files(explicit_path, _SENSEVOICE_FILES):
                candidates.append(SherpaSenseVoiceSttBackend(explicit_path, cfg.cpu_threads))
            if _has_files(explicit_path, _FASTER_WHISPER_FILES):
                candidates.append(FasterWhisperSttBackend(explicit_path, self._gpu, cfg.cpu_threads))
            if _has_files(explicit_path, _WHISPER_HF_FILES):
                candidates.append(WhisperTransformersSttBackend(explicit_path, self._gpu, cfg.gpu_min_free_mb))
        else:
            if self._gpu.resolved_device == "cuda":
                for sub in ("whisper-turbo", "whisper"):
                    p = models_dir / sub
                    if _has_files(p, _WHISPER_HF_FILES):
                        candidates.append(WhisperTransformersSttBackend(p, self._gpu, cfg.gpu_min_free_mb))
                        break
            sv_dir = models_dir / "sensevoice"
            if _has_files(sv_dir, _SENSEVOICE_FILES):
                candidates.append(SherpaSenseVoiceSttBackend(sv_dir, cfg.cpu_threads))
            fw_dir = models_dir / "faster-whisper"
            if _has_files(fw_dir, _FASTER_WHISPER_FILES):
                candidates.append(FasterWhisperSttBackend(fw_dir, self._gpu, cfg.cpu_threads))

        for candidate in candidates:
            ok, _ = candidate.is_ready()
            if ok:
                return candidate
        return candidates[0] if candidates else SttBackend()

    def _select_tts_backend(self) -> TtsBackend:
        cfg = self._config
        mode = cfg.tts_backend

        if mode == "none":
            return TtsBackend()
        if mode == "synthetic":
            return SyntheticTtsBackend()

        explicit_path = cfg.tts_model_path
        models_dir = cfg.models_dir

        if mode == "qwen3":
            path = explicit_path or _find_qwen3_dir(models_dir) or (models_dir / "qwen3-tts")
            return FasterQwen3TtsBackend(path, self._gpu, cfg.tts_speaker_map, cfg.tts_default_speaker)

        if mode == "piper":
            onnx_path = _find_piper_onnx(explicit_path or (models_dir / "piper"))
            return PiperTtsBackend(onnx_path)

        if mode == "espeak":
            return EspeakTtsBackend()

        # Auto discovery (strictly real backends, never synthetic).
        candidates: list[TtsBackend] = []
        if explicit_path is not None:
            if _has_files(explicit_path, _QWEN3_FILES):
                candidates.append(
                    FasterQwen3TtsBackend(explicit_path, self._gpu, cfg.tts_speaker_map, cfg.tts_default_speaker)
                )
            piper_file = _find_piper_onnx(explicit_path)
            if piper_file is not None:
                candidates.append(PiperTtsBackend(piper_file))
        else:
            qwen_dir = _find_qwen3_dir(models_dir)
            if qwen_dir is not None:
                candidates.append(
                    FasterQwen3TtsBackend(qwen_dir, self._gpu, cfg.tts_speaker_map, cfg.tts_default_speaker)
                )
            piper_file = _find_piper_onnx(models_dir / "piper")
            if piper_file is not None:
                candidates.append(PiperTtsBackend(piper_file))
            espeak = EspeakTtsBackend()
            if espeak.is_ready()[0]:
                candidates.append(espeak)

        for candidate in candidates:
            ok, _ = candidate.is_ready()
            if ok:
                return candidate
        return candidates[0] if candidates else TtsBackend()

    @staticmethod
    def _first_existing(*paths: Path) -> Path | None:
        for p in paths:
            if p.exists():
                return p
        return None

    def stt_ready(self) -> tuple[bool, str | None]:
        return self._stt.is_ready()

    def tts_ready(self) -> tuple[bool, str | None]:
        return self._tts.is_ready()

    def available_voices(self) -> list[str]:
        ok, _ = self._tts.is_ready()
        if not ok:
            return []
        voices: list[str] = []
        for voice in self._tts.available_voices():
            if voice not in voices:
                voices.append(voice)
        for alias in self._config.tts_speaker_map.keys():
            if alias not in voices:
                voices.append(alias)
        return voices

    def validate_voice_provider(self, provider: str | None) -> bool:
        """Allowlist local provider names against the active backend without touching paths."""
        if provider is None or provider == "local-tts":
            return True
        active = self._tts.name
        if provider == "synthetic":
            return active == "synthetic"
        if provider in {"qwen3", "faster-qwen3-tts"}:
            return active == "faster-qwen3-tts"
        if provider == "piper":
            return active == "piper"
        if provider in {"espeak", "espeak-ng"}:
            return active == "espeak-ng"
        return False

    def preload(self, targets: list[str] | tuple[str, ...]) -> dict[str, str]:
        results: dict[str, str] = {}
        for target in targets:
            if target == "stt":
                ok, reason = self._stt.is_ready()
                if not ok:
                    results["stt"] = f"skipped:{reason or 'unavailable'}"
                else:
                    self._stt.preload()
                    results["stt"] = "loaded"
            elif target == "tts":
                ok, reason = self._tts.is_ready()
                if not ok:
                    results["tts"] = f"skipped:{reason or 'unavailable'}"
                else:
                    self._tts.preload()
                    results["tts"] = "loaded"
        return results

    def health_snapshot(self, *, character_count: int, runtime_sdk_present: bool) -> dict:
        stt_ok, stt_reason = self._stt.is_ready()
        tts_ok, tts_reason = self._tts.is_ready()
        ready = stt_ok and tts_ok

        overall_reason: str | None = None
        if not stt_ok and not tts_ok:
            overall_reason = "no_backend_loaded"
        elif not stt_ok:
            overall_reason = f"stt:{stt_reason or 'unavailable'}"
        elif not tts_ok:
            overall_reason = f"tts:{tts_reason or 'unavailable'}"

        payload: dict = {
            "status": "ok",
            "ready": ready,
            "stt": {
                "ready": stt_ok,
                "backend": self._stt.name,
                "device": self._stt.device,
                "loaded": self._stt.loaded,
                **({"reason": stt_reason} if stt_reason else {}),
            },
            "tts": {
                "ready": tts_ok,
                "backend": self._tts.name,
                "device": self._tts.device,
                "loaded": self._tts.loaded,
                **({"reason": tts_reason} if tts_reason else {}),
            },
            "voices": self.available_voices(),
            "gpu": self._gpu.to_dict(),
            "characters": {
                "count": character_count,
                "runtimeSdkPresent": runtime_sdk_present,
            },
        }
        if overall_reason is not None:
            payload["reason"] = overall_reason
        return payload

    def transcribe(self, raw_audio: bytes, language: str | None = None) -> dict:
        ok, reason = self._stt.is_ready()
        if not ok:
            raise RuntimeError(reason or "stt_not_ready")

        lang = language if language in {"ko", "ja", "en", "zh", "auto"} else self._config.default_language
        samples, sample_rate = decode_audio_to_mono_f32(raw_audio, max_seconds=self._config.max_audio_seconds)
        duration_ms = int(round((samples.size / float(sample_rate)) * 1000.0))
        samples_16k = resample_audio(samples, sample_rate, 16000)
        text = self._stt.transcribe(samples_16k, lang)
        return {
            "text": text,
            "language": lang,
            "backend": self._stt.name,
            "durationMs": duration_ms,
        }

    def speak_stream(
        self,
        req: SpeakRequest,
        manifest: CharacterManifest | None,
    ) -> Iterator[dict]:
        ok, reason = self._tts.is_ready()
        if not ok:
            raise RuntimeError(reason or "tts_not_ready")

        voice_override = req.voice
        requested_provider = (
            voice_override.provider if voice_override and voice_override.provider is not None else req.provider
        )
        if not self.validate_voice_provider(requested_provider):
            raise ValueError("unsupported_voice_provider")

        voice_id = (
            (voice_override.voiceId if voice_override and voice_override.voiceId is not None else None)
            or req.voiceId
            or (manifest.voice.voiceId if manifest else "default")
        )
        speed = (
            voice_override.speed
            if voice_override and voice_override.speed is not None
            else (req.speed if req.speed is not None else (manifest.voice.speed if manifest else 1.0))
        )
        pitch = (
            voice_override.pitch
            if voice_override and voice_override.pitch is not None
            else (req.pitch if req.pitch is not None else (manifest.voice.pitch if manifest else 0.0))
        )
        language = detect_language(req.text, req.language or (self._config.default_language if self._config.default_language != "auto" else None))
        # Validate emotion resolution (apologetic falls back to neutral on playback when unset in manifest).
        if manifest is not None:
            _ = manifest.resolve_emotion(req.emotion)

        segments = split_speech_segments(req.text)
        audio_seq = 0
        frame_seq = 0
        ts_ms = 0
        chars_per_sec = 9.0 if language in {"ko", "ja", "zh"} else 14.0

        for seg_text in segments:
            emitted_chars = 0
            seg_len = len(seg_text)
            chunk_iter = self._tts.synthesize_segment(
                seg_text,
                language=language,
                voice_id=voice_id,
                speed=speed,
                pitch=pitch,
                emotion=req.emotion,
            )

            any_chunk = False
            for (audio_np, sample_rate), is_last in iter_with_lookahead(chunk_iter):
                any_chunk = True
                wav_bytes = encode_wav_pcm16(audio_np, sample_rate)
                audio_chunk = VoiceAudioChunk(
                    type="voice:audio",
                    sessionId=req.sessionId,
                    seq=audio_seq,
                    format="wav",
                    data=base64.b64encode(wav_bytes).decode("ascii"),
                )
                audio_seq += 1
                yield audio_chunk.model_dump()

                if is_last:
                    chunk_caption = seg_text[emitted_chars:]
                    emitted_chars = seg_len
                else:
                    chunk_sec = audio_np.size / float(sample_rate) if sample_rate > 0 else 0.0
                    est = max(1, int(round(chunk_sec * chars_per_sec * speed)))
                    remaining = seg_len - emitted_chars
                    take = min(est, max(0, remaining - 1)) if remaining > 1 else 0
                    chunk_caption = seg_text[emitted_chars : emitted_chars + take]
                    emitted_chars += take

                frames, frame_seq, ts_ms = extract_voice_frames(
                    audio_np,
                    sample_rate,
                    session_id=req.sessionId,
                    emotion=req.emotion,
                    caption_text=chunk_caption,
                    start_seq=frame_seq,
                    base_ts_ms=ts_ms,
                    frame_ms=self._config.frame_ms,
                )
                for frame in frames:
                    yield frame.model_dump()

            if not any_chunk and seg_text:
                # Guarantee caption continuity even if an engine produced zero samples for a punctuation segment.
                silence = np.zeros(int(round(16000 * self._config.frame_ms / 1000.0)), dtype=np.float32)
                frames, frame_seq, ts_ms = extract_voice_frames(
                    silence,
                    16000,
                    session_id=req.sessionId,
                    emotion=req.emotion,
                    caption_text=seg_text,
                    start_seq=frame_seq,
                    base_ts_ms=ts_ms,
                    frame_ms=self._config.frame_ms,
                )
                for frame in frames:
                    yield frame.model_dump()
