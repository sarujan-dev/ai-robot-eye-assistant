"""Question-time retrieval: question → embedding → FAISS → the most relevant passages with their sources.

The model and the index stay in memory. When the indexing scripts change the index, the next question reloads it
(the version file is checked, which costs one stat call).
"""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from dataclasses import asdict, dataclass

from chemistry.config import ChemSettings
from chemistry.rag.embedding_service import Embedder
from chemistry.rag.vector_store import StoredPassage, VectorStore


@dataclass
class Retrieval:
    passages: list[StoredPassage]
    #: True when at least one passage reaches the relevance threshold.
    sufficient: bool
    best_score: float | None
    embed_ms: float
    search_ms: float
    cached: bool = False
    error: str | None = None

    def to_json(self) -> dict:
        return {
            "passages": [asdict(p) for p in self.passages],
            "sufficient": self.sufficient,
            "bestScore": self.best_score,
            "cached": self.cached,
            "error": self.error,
            "timings": {"embedMs": round(self.embed_ms, 1), "searchMs": round(self.search_ms, 1)},
        }


class KnowledgeBase:
    def __init__(self, settings: ChemSettings, embedder: Embedder | None = None) -> None:
        self.s = settings
        self.embedder = embedder or Embedder(settings.model_path, settings.embedding_model_file, settings.embedding_threads)
        self._store: VectorStore | None = None
        self._version: str | None = None
        self._lock = threading.RLock()
        self._cache: OrderedDict[tuple, Retrieval] = OrderedDict()
        self.error: str | None = None

    def load(self) -> None:
        self.embedder.load()
        self._reload_if_changed(force=True)

    def _file_version(self) -> str | None:
        vp = self.s.index_path.with_suffix(".version")
        try:
            return vp.read_text().strip()
        except OSError:
            return None

    def _reload_if_changed(self, force: bool = False) -> VectorStore:
        with self._lock:
            v = self._file_version()
            if force or self._store is None or v != self._version:
                # The old store is not closed here: a question running in another thread may still be using it.
                self._store = VectorStore(self.s.index_path, self.s.metadata_path)
                self._version = v
                self._cache.clear()
                self.error = self._store.check()
            return self._store

    def stats(self) -> dict:
        store = self._reload_if_changed()
        return {**store.stats(), "modelReady": self.embedder.is_ready(), "error": self.error or self.embedder.load_error}

    def retrieve(self, question: str, k: int | None = None, min_score: float | None = None) -> Retrieval:
        k = k or self.s.top_k
        threshold = self.s.min_score if min_score is None else min_score
        store = self._reload_if_changed()
        if self.error:
            return Retrieval([], False, None, 0, 0, error=self.error)
        key = (" ".join(question.lower().split()), k, threshold)
        with self._lock:
            hit = self._cache.get(key)
            if hit:
                self._cache.move_to_end(key)
                return Retrieval(hit.passages, hit.sufficient, hit.best_score, 0, 0, cached=True)
        if store.index.ntotal == 0:
            return Retrieval([], False, None, 0, 0)
        t0 = time.perf_counter()
        vec = self.embedder.embed([question], kind="query")[0]
        t1 = time.perf_counter()
        found = store.search(vec, k)
        t2 = time.perf_counter()
        relevant = [p for p in found if p.score >= threshold]
        result = Retrieval(relevant, bool(relevant), found[0].score if found else None, (t1 - t0) * 1000, (t2 - t1) * 1000)
        with self._lock:
            self._cache[key] = result
            while len(self._cache) > self.s.cache_size:
                self._cache.popitem(last=False)
        return result
