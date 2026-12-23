"""Audio decoding, resampling, speed/pitch DSP, and Korean/multilingual lip-sync framing."""
from __future__ import annotations

import io
import math
import re
import wave
from typing import Iterable

import numpy as np

from schemas import Emotion, VoiceFrame

MIN_SAMPLE_RATE = 8000
MAX_SAMPLE_RATE = 96000
SILENCE_RMS_THRESHOLD = 0.008

# Hangul Unicode decomposition tables (U+AC00..U+D7A3)
_CHOSEONG_VISEME = (
    "KK",   # ㄱ
    "KK",   # ㄲ
    "TH",   # ㄴ
    "TH",   # ㄷ
    "TH",   # ㄸ
    "L",    # ㄹ
    "MBP",  # ㅁ
    "MBP",  # ㅂ
    "MBP",  # ㅃ
    "CH",   # ㅅ
    "CH",   # ㅆ
    "",     # ㅇ (silent onset)
    "CH",   # ㅈ
    "CH",   # ㅉ
    "CH",   # ㅊ
    "KK",   # ㅋ
    "TH",   # ㅌ
    "MBP",  # ㅍ
    "AA",   # ㅎ
)

_JUNGSEONG_VISEME = (
    "AA",  # ㅏ
    "EE",  # ㅐ
    "AA",  # ㅑ
    "EE",  # ㅒ
    "OO",  # ㅓ
    "EE",  # ㅔ
    "OO",  # ㅕ
    "EE",  # ㅖ
    "OO",  # ㅗ
    "AA",  # ㅘ
    "EE",  # ㅙ
    "EE",  # ㅚ
    "OO",  # ㅛ
    "UU",  # ㅜ
    "OO",  # ㅝ
    "EE",  # ㅞ
    "II",  # ㅟ
    "UU",  # ㅠ
    "UU",  # ㅡ
    "II",  # ㅢ
    "II",  # ㅣ
)

_JONGSEONG_BILABIAL = frozenset({16, 17, 18, 26})  # ㅁ, ㅂ, ㅄ, ㅍ

_LATIN_VISEME = {
    "a": "AA",
    "e": "EE",
    "i": "II",
    "o": "OO",
    "u": "UU",
    "y": "II",
    "m": "MBP",
    "b": "MBP",
    "p": "MBP",
    "f": "FV",
    "v": "FV",
    "l": "L",
    "r": "L",
    "s": "CH",
    "z": "CH",
    "c": "CH",
    "j": "CH",
    "t": "TH",
    "d": "TH",
    "n": "TH",
    "k": "KK",
    "g": "KK",
    "q": "KK",
    "w": "UU",
    "h": "AA",
    "x": "CH",
}

_KANA_VOWEL_GROUPS = (
    ("あかさたなはまやらわがざだばぱぁゃアカサタナハマヤラワガザダバパァャ", "AA"),
    ("いきしちにひみりぎじぢびぴぃイキシチニヒミリギジヂビピィ", "II"),
    ("うくすつぬふむゆるぐずづぶぷぅゅっウクスツヌフムユルグズヅブプゥュッ", "UU"),
    ("えけせてねへめれげぜでべぺぇエケセテネヘメレゲゼデベペェ", "EE"),
    ("おこそとのほもよろをごぞどぼぽぉょオコソトノホモヨロヲゴゾドボポォョ", "OO"),
    ("んン", "MBP"),
)
_KANA_VISEME = {ch: vis for chars, vis in _KANA_VOWEL_GROUPS for ch in chars}


def detect_language(text: str, requested: str | None = None) -> str:
    if requested in {"ko", "ja", "en", "zh"}:
        return requested
    hangul = 0
    kana = 0
    han = 0
    for ch in text:
        code = ord(ch)
        if 0xAC00 <= code <= 0xD7A3 or 0x1100 <= code <= 0x11FF or 0x3130 <= code <= 0x318F:
            hangul += 1
        elif 0x3040 <= code <= 0x30FF:
            kana += 1
        elif 0x4E00 <= code <= 0x9FFF or 0x3400 <= code <= 0x4DBF:
            han += 1
    if hangul > 0 and hangul >= kana:
        return "ko"
    if kana > 0:
        return "ja"
    return "zh" if han > 0 else "en"


