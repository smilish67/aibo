"""Strict wire schemas aligned with packages/protocol."""
from __future__ import annotations

import math
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")
SLUG_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
MOUNT_PATH_PATTERN = re.compile(
    r"^/data/characters/[a-z0-9_-]+/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\.json$"
)

Emotion = Literal["neutral", "thinking", "alert", "happy", "apologetic"]
LanguageCode = Literal["ko", "ja", "en", "zh", "auto"]
AllowedVoiceProvider = Literal[
    "local-tts",
    "qwen3",
    "faster-qwen3-tts",
    "piper",
    "espeak",
    "espeak-ng",
    "synthetic",
]
ALLOWED_VOICE_PROVIDERS: frozenset[str] = frozenset(
    {"local-tts", "qwen3", "faster-qwen3-tts", "piper", "espeak", "espeak-ng", "synthetic"}
)
VOICE_ID_SAFE_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.: -]{0,127}$")
EMOTIONS: tuple[Emotion, ...] = ("neutral", "thinking", "alert", "happy", "apologetic")


def _validate_label(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("Expected string label")
    trimmed = value.strip()
    if not 1 <= len(trimmed) <= 200:
        raise ValueError("Label must be 1..200 characters after trimming")
    return trimmed


def _validate_id(value: str) -> str:
    if not isinstance(value, str) or not ID_PATTERN.fullmatch(value):
        raise ValueError("Invalid identifier")
    return value


def _validate_slug(value: str) -> str:
    if not isinstance(value, str) or not SLUG_PATTERN.fullmatch(value):
        raise ValueError("Invalid slug")
    return value


def _validate_finite_float(value: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError("Expected finite number")
    return float(value)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=False)


class MotionConfig(StrictModel):
    expression: str
    motion: str

    @field_validator("expression", "motion")
    @classmethod
    def check_label(cls, value: str) -> str:
        return _validate_label(value)


class Live2DConfig(StrictModel):
    modelJsonPath: str
    idleMotion: str
    lipSyncParam: str

    @field_validator("idleMotion", "lipSyncParam")
    @classmethod
    def check_label(cls, value: str) -> str:
        return _validate_label(value)

    @field_validator("modelJsonPath")
    @classmethod
    def check_mount_path(cls, value: str) -> str:
        if not isinstance(value, str) or not MOUNT_PATH_PATTERN.fullmatch(value):
            raise ValueError("Invalid character mount path")
        parts = value.split("/")
        if any(part in {"..", "."} for part in parts):
            raise ValueError("Path traversal is not allowed")
        return value


class VoiceConfig(StrictModel):
    provider: str
    voiceId: str
    speed: float = Field(ge=0.25, le=4.0)
    pitch: float = Field(ge=-24.0, le=24.0)

    @field_validator("provider", "voiceId")
    @classmethod
    def check_label(cls, value: str) -> str:
        return _validate_label(value)

    @field_validator("speed", "pitch")
    @classmethod
    def check_finite(cls, value: float) -> float:
        return _validate_finite_float(value)


class EmotionMap(StrictModel):
    neutral: MotionConfig
    thinking: MotionConfig
    alert: MotionConfig
    happy: MotionConfig
    apologetic: MotionConfig | None = None


class CharacterManifest(StrictModel):
    handle: str
    displayName: str
    live2d: Live2DConfig
    voice: VoiceConfig
    personaPrompt: str = Field(max_length=32_768)
    emotionMap: EmotionMap

    @field_validator("handle")
    @classmethod
    def check_handle(cls, value: str) -> str:
        return _validate_slug(value)

    @field_validator("displayName")
    @classmethod
    def check_display_name(cls, value: str) -> str:
        return _validate_label(value)

    @model_validator(mode="after")
    def check_mount_matches_handle(self) -> CharacterManifest:
        expected_prefix = f"/data/characters/{self.handle}/"
        if not self.live2d.modelJsonPath.startswith(expected_prefix):
            raise ValueError("Wrong character mount")
        return self

    def resolve_emotion(self, emotion: Emotion) -> MotionConfig:
        if emotion == "apologetic":
            return self.emotionMap.apologetic or self.emotionMap.neutral
        return getattr(self.emotionMap, emotion)

    def to_wire_dict(self) -> dict:
        return self.model_dump(exclude_none=True)


class SpeakVoiceOverride(StrictModel):
    """Optional validated voice override matching CharacterManifest.voice fields."""

    provider: AllowedVoiceProvider | None = None
    voiceId: str | None = None
    speed: float | None = Field(default=None, ge=0.25, le=4.0)
    pitch: float | None = Field(default=None, ge=-24.0, le=24.0)

    @field_validator("voiceId")
    @classmethod
    def check_voice_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = _validate_label(value)
        if not VOICE_ID_SAFE_PATTERN.fullmatch(trimmed) or ".." in trimmed:
            raise ValueError("Invalid voiceId")
        return trimmed

    @field_validator("speed", "pitch")
    @classmethod
    def check_optional_finite(cls, value: float | None) -> float | None:
        if value is None:
            return None
        return _validate_finite_float(value)


class SpeakRequest(StrictModel):
    sessionId: str
    handle: str
    text: str
    emotion: Emotion = "neutral"
    voice: SpeakVoiceOverride | None = None
    voiceId: str | None = None
    speed: float | None = Field(default=None, ge=0.25, le=4.0)
    pitch: float | None = Field(default=None, ge=-24.0, le=24.0)
    language: LanguageCode | None = None
    provider: AllowedVoiceProvider | None = None

    @field_validator("sessionId")
    @classmethod
    def check_session_id(cls, value: str) -> str:
        return _validate_id(value)

    @field_validator("handle")
    @classmethod
    def check_handle(cls, value: str) -> str:
        return _validate_slug(value)

    @field_validator("text")
    @classmethod
    def check_text(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("Text must be a string")
        trimmed = value.strip()
        if not trimmed or len(trimmed) > 16_000:
            raise ValueError("Text must be non-empty")
        return trimmed

    @field_validator("voiceId")
    @classmethod
    def check_optional_voice_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = _validate_label(value)
        if not VOICE_ID_SAFE_PATTERN.fullmatch(trimmed) or ".." in trimmed:
            raise ValueError("Invalid voiceId")
        return trimmed

    @field_validator("speed", "pitch")
    @classmethod
    def check_optional_finite(cls, value: float | None) -> float | None:
        if value is None:
            return None
        return _validate_finite_float(value)


class VoiceFrame(StrictModel):
    """Exact strict 8-field VoiceFrame matching packages/protocol/src/events.ts."""

    type: Literal["voice:frame"] = "voice:frame"
    sessionId: str
    seq: int = Field(ge=0)
    tsMs: int = Field(ge=0)
    rms: float = Field(ge=0.0, le=1.0)
    viseme: str = Field(max_length=32)
    emotion: Emotion
    captionDelta: str = Field(max_length=4096)

    @field_validator("sessionId")
    @classmethod
    def check_session_id(cls, value: str) -> str:
        return _validate_id(value)

    @field_validator("rms")
    @classmethod
    def check_rms(cls, value: float) -> float:
        return _validate_finite_float(value)


class VoiceAudioChunk(StrictModel):
    type: Literal["voice:audio"] = "voice:audio"
    sessionId: str
    seq: int = Field(ge=0)
    format: Literal["wav"] = "wav"
    data: str = Field(min_length=1)

    @field_validator("sessionId")
    @classmethod
    def check_session_id(cls, value: str) -> str:
        return _validate_id(value)


class PreloadRequest(StrictModel):
    targets: list[Literal["stt", "tts"]] = Field(default_factory=lambda: ["stt", "tts"])
