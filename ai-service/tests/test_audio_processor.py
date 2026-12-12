import subprocess
import wave
from pathlib import Path

import pytest

from app.audio.processor import AudioError, AudioProcessor


def make_audio(tmp: Path, seconds: float, codec_args: list[str], ext: str, source: str = "sine=frequency=440") -> bytes:
    out = tmp / f"in{ext}"
    subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"{source}:duration={seconds}", *codec_args, str(out)],
        check=True,
    )
    return out.read_bytes()


@pytest.fixture()
def proc(tmp_path: Path) -> AudioProcessor:
    return AudioProcessor(tmp_path / "work", max_seconds=10)


def test_webm_opus_becomes_16k_mono_wav(tmp_path: Path, proc: AudioProcessor) -> None:
    data = make_audio(tmp_path, 2, ["-ac", "2", "-ar", "48000", "-c:a", "libopus"], ".webm")
    p = proc.prepare(data)
    with wave.open(str(p.wav_path)) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2)
    assert 1.9 < p.duration_s < 2.1
    p.cleanup()
    assert list((tmp_path / "work").iterdir()) == []  # no temporary files left


def test_mp4_aac_is_accepted(tmp_path: Path, proc: AudioProcessor) -> None:
    p = proc.prepare(make_audio(tmp_path, 1, ["-c:a", "aac"], ".m4a"))
    assert p.duration_s > 0.9
    p.cleanup()


def test_garbage_is_rejected_and_cleaned_up(tmp_path: Path, proc: AudioProcessor) -> None:
    with pytest.raises(AudioError) as exc:
        proc.prepare(b"\x1a\x45\xdf\xa3" + b"not really audio" * 100)
    assert exc.value.code == "unreadable_audio"
    assert list((tmp_path / "work").iterdir()) == []


def test_too_short(tmp_path: Path, proc: AudioProcessor) -> None:
    with pytest.raises(AudioError) as exc:
        proc.prepare(make_audio(tmp_path, 0.1, ["-c:a", "pcm_s16le"], ".wav"))
    assert exc.value.code == "audio_too_short"


def test_too_long(tmp_path: Path, proc: AudioProcessor) -> None:
    with pytest.raises(AudioError) as exc:
        proc.prepare(make_audio(tmp_path, 15, ["-c:a", "libopus"], ".webm"))
    assert exc.value.code == "audio_too_long"


def test_empty(proc: AudioProcessor) -> None:
    with pytest.raises(AudioError) as exc:
        proc.prepare(b"")
    assert exc.value.code == "empty_audio"