def split_speech_segments(text: str, max_chars: int = 140) -> list[str]:
    """Split text into natural segments while preserving exact character sequence."""
    cleaned = text.strip()
    if not cleaned:
        return []
    segments: list[str] = []
    pos = 0
    total = len(cleaned)
    while pos < total:
        remaining = total - pos
        if remaining <= max_chars:
            segments.append(cleaned[pos:])
            break
        window = cleaned[pos : pos + max_chars]
        sentence_cuts = [m.end() for m in re.finditer(r"[.!?。！？\n]+\s*", window)]
        if sentence_cuts:
            cut = sentence_cuts[-1]
        else:
            clause_cuts = [m.end() for m in re.finditer(r"[,、，;:]\s*|\s+", window)]
            cut = clause_cuts[-1] if clause_cuts else max_chars
        if cut <= 0:
            cut = max_chars
        segments.append(cleaned[pos : pos + cut])
        pos += cut
    return segments


def decode_audio_to_mono_f32(data: bytes, max_seconds: float = 120.0) -> tuple[np.ndarray, int]:
    """Decode WAV (and FLAC/OGG when soundfile is installed) into mono float32 in [-1, 1]."""
    if not data:
        raise ValueError("Empty audio payload")

    try:
        with wave.open(io.BytesIO(data), "rb") as wav_in:
            rate = wav_in.getframerate()
            channels = wav_in.getnchannels()
            width = wav_in.getsampwidth()
            frames = wav_in.getnframes()
            if not MIN_SAMPLE_RATE <= rate <= MAX_SAMPLE_RATE:
                raise ValueError("Unsupported sample rate")
            if not 1 <= channels <= 8:
                raise ValueError("Unsupported channel count")
            if frames <= 0 or frames > int(rate * max_seconds):
                raise ValueError("Audio duration out of allowed bounds")
            raw = wav_in.readframes(frames)
            expected = frames * channels * width
            if len(raw) != expected:
                raise ValueError("Truncated WAV payload")
            samples = _pcm_bytes_to_f32(raw, width)
            if channels > 1:
                samples = samples.reshape(-1, channels).mean(axis=1)
            return np.clip(samples.astype(np.float32, copy=False), -1.0, 1.0), rate
    except (wave.Error, EOFError):
        pass

    try:
        import soundfile as sf  # type: ignore[import-not-found]
    except ImportError as exc:
        raise ValueError("Unsupported audio format (expected PCM WAV)") from exc

    try:
        audio, rate = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    except Exception as exc:
        raise ValueError("Unreadable audio payload") from exc

    if not MIN_SAMPLE_RATE <= int(rate) <= MAX_SAMPLE_RATE:
        raise ValueError("Unsupported sample rate")
    if audio.shape[0] <= 0 or audio.shape[0] > int(rate * max_seconds):
        raise ValueError("Audio duration out of allowed bounds")
    if audio.shape[1] > 8:
        raise ValueError("Unsupported channel count")
    mono = audio.mean(axis=1).astype(np.float32, copy=False)
    return np.clip(mono, -1.0, 1.0), int(rate)


def _pcm_bytes_to_f32(raw: bytes, sampwidth: int) -> np.ndarray:
    if sampwidth == 1:
        arr = np.frombuffer(raw, dtype=np.uint8).astype(np.float32)
        return (arr - 128.0) / 128.0
    if sampwidth == 2:
        arr = np.frombuffer(raw, dtype="<i2").astype(np.float32)
        return arr / 32768.0
    if sampwidth == 3:
        raw_u8 = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        vals = (
            raw_u8[:, 0].astype(np.int32)
            | (raw_u8[:, 1].astype(np.int32) << 8)
            | (raw_u8[:, 2].astype(np.int32) << 16)
        )
        vals = np.where(vals >= 0x800000, vals - 0x1000000, vals)
        return vals.astype(np.float32) / 8388608.0
    if sampwidth == 4:
        arr = np.frombuffer(raw, dtype="<i4").astype(np.float32)
        return arr / 2147483648.0
    raise ValueError("Unsupported PCM sample width")


