"""Chemistry knowledge base settings (environment variables with the prefix CHEM_, or the project's .env)."""

from functools import lru_cache
from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

#: chemistry/ directory. Relative paths below are resolved against it.
CHEM_DIR = Path(__file__).resolve().parent
ROOT_DIR = CHEM_DIR.parent


class ChemSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CHEM_", env_file=(ROOT_DIR / ".env",), extra="ignore", populate_by_name=True)

    enabled: bool = True
    documents_dir: Path = Path("documents")
    data_dir: Path = Path("data")
    #: Local embedding model (ONNX, multilingual-e5-small). Downloaded once by ai-service/scripts/download_models.py.
    embedding_model_dir: Path = Path("../models/embeddings/multilingual-e5-small")
    embedding_model_file: str = "model_qint8_avx512_vnni.onnx"
    embedding_threads: int = 4
    #: Chunk size and overlap in characters (about 4 characters per token; the model reads at most 512 tokens).
    chunk_chars: int = 1200
    chunk_overlap: int = 200
    #: Passages given to Claude per question, and the lowest similarity that counts as relevant.
    top_k: int = 4
    min_score: float = 0.84
    #: Retrieval results reused for repeated questions.
    cache_size: int = 256

    # ── Visual learning (animations and videos for practical questions) ──
    #: The whole visual module. Off: chemistry questions are spoken exactly as before.
    visual_enabled: bool = Field(True, validation_alias=AliasChoices("CHEMISTRY_VISUAL_ENABLED", "CHEM_VISUAL_ENABLED"))
    #: Background Manim video rendering (optional; needs the separate Manim environment, see visual_learning/README.md).
    manim_enabled: bool = Field(True, validation_alias=AliasChoices("CHEMISTRY_MANIM_ENABLED", "CHEM_MANIM_ENABLED"))
    #: Reuse verified videos from the local library. Off: always the browser animation.
    video_cache_enabled: bool = Field(True, validation_alias=AliasChoices("CHEMISTRY_VIDEO_CACHE_ENABLED", "CHEM_VIDEO_CACHE_ENABLED"))
    #: Interactive 3D models: not implemented yet (reserved, must stay false).
    three_d_enabled: bool = Field(False, validation_alias=AliasChoices("CHEMISTRY_3D_ENABLED", "CHEM_3D_ENABLED"))
    videos_dir: Path = Path("videos")
    video_metadata_file: Path = Path("video_metadata/videos.json")
    #: Python of the separate Manim environment (kept out of the AI service's environment).
    manim_python: Path = Path(".venv-manim/bin/python")
    manim_timeout_s: int = 300
    manim_width: int = 854
    manim_height: int = 480
    manim_fps: int = 24
    #: Semantic concept match (multilingual-e5-small cosine) needed when no keyword names the concept.
    concept_min_score: float = 0.90

    def resolve(self, p: Path) -> Path:
        return p if p.is_absolute() else (CHEM_DIR / p).resolve()

    @property
    def docs_path(self) -> Path:
        return self.resolve(self.documents_dir)

    @property
    def index_path(self) -> Path:
        return self.resolve(self.data_dir) / "faiss_index" / "chunks.faiss"

    @property
    def metadata_path(self) -> Path:
        return self.resolve(self.data_dir) / "metadata" / "knowledge_base.sqlite3"

    @property
    def videos_path(self) -> Path:
        return self.resolve(self.videos_dir)

    @property
    def video_metadata_path(self) -> Path:
        return self.resolve(self.video_metadata_file)

    @property
    def manim_python_path(self) -> Path:
        # Not resolved: the venv's python is a symlink, and resolving it would leave the venv.
        p = self.manim_python
        return p if p.is_absolute() else CHEM_DIR / p

    @property
    def model_path(self) -> Path:
        return self.resolve(self.embedding_model_dir)


@lru_cache
def get_settings() -> ChemSettings:
    return ChemSettings()
