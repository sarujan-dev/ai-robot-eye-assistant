"""Hybrid retrieval for the tourism and budget collections: the vector search (meaning) plus BM25 keyword search
(exact words such as "Total Expenditure", "Aswesuma", "Pasikudah"), merged by reciprocal rank fusion.

Budget questions often ask for a headline figure whose page is a table with little prose; the embedding model
ranks such pages low, the keywords find them. The keyword index is built in memory from the collection's SQLite
passages and rebuilt when the index version changes.
"""

from __future__ import annotations

import math
import re
import threading
import time
from collections import Counter

import numpy as np

from chemistry.rag.retrieval_service import KnowledgeBase, Retrieval

_STOP = set("""a an the of in on at to for and or is are was were be been what which who whom how much many does do did
can could would should will shall about tell me us please give list there their this that these those with from by as it
its into than then also any some all sri lanka lanka's national budget 2027 government""".split())


def tokens(text: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", text.lower()) if t not in _STOP and len(t) > 1]


class _BM25:
    def __init__(self, rows: list[tuple[int, str]], k1: float = 1.4, b: float = 0.75) -> None:
        self.ids = [r[0] for r in rows]
        self.tf = [Counter(tokens(r[1])) for r in rows]
        self.len = [sum(c.values()) for c in self.tf]
        self.avg = (sum(self.len) / len(self.len)) if self.len else 1
        df: Counter = Counter()
        for c in self.tf:
            df.update(c.keys())
        n = len(rows)
        self.idf = {t: math.log(1 + (n - d + 0.5) / (d + 0.5)) for t, d in df.items()}
        self.k1, self.b = k1, b

    def search(self, query: str, k: int) -> list[int]:
        q = set(tokens(query))
        if not q:
            return []
        scores = []
        for i, c in enumerate(self.tf):
            s = 0.0
            for t in q:
                f = c.get(t)
                if f:
                    s += self.idf[t] * f * (self.k1 + 1) / (f + self.k1 * (1 - self.b + self.b * self.len[i] / self.avg))
            if s > 0:
                scores.append((s, self.ids[i]))
        scores.sort(reverse=True)
        return [i for _s, i in scores[:k]]


class HybridSearch:
    def __init__(self, kb: KnowledgeBase) -> None:
        self.kb = kb
        self._bm25: _BM25 | None = None
        self._version: str | None = None
        self._lock = threading.Lock()

    def _keyword_index(self, store) -> _BM25:
        with self._lock:
            v = self.kb._version
            if self._bm25 is None or v != self._version:
                self._bm25 = _BM25(list(store.db.execute("SELECT id, text FROM chunks")))
                self._version = v
            return self._bm25

    def retrieve(self, query: str, k: int | None = None, pool: int = 40, rrf_k: int = 60) -> Retrieval:
        kb = self.kb
        k = k or kb.s.top_k
        store = kb._reload_if_changed()
        if kb.error:
            return Retrieval([], False, None, 0, 0, error=kb.error)
        if store.index.ntotal == 0:
            return Retrieval([], False, None, 0, 0)
        t0 = time.perf_counter()
        vec = kb.embedder.embed([query], kind="query")[0]
        t1 = time.perf_counter()
        dense = store.search(vec, pool)
        sparse = self._keyword_index(store).search(query, pool)
        fused: dict[int, float] = {}
        for rank, p in enumerate(dense):
            fused[p.chunk_id] = fused.get(p.chunk_id, 0) + 1 / (rrf_k + rank)
        for rank, cid in enumerate(sparse):
            fused[cid] = fused.get(cid, 0) + 1 / (rrf_k + rank)
        best = sorted(fused, key=fused.get, reverse=True)[:k]
        by_id = {p.chunk_id: p for p in dense}
        missing = [i for i in best if i not in by_id]
        if missing:
            for cid, p in store.get_many(missing).items():
                # Meaning score of a keyword-only hit, for the relevance threshold.
                p.score = float(np.dot(vec, store.index.reconstruct(cid)))
                by_id[cid] = p
        passages = [by_id[i] for i in best if i in by_id]
        t2 = time.perf_counter()
        best_score = max((p.score for p in passages), default=None)
        relevant = [p for p in passages if p.score >= kb.s.min_score]
        return Retrieval(relevant, bool(relevant), best_score, (t1 - t0) * 1000, (t2 - t1) * 1000)
