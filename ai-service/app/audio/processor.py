"""Audio validation and preprocessing for speech recognition."""

import time
import uuid
import wave
from dataclasses import dataclass
from pathlib import Path

from app.audio.ffmpeg import FFmpegError, probe, to_wav_16k_mono

MIN_SECONDS = 0.3
MAX_INPUT_BYTES = 10 * 1024 * 1024


class AudioError(Exception):
    """Invalid audio. `code` is safe to return to the backend."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class PreparedAudio:
    wav_path: Path
    duration_s: float
    preprocess_ms: int

    def cleanup(self) -> None:
        self.wav_path.unlink(missing_ok=True)


class AudioProcessor:
    def __init__(self, work_dir: Path, max_seconds: int) -> None:
        self.work_dir = work_dir
        self.max_seconds = max_seconds
        self.work_dir.mkdir(parents=True, exist_ok=True, mode=0o700)

    def prepare(self, data: bytes) -> PreparedAudio:
        """Validates the upload and converts it to 16 kHz mono WAV. Temporary input is always removed."""
        start = time.perf_counter()
        if not data:
            raise AudioError("empty_audio", "The recording is empty.")
        if len(data) > MAX_INPUT_BYTES:
            raise AudioError("audio_too_large", "The recording is too large.")

        token = uuid.uuid4().hex
        src = self.work_dir / f"{token}.in"
        dst = self.work_dir / f"{token}.wav"
        src.write_bytes(data)
        src.chmod(0o600)
        try:
            try:
                info = probe(src)
            except FFmpegError as exc:
                raise AudioError("unreadable_audio", "The recording could not be read.") from exc

            declared = _float(info.get("format", {}).get("duration"))  # type: ignore[union-attr]
            if declared is not None and declared > self.max_seconds + 1:
                raise AudioError("audio_too_long", "The recording is too long.")

            try:
                to_wav_16k_mono(src, dst, self.max_seconds)
            except FFmpegError as exc:
                raise AudioError("unreadable_audio", "The recording could not be converted.") from exc

            duration = _wav_duration(dst)
            if duration < MIN_SECONDS:
                dst.unlink(missing_ok=True)
                raise AudioError("audio_too_short", "The recording is too short.")
            return PreparedAudio(dst, duration, int((time.perf_counter() - start) * 1000))
        except Exception:
            dst.unlink(missing_ok=True)
            raise
        finally:
            src.unlink(missing_ok=True)


def _wav_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / float(w.getframerate())


def _float(value: object) -> float | None:
    try:
        return float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
