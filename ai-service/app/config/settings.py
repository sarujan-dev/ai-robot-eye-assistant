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
    language_confidence_threshold: float = 0.6
    fallback_language: Language = "en"

    # Text-to-speech: one Piper voice per language (file name in <models_dir>/piper, without .onnx).
    piper_voice_en: str = "en_US-joe-medium"  # CC0
    piper_voice_ta: str = "ta_IN-google-medium"  # CC BY-SA 4.0
    piper_voice_si: str = "si_LK-google-medium"  # CC BY-SA 4.0

    def resolve(self, p: Path) -> Path:
        return p if p.is_absolute() else (SERVICE_DIR / p).resolve()

    @property
    def piper_voices(self) -> dict[str, Path]:
        folder = self.resolve(self.models_dir) / "piper"
        names = {"en": self.piper_voice_en, "ta": self.piper_voice_ta, "si": self.piper_voice_si}
        # Names come from configuration; refuse anything that could leave the voices folder.
        return {lang: folder / f"{Path(n).name}.onnx" for lang, n in names.items()}

    @property
    def whisper_model_dir(self) -> Path:
        return self.resolve(self.models_dir) / f"whisper-{self.whisper_model}"


@lru_cache
def get_settings() -> Settings:
    return Settings()
