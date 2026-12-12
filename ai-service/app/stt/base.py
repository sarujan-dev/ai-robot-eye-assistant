"""Speech-to-text provider interface."""

from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol


class STTError(Exception):
    """Transcription failure. `code` is safe to return to the backend."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Transcription:
    text: str
    language: str
    language_confidence: float
    #: "hint", "detected" or "fallback" (see app.stt.language)
    language_source: str
    language_candidates: dict[str, float] = field(default_factory=dict)
    duration_s: float = 0.0
    detect_ms: int = 0
    transcribe_ms: int = 0


class SpeechToText(Protocol):
    def is_ready(self) -> bool: ...

    def transcribe(self, wav_path: Path, language_hint: str | None) -> Transcription: ...
