"""Text-to-speech provider interface: one voice per language, chosen by configuration."""

from dataclasses import dataclass
from typing import Protocol


class TTSError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Speech:
    wav: bytes
    duration_ms: int
    synth_ms: int


class TextToSpeech(Protocol):
    def is_ready(self, language: str) -> bool: ...

    def synthesize(self, text: str, language: str, gender: str | None = None) -> Speech: ...
