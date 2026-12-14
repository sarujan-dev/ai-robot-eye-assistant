"""faster-whisper (CTranslate2) speech-to-text with a multilingual Whisper model."""

import logging
import threading
import time
import wave
from pathlib import Path

import numpy as np

from app.config.settings import Language
from app.stt.base import STTError, Transcription
from app.stt.language import choose_language

log = logging.getLogger(__name__)

#: Upper bound on generated tokens per second of audio (measured: en ~4, ta ~10, si ~14; max 17).
MAX_TOKENS_PER_SECOND = 30


class FasterWhisperSTT:
    def __init__(
        self,
        model_dir: Path,
        *,
        device: str,
        compute_type: str,
        cpu_threads: int,
        beam_size: int,
        confidence_threshold: float,
        fallback_language: Language,
        workers: int = 1,
        reuse_encoder: bool = True,
        hotwords: dict[str, str] | None = None,
    ) -> None:
        #: Per language: words to expect (place names, topics), passed to Whisper as hotwords.
        self.hotwords = {k: v for k, v in (hotwords or {}).items() if v and v.strip()}
        self.model_dir = model_dir
        self.device = device
        self.compute_type = compute_type
        self.cpu_threads = cpu_threads
        self.beam_size = beam_size
        self.threshold = confidence_threshold
        self.fallback: Language = fallback_language
        self._model = None
        # At most `workers` transcriptions at once (measured: 2 × 4 threads gives ~23% more throughput than
        # 1 × 4 on the i7-1355U; more parallel jobs make each one too slow).
        self.workers = max(1, workers)
        self._lock = threading.BoundedSemaphore(self.workers)
        #: Encode the first 30 s window once and use it for both language detection and transcription.
        self.reuse_encoder = reuse_encoder
        self._encoded = threading.local()  # per-thread: parallel transcriptions never share a cache entry
        self.encoder_reuse_hits = 0
        self.load_error: str | None = None
        self.load_ms: int | None = None

    def model_present(self) -> bool:
        return (self.model_dir / "model.bin").is_file()

    def load(self) -> None:
        """Loads the model from local disk only. Never downloads."""
        if not self.model_present():
            self.load_error = f"model not found in {self.model_dir}; run scripts/download_models.py"
            log.warning(self.load_error)
            return
        from faster_whisper import WhisperModel  # imported lazily: heavy

        start = time.perf_counter()
        try:
            self._model = WhisperModel(
                str(self.model_dir),
                device=self.device,
                compute_type=self.compute_type,
                cpu_threads=self.cpu_threads,
                num_workers=self.workers,
                local_files_only=True,
            )
            self._install_encoder_cache()
            self.load_ms = int((time.perf_counter() - start) * 1000)
            self.load_error = None
            log.info("whisper model loaded from %s in %d ms", self.model_dir.name, self.load_ms)
        except Exception as exc:  # noqa: BLE001 - surface any load failure as "not ready"
            self.load_error = f"model failed to load: {type(exc).__name__}"
            log.exception("whisper model failed to load")

    def _install_encoder_cache(self) -> None:
        """Wraps the model's encoder: if the window about to be encoded is exactly the one encoded during language
        detection (same thread), the stored result is returned instead of encoding again. Any difference (a
        different window, a later 30 s window) falls through to the real encoder, so results cannot change."""
        model = self._model
        real_encode = model.encode
        local = self._encoded

        def encode(features: np.ndarray):  # type: ignore[no-untyped-def]
            pending = getattr(local, "pending", None)
            if pending is not None:
                local.pending = None
                window, encoded = pending
                if window.shape == features.shape and np.array_equal(window, features):
                    self.encoder_reuse_hits += 1
                    return encoded
            return real_encode(features)

        model.encode = encode

    def _detect_and_cache(self, audio: np.ndarray) -> dict[str, float]:
        """Language probabilities from the first window, computed exactly as transcribe() will compute that
        window (same speech filtering, same frame slicing), so the encoder output can be reused."""
        from faster_whisper.audio import pad_or_trim
        from faster_whisper.vad import VadOptions, collect_chunks, get_speech_timestamps

        model = self._model
        chunks = get_speech_timestamps(audio, VadOptions())
        if not chunks:
            raise STTError("no_speech", "No speech was recognised.")
        speech = np.concatenate(collect_chunks(audio, chunks)[0], axis=0)
        features = model.feature_extractor(speech)
        content_frames = features.shape[-1] - 1  # transcribe() leaves out the final frame
        window = pad_or_trim(features[:, : min(model.feature_extractor.nb_max_frames, content_frames)])
        encoded = model.encode(window)  # the wrapper has nothing pending yet, so this really encodes
        self._encoded.pending = (window, encoded)
        results = model.model.detect_language(encoded)[0]
        return {token[2:-2]: float(p) for token, p in results}

    def _hotword_tokens(self, language: str) -> int:
        """Prompt length taken by this language's hotwords (plus Whisper's own prompt tokens), counted once."""
        words = self.hotwords.get(language)
        if not words or self._model is None:
            return 0
        cache = self.__dict__.setdefault("_hot_len", {})
        if language not in cache:
            cache[language] = len(self._model.hf_tokenizer.encode(" " + words.strip()).ids) + 8
        return cache[language]

    def is_ready(self) -> bool:
        return self._model is not None

    def transcribe(self, wav_path: Path, language_hint: str | None) -> Transcription:
        if self._model is None:
            raise STTError("stt_unavailable", "Speech recognition is not available.")

        with self._lock:
            audio = read_wav_16k_mono(wav_path)
            duration = len(audio) / 16000.0

            detect_ms = 0
            probabilities: dict[str, float] = {}
            if language_hint not in ("ta", "en", "si"):
                t0 = time.perf_counter()
                if self.reuse_encoder:
                    probabilities = self._detect_and_cache(audio)
                else:
                    _, _, all_probs = self._model.detect_language(audio=audio, vad_filter=True)
                    probabilities = dict(all_probs)
                detect_ms = int((time.perf_counter() - t0) * 1000)
            decision = choose_language(probabilities, language_hint, self.threshold, self.fallback)

            t1 = time.perf_counter()
            segments, _info = self._model.transcribe(
                audio,
                language=decision.language,
                task="transcribe",  # never translate: keep the original language
                beam_size=self.beam_size,
                vad_filter=True,  # skip silence; reduces hallucinated text on quiet audio
                condition_on_previous_text=False,
                without_timestamps=True,
                # Whisper's default retries up to 6 times at rising temperatures when unsure; on this CPU
                # that turned 4 s clips into 25-50 s. One retry keeps most of the benefit.
                temperature=[0.0, 0.4],
                # Bound the output by the audio length, so a repetition loop cannot run on.
                # Tamil and Sinhala need many tokens per word, so the allowance is generous.
                # Hotwords go into Whisper's prompt and share its 448-token window with the answer.
                max_new_tokens=min(440 - self._hotword_tokens(decision.language), int(duration * MAX_TOKENS_PER_SECOND) + 24),
                hotwords=self.hotwords.get(decision.language),
            )
            try:
                text = " ".join(s.text.strip() for s in segments).strip()
                hot = self.hotwords.get(decision.language)
                if hot and echoes_hotwords(text, hot):
                    # Whisper sometimes reads the hint list back instead of the speech: transcribe again without it.
                    self._encoded.pending = None
                    segments, _info = self._model.transcribe(
                        audio, language=decision.language, task="transcribe", beam_size=self.beam_size, vad_filter=True,
                        condition_on_previous_text=False, without_timestamps=True, temperature=[0.0, 0.4],
                        max_new_tokens=min(440, int(duration * MAX_TOKENS_PER_SECOND) + 24),
                    )
                    text = " ".join(s.text.strip() for s in segments).strip()
            finally:
                self._encoded.pending = None  # never let a cached window outlive this request
            transcribe_ms = int((time.perf_counter() - t1) * 1000)

        if not text:
            raise STTError("no_speech", "No speech was recognised.")
        return Transcription(
            text=text,
            language=decision.language,
            language_confidence=round(decision.confidence, 4),
            language_source=decision.source,
            language_candidates={k: round(v, 4) for k, v in decision.candidates.items()},
            duration_s=round(duration, 3),
            detect_ms=detect_ms,
            transcribe_ms=transcribe_ms,
        )


def echoes_hotwords(text: str, hotwords: str) -> bool:
    """True when the transcript is mostly the hint list read back (three or more hint names, little else)."""
    import re

    names = [h.strip().lower() for h in hotwords.split(",") if h.strip()]
    low = text.lower()
    found = sum(1 for n in names if n in low)
    if found < 3:
        return False
    rest = low
    for n in names:
        rest = rest.replace(n, " ")
    return len(re.findall(r"\w+", rest)) <= found


def read_wav_16k_mono(path: Path) -> np.ndarray:
    """Reads the 16 kHz mono 16-bit WAV produced by AudioProcessor as float32 in [-1, 1].
    (faster-whisper's own decode_audio uses PyAV, whose current release is incompatible; FFmpeg already
    did the decoding, so PyAV is not needed.)"""
    with wave.open(str(path), "rb") as w:
        if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise STTError("stt_failed", "Unexpected audio format.")
        frames = w.readframes(w.getnframes())
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
