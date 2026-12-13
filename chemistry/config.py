"""Chemistry knowledge base settings (environment variables with the prefix CHEM_, or the project's .env)."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

#: chemistry/ directory. Relative paths below are resolved against it.
CHEM_DIR = Path(__file__).resolve().parent
ROOT_DIR = CHEM_DIR.parent


class ChemSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CHEM_", env_file=(ROOT_DIR / ".env",), extra="ignore")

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
    def model_path(self) -> Path:
        return self.resolve(self.embedding_model_dir)


@lru_cache
def get_settings() -> ChemSettings:
    return ChemSettings()
