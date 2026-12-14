"""Service configuration, loaded from environment variables (prefix AI_)."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

Language = Literal["ta", "en", "si"]
SUPPORTED_LANGUAGES: tuple[Language, ...] = ("ta", "en", "si")

#: ai-service/ directory. Relative paths in settings are resolved against it, not the working directory.
SERVICE_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="AI_", env_file=(SERVICE_DIR.parent / ".env", SERVICE_DIR / ".env"), extra="ignore")

    # Bind to localhost only: only the Node backend may call this service.
    host: str = "127.0.0.1"
    port: int = 8001

    models_dir: Path = Path("../models")
    work_dir: Path = Path("../storage/tmp")
    max_audio_seconds: int = 60

    # Speech-to-text. CPU + int8: this laptop has no CUDA GPU.
    whisper_model: str = "small"
    whisper_device: Literal["cpu", "cuda", "auto"] = "cpu"
    whisper_compute_type: str = "int8"
    whisper_cpu_threads: int = 4
    #: Transcriptions that may run at the same time, each with `whisper_cpu_threads` threads.
    whisper_workers: int = 2
    #: 1 = greedy decoding (fastest on CPU); 5 = Whisper's default beam search (slower, sometimes more accurate).
    whisper_beam_size: int = 1
    #: Words Whisper should expect (place names, topics), per language. Given to Whisper as "hotwords": it makes
    #: these spellings more likely without forcing them. Empty = off (suggested lists: app/stt/hotwords.py).
    whisper_hotwords_en: str = ""
    whisper_hotwords_ta: str = ""
    whisper_hotwords_si: str = ""
    #: Testing only: when set, every recording and its transcript is copied here (for measuring accuracy on the
    #: user's own voice, with consent). Leave empty in normal use.
    keep_recordings_dir: Path | None = None
    language_confidence_threshold: float = 0.6
    fallback_language: Language = "en"

    # Text-to-speech: one Piper voice per language (file name in <models_dir>/piper, without .onnx).
    piper_voice_en: str = "en_US-joe-medium"  # CC0
    piper_voice_ta: str = "ta_IN-google-medium"  # CC BY-SA 4.0
    piper_voice_si: str = "si_LK-google-medium"  # CC BY-SA 4.0

    # Robot voices: "model" or "model#speaker" per language and gender (Boy Robot = male, Girl Robot = female).
    # Empty = no such voice installed: the language's default voice above is used instead (and /health says so).
    # Speakers were chosen by measured pitch: Tamil "tag_*" speakers are male (111-176 Hz), "taf_*" female.
    piper_voice_en_male: str = "en_US-joe-medium"
    piper_voice_en_female: str = "en_US-ljspeech-medium"  # public domain (LJ Speech)
    piper_voice_ta_male: str = "ta_IN-google-medium#37"  # tag_00929, ~121 Hz
    piper_voice_ta_female: str = "ta_IN-google-medium#0"  # taf_04125 (the original default voice)
    piper_voice_si_male: str = ""  # the Sinhala model has female speakers only
    piper_voice_si_female: str = "si_LK-google-medium#0"

    def resolve(self, p: Path) -> Path:
        return p if p.is_absolute() else (SERVICE_DIR / p).resolve()

    @property
    def piper_voices(self) -> dict[str, Path]:
        folder = self.resolve(self.models_dir) / "piper"
        names = {"en": self.piper_voice_en, "ta": self.piper_voice_ta, "si": self.piper_voice_si}
        # Names come from configuration; refuse anything that could leave the voices folder.
        return {lang: folder / f"{Path(n).name}.onnx" for lang, n in names.items()}

    @property
    def piper_gender_voices(self) -> dict[tuple[str, str], tuple[Path, int | None]]:
        """(language, "male"/"female") -> (model file, speaker id). Only voices that are configured."""
        folder = self.resolve(self.models_dir) / "piper"
        out: dict[tuple[str, str], tuple[Path, int | None]] = {}
        for lang in ("en", "ta", "si"):
            for gender in ("male", "female"):
                spec = str(getattr(self, f"piper_voice_{lang}_{gender}")).strip()
                if not spec:
                    continue
                name, _, speaker = spec.partition("#")
                out[(lang, gender)] = (folder / f"{Path(name).name}.onnx", int(speaker) if speaker.isdigit() else None)
        return out

    @property
    def whisper_model_dir(self) -> Path:
        return self.resolve(self.models_dir) / f"whisper-{self.whisper_model}"


@lru_cache
def get_settings() -> Settings:
    return Settings()
