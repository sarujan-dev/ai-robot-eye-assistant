"""The knowledge collections besides chemistry. Each has its own documents folder and its own FAISS index +
SQLite metadata, built with the chemistry module's RAG code (chunker, embedder, vector store), and all share one
embedding model in memory.

    knowledge/<collection>/documents/   PDFs + <file>.meta.json (title, institution, URL, date, status)
    knowledge/<collection>/data/        faiss_index/chunks.faiss, metadata/knowledge_base.sqlite3
    knowledge/<collection>/sources.json documents looked for, including ones not (yet) published
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from chemistry.config import ChemSettings

KNOWLEDGE_DIR = Path(__file__).resolve().parent


@dataclass(frozen=True)
class Collection:
    key: str  # folder name
    route: str  # route name used by the backend
    name: str  # spoken/logged name
    top_k: int
    min_score: float

    @property
    def dir(self) -> Path:
        return KNOWLEDGE_DIR / self.key

    def settings(self, base: ChemSettings | None = None) -> ChemSettings:
        base = base or ChemSettings()
        return base.model_copy(update={"documents_dir": self.dir / "documents", "data_dir": self.dir / "data", "top_k": self.top_k, "min_score": self.min_score})

    def sources(self) -> dict:
        try:
            return json.loads((self.dir / "sources.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}


TOURISM = Collection("tourism", "tourism", "Eastern Province Tourism", top_k=5, min_score=0.80)
BUDGET = Collection("budget2027", "budget", "Sri Lanka National Budget 2027", top_k=7, min_score=0.80)
COLLECTIONS = {c.route: c for c in (TOURISM, BUDGET)}
