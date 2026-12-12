"""Piper text-to-speech (local, CPU, ONNX). One voice model per language."""

import io
import logging
import threading
import time
import wave
from pathlib import Path

from app.tts.base import Speech, TTSError

log = logging.getLogger(__name__)

#: Longest text accepted for one request. Spoken answers are short; the backend caps them first.
MAX_TEXT_CHARS = 1200

WARMUP_TEXT = {"en": "Hello, I am ready.", "ta": "வணக்கம், நான் தயார்.", "si": "ආයුබෝවන්, මම සූදානම්."}


class PiperTTS:
    def __init__(self, voices: dict[str, Path]) -> None:
        self.paths = voices
        self._voices: dict[str, object] = {}
        self._locks: dict[str, threading.Lock] = {}
        self.errors: dict[str, str] = {}

    def load(self) -> None:
        try:
            from piper_tts import PiperVoice  # type: ignore[import-not-found]
        except ImportError:  # older package name
            from piper import PiperVoice  # type: ignore[import-not-found,no-redef]
        for lang, path in self.paths.items():
            if not path.is_file():
                self.errors[lang] = f"voice file missing: {path.name}"
                continue
            try:
                voice = PiperVoice.load(str(path))
                # Warm-up: the first synthesis on a fresh ONNX session is several times slower than the rest.
                start = time.perf_counter()
                # Two passes (short, then answer-length) so both small and large input shapes are prepared.
                for text in (WARMUP_TEXT.get(lang, "Hello."), " ".join([WARMUP_TEXT.get(lang, "Hello.")] * 8)):
                    with wave.open(io.BytesIO(), "wb") as w:
                        voice.synthesize_wav(text, w)
                self._voices[lang] = voice
                self._locks[lang] = threading.Lock()
                log.info("loaded Piper voice %s for %s (warm-up %d ms)", path.name, lang, (time.perf_counter() - start) * 1000)
            except Exception as exc:  # report, do not crash the service
                self.errors[lang] = f"{type(exc).__name__}"
                log.exception("could not load Piper voice %s", path)

    def is_ready(self, language: str) -> bool:
        return language in self._voices

    def synthesize(self, text: str, language: str) -> Speech:
        text = " ".join(text.split())
        if not text:
            raise TTSError("empty_text", "Nothing to say.")
        if len(text) > MAX_TEXT_CHARS:
            raise TTSError("text_too_long", "The text is too long to speak.")
        voice = self._voices.get(language)
        if voice is None:
            raise TTSError("tts_unavailable", "Voice output is not available for this language.")
        start = time.perf_counter()
        buf = io.BytesIO()
        with self._locks[language], wave.open(buf, "wb") as w:
            voice.synthesize_wav(text, w)  # type: ignore[attr-defined]
        synth_ms = int((time.perf_counter() - start) * 1000)
        data = buf.getvalue()
        with wave.open(io.BytesIO(data)) as r:
            duration_ms = int(r.getnframes() * 1000 / r.getframerate())
        if duration_ms == 0:
            raise TTSError("tts_failed", "No audio was produced.")
        return Speech(wav=data, duration_ms=duration_ms, synth_ms=synth_ms)
