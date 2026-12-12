"""FFmpeg/ffprobe wrappers. Arguments are always passed as lists (never through a shell)."""

import json
import shutil
import subprocess
from pathlib import Path

FFMPEG_TIMEOUT_S = 30


class FFmpegError(Exception):
    """Raised when ffmpeg/ffprobe cannot read or convert the input."""


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None


def probe(path: Path) -> dict[str, object]:
    """Returns format and stream info, or raises FFmpegError if this is not readable audio."""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True,
            timeout=FFMPEG_TIMEOUT_S,
            check=True,
        )
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise FFmpegError("unreadable_audio") from exc
    info = json.loads(out.stdout or b"{}")
    streams = info.get("streams") or []
    if not any(s.get("codec_type") == "audio" for s in streams):
        raise FFmpegError("no_audio_stream")
    return info


def to_wav_16k_mono(src: Path, dst: Path, max_seconds: float) -> None:
    """Decodes any supported input to 16 kHz mono 16-bit PCM WAV (Whisper's native format).
    Output is capped at `max_seconds` so a malformed duration header cannot cause unbounded work."""
    try:
        subprocess.run(
            [
                "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
                "-i", str(src),
                "-t", f"{max_seconds:.2f}",
                "-vn", "-ac", "1", "-ar", "16000", "-sample_fmt", "s16",
                "-f", "wav", str(dst),
            ],
            capture_output=True,
            timeout=FFMPEG_TIMEOUT_S,
            check=True,
        )
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise FFmpegError("conversion_failed") from exc
