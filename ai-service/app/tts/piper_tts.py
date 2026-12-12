"""Piper text-to-speech (local, CPU, ONNX). One default voice per language, plus optional male/female voices
(a model file and, for multi-speaker models, a speaker id) used by the Boy and Girl robots."""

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


Gender = str  # "male" | "female"


class PiperTTS:
    def __init__(self, voices: dict[str, Path], gender_voices: dict[tuple[str, Gender], tuple[Path, int | None]] | None = None) -> None:
        self.paths = voices
        self.gender_paths = gender_voices or {}
        self._voices: dict[str, object] = {}
        self._locks: dict[str, threading.Lock] = {}
        self._by_file: dict[Path, object] = {}
        self._gender: dict[tuple[str, Gender], tuple[object, int | None, threading.Lock]] = {}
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
                self._by_file[path] = voice
                log.info("loaded Piper voice %s for %s (warm-up %d ms)", path.name, lang, (time.perf_counter() - start) * 1000)
            except Exception as exc:  # report, do not crash the service
                self.errors[lang] = f"{type(exc).__name__}"
                log.exception("could not load Piper voice %s", path)

        # Male/female voices: reuse an already loaded model file (same lock: one ONNX session at a time).
        file_locks: dict[Path, threading.Lock] = {self.paths[l]: self._locks[l] for l in self._voices}
        for (lang, gender), (path, speaker) in self.gender_paths.items():
            try:
                voice = self._by_file.get(path)
                if voice is None:
                    if not path.is_file():
                        log.warning("%s %s voice file missing: %s", lang, gender, path.name)
                        continue
                    voice = PiperVoice.load(str(path))
                    with wave.open(io.BytesIO(), "wb") as w:
                        voice.synthesize_wav(WARMUP_TEXT.get(lang, "Hello."), w)
                    self._by_file[path] = voice
                    file_locks[path] = threading.Lock()
                self._gender[(lang, gender)] = (voice, speaker, file_locks.setdefault(path, threading.Lock()))
                log.info("%s %s voice: %s speaker %s", lang, gender, path.stem, speaker)
            except Exception:
                log.exception("could not load %s %s voice %s", lang, gender, path)

    def voice_info(self, language: str) -> dict[str, str | None]:
        """Which voice each robot gets for this language (None = falls back to the default voice)."""
        out: dict[str, str | None] = {}
        for gender in ("male", "female"):
            hit = self.gender_paths.get((language, gender))
            if hit is None or (language, gender) not in self._gender:
                out[gender] = None
            else:
                out[gender] = hit[0].stem if hit[1] is None else f"{hit[0].stem}#{hit[1]}"
        return out

    def is_ready(self, language: str) -> bool:
        return language in self._voices

    def synthesize(self, text: str, language: str, gender: Gender | None = None) -> Speech:
        text = " ".join(text.split())
        if not text:
            raise TTSError("empty_text", "Nothing to say.")
        if len(text) > MAX_TEXT_CHARS:
            raise TTSError("text_too_long", "The text is too long to speak.")
        chosen = self._gender.get((language, gender)) if gender else None
        if chosen is None:
            # No voice of that gender for this language: the default voice still answers.
            voice = self._voices.get(language)
            if voice is None:
                raise TTSError("tts_unavailable", "Voice output is not available for this language.")
            chosen = (voice, None, self._locks[language])
        voice, speaker, lock = chosen
        start = time.perf_counter()
        buf = io.BytesIO()
        with lock, wave.open(buf, "wb") as w:
            if speaker is None:
                voice.synthesize_wav(text, w)  # type: ignore[attr-defined]
            else:
                from piper import SynthesisConfig  # type: ignore[import-not-found]

                voice.synthesize_wav(text, w, syn_config=SynthesisConfig(speaker_id=speaker))  # type: ignore[attr-defined]
        synth_ms = int((time.perf_counter() - start) * 1000)
        data = buf.getvalue()
        with wave.open(io.BytesIO(data)) as r:
            duration_ms = int(r.getnframes() * 1000 / r.getframerate())
        if duration_ms == 0:
            raise TTSError("tts_failed", "No audio was produced.")
        return Speech(wav=data, duration_ms=duration_ms, synth_ms=synth_ms)