def resample_audio(samples: np.ndarray, src_rate: int, dst_rate: int) -> np.ndarray:
    if src_rate == dst_rate or samples.size == 0:
        return samples.astype(np.float32, copy=False)
    try:
        from scipy.signal import resample_poly  # type: ignore[import-not-found]

        factor = math.gcd(src_rate, dst_rate)
        resampled = resample_poly(samples, dst_rate // factor, src_rate // factor)
        return np.clip(resampled.astype(np.float32, copy=False), -1.0, 1.0)
    except ImportError:
        pass

    dst_len = max(1, int(round(samples.size * (dst_rate / src_rate))))
    x_old = np.linspace(0.0, 1.0, num=samples.size, endpoint=False)
    x_new = np.linspace(0.0, 1.0, num=dst_len, endpoint=False)
    return np.interp(x_new, x_old, samples).astype(np.float32)


def encode_wav_pcm16(samples: np.ndarray, sample_rate: int) -> bytes:
    clean = np.nan_to_num(np.asarray(samples, dtype=np.float32), nan=0.0, posinf=1.0, neginf=-1.0)
    clipped = np.clip(clean, -1.0, 1.0)
    pcm = np.round(clipped * 32767.0).astype("<i2").tobytes()
    out = io.BytesIO()
    with wave.open(out, "wb") as wav_out:
        wav_out.setnchannels(1)
        wav_out.setsampwidth(2)
        wav_out.setframerate(int(sample_rate))
        wav_out.writeframes(pcm)
    return out.getvalue()


def _phase_vocoder_time_stretch(samples: np.ndarray, rate: float) -> np.ndarray:
    """Pure-NumPy STFT phase vocoder. rate > 1 speeds up (shorter); rate < 1 slows down."""
    if samples.size < 256 or abs(rate - 1.0) < 1e-3:
        return samples.astype(np.float32, copy=False)

    n_fft = 1024 if samples.size >= 1024 else 256
    hop = n_fft // 4
    window = np.hanning(n_fft).astype(np.float32)

    pad = n_fft // 2
    padded = np.pad(samples.astype(np.float32, copy=False), (pad, pad), mode="reflect")
    num_frames = 1 + (padded.size - n_fft) // hop
    if num_frames < 2:
        new_len = max(1, int(round(samples.size / rate)))
        return np.interp(
            np.linspace(0.0, 1.0, num=new_len, endpoint=False),
            np.linspace(0.0, 1.0, num=samples.size, endpoint=False),
            samples,
        ).astype(np.float32)

    indices = np.arange(n_fft)[None, :] + (np.arange(num_frames) * hop)[:, None]
    frames = padded[indices] * window[None, :]
    spec = np.fft.rfft(frames, axis=1)

    time_steps = np.arange(0.0, num_frames - 1, rate, dtype=np.float64)
    if time_steps.size == 0:
        time_steps = np.array([0.0], dtype=np.float64)

    n_bins = spec.shape[1]
    omega = 2.0 * np.pi * np.arange(n_bins, dtype=np.float64) * hop / n_fft
    phase_acc = np.angle(spec[0]).astype(np.float64)

    out_spec = np.empty((time_steps.size, n_bins), dtype=np.complex128)
    for idx, step in enumerate(time_steps):
        frame_i = int(step)
        frac = step - frame_i
        spec_a = spec[frame_i]
        spec_b = spec[min(frame_i + 1, num_frames - 1)]
        mag = (1.0 - frac) * np.abs(spec_a) + frac * np.abs(spec_b)
        if idx == 0:
            out_spec[idx] = mag * np.exp(1j * phase_acc)
            continue
        delta = np.angle(spec_b) - np.angle(spec_a) - omega
        delta -= 2.0 * np.pi * np.round(delta / (2.0 * np.pi))
        phase_acc += omega + delta
        out_spec[idx] = mag * np.exp(1j * phase_acc)

    out_frames = np.fft.irfft(out_spec, n=n_fft, axis=1).astype(np.float32) * window[None, :]
    out_len = (time_steps.size - 1) * hop + n_fft
    out = np.zeros(out_len, dtype=np.float32)
    norm = np.zeros(out_len, dtype=np.float32)
    win_sq = window * window
    for idx in range(time_steps.size):
        start = idx * hop
        out[start : start + n_fft] += out_frames[idx]
        norm[start : start + n_fft] += win_sq

    valid = norm > 1e-6
    out[valid] /= norm[valid]
    trimmed = out[pad : max(pad + 1, out_len - pad)]
    return np.clip(trimmed, -1.0, 1.0).astype(np.float32, copy=False)


def apply_speed_and_pitch(
    samples: np.ndarray,
    sample_rate: int,
    speed: float = 1.0,
    pitch_semitones: float = 0.0,
) -> np.ndarray:
    """Apply speaking speed (0.25..4.0) and pitch shift (-24..24 semitones) in a single pass."""
    if samples.size == 0:
        return samples.astype(np.float32, copy=False)

    speed_clamped = max(0.25, min(4.0, float(speed)))
    pitch_clamped = max(-24.0, min(24.0, float(pitch_semitones)))
    if abs(speed_clamped - 1.0) < 1e-3 and abs(pitch_clamped) < 1e-3:
        return samples.astype(np.float32, copy=False)

    pitch_factor = 2.0 ** (pitch_clamped / 12.0)
    stretch_rate = speed_clamped / pitch_factor

    stretched = _phase_vocoder_time_stretch(samples, stretch_rate)
    if abs(pitch_factor - 1.0) < 1e-3:
        return stretched

    target_len = max(1, int(round(stretched.size / pitch_factor)))
    x_old = np.linspace(0.0, 1.0, num=stretched.size, endpoint=False)
    x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
    shifted = np.interp(x_new, x_old, stretched).astype(np.float32)
    return np.clip(shifted, -1.0, 1.0)


def text_to_visemes(text: str) -> list[str]:
    """Convert Korean Hangul, Japanese Kana, or Latin text into Live2D viseme tokens."""
    visemes: list[str] = []
    for ch in text:
        if ch.isspace() or ch in ",.;:!?~-…()[]{}\"'·、。！？":
            if visemes and visemes[-1] != "SIL":
                visemes.append("SIL")
            continue
        code = ord(ch)
        if 0xAC00 <= code <= 0xD7A3:
            offset = code - 0xAC00
            cho = offset // 588
            jung = (offset % 588) // 28
            jong = offset % 28
            onset = _CHOSEONG_VISEME[cho]
            if onset:
                visemes.append(onset)
            visemes.append(_JUNGSEONG_VISEME[jung])
            if jong in _JONGSEONG_BILABIAL:
                visemes.append("MBP")
            continue
        if ch in _KANA_VISEME:
            visemes.append(_KANA_VISEME[ch])
            continue
        lower = ch.lower()
        if lower in _LATIN_VISEME:
            visemes.append(_LATIN_VISEME[lower])
            continue
        if ch.isalnum():
            visemes.append("AA")
    return [v for v in visemes if v != "SIL"] or ["AA"]


def _distribute_caption(text: str, frame_count: int) -> list[str]:
    """Partition text across frame_count slots so ''.join(result) == text without splitting chars."""
    if frame_count <= 0:
        return []
    if not text:
        return [""] * frame_count
    if frame_count == 1:
        return [text]

    total = len(text)
    deltas = [""] * frame_count
    prev = 0
    for idx in range(frame_count):
        end = int(round((idx + 1) * total / frame_count))
        if idx == frame_count - 1:
            end = total
        if end > prev:
            deltas[idx] = text[prev:end]
            prev = end
    return deltas


def extract_voice_frames(
    samples: np.ndarray,
    sample_rate: int,
    *,
    session_id: str,
    emotion: Emotion,
    caption_text: str,
    start_seq: int,
    base_ts_ms: int,
    frame_ms: int = 40,
) -> tuple[list[VoiceFrame], int, int]:
    """Build strictly ordered VoiceFrame records aligned to actual audio RMS and visemes."""
    mono = np.asarray(samples, dtype=np.float32).reshape(-1)
    hop_samples = max(1, int(round(sample_rate * frame_ms / 1000.0)))
    total_samples = mono.size
    frame_count = max(1, int(math.ceil(total_samples / hop_samples)))

    rms_values: list[float] = []
    for idx in range(frame_count):
        start = idx * hop_samples
        end = min(total_samples, start + hop_samples)
        window = mono[start:end]
        if window.size == 0:
            raw_rms = 0.0
        else:
            raw_rms = float(np.sqrt(np.mean(window * window)))
        if raw_rms < SILENCE_RMS_THRESHOLD:
            norm_rms = 0.0
        else:
            norm_rms = min(1.0, round(raw_rms * 3.2, 4))
        rms_values.append(norm_rms)

    viseme_seq = text_to_visemes(caption_text)
    active_indices = [idx for idx, r in enumerate(rms_values) if r > 0.0]
    active_visemes: dict[int, str] = {}
    if active_indices:
        active_len = len(active_indices)
        vis_len = len(viseme_seq)
        for rank, frame_idx in enumerate(active_indices):
            vis_idx = min(vis_len - 1, int(rank * vis_len / active_len))
            active_visemes[frame_idx] = viseme_seq[vis_idx]

    caption_slices = _distribute_caption(caption_text, frame_count)
    frames: list[VoiceFrame] = []
    for idx in range(frame_count):
        rms_val = rms_values[idx]
        viseme = active_visemes.get(idx, "SIL") if rms_val > 0.0 else "SIL"
        ts_ms = base_ts_ms + int(round(idx * frame_ms))
        frames.append(
            VoiceFrame(
                type="voice:frame",
                sessionId=session_id,
                seq=start_seq + idx,
                tsMs=ts_ms,
                rms=rms_val,
                viseme=viseme,
                emotion=emotion,
                captionDelta=caption_slices[idx],
            )
        )

    duration_ms = int(round((total_samples / float(sample_rate)) * 1000.0)) if sample_rate > 0 else 0
    next_ts_ms = base_ts_ms + max(duration_ms, frame_count * frame_ms)
    return frames, start_seq + frame_count, next_ts_ms


def iter_with_lookahead(items: Iterable):
    """Yield (item, is_last) with 1-item lookahead so streaming stays low-latency."""
    iterator = iter(items)
    try:
        current = next(iterator)
    except StopIteration:
        return
    for nxt in iterator:
        yield current, False
        current = nxt
    yield current, True
