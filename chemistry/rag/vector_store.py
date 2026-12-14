"""FAISS vectors + SQLite metadata, kept in step.

- Each chunk row id is its FAISS vector id (IndexIDMap2 over an inner-product index).
- Every save writes the index to a temporary file and renames it, then commits SQLite and records a shared
  version token in both places. On load the token and the vector count must match; otherwise the store reports
  itself out of sync and asks for a rebuild instead of returning wrong passages.
- Documents and passages are de-duplicated by SHA-256 (same file twice, or the same passage in two files).
"""

from __future__ import annotations

import os
import sqlite3
import uuid
from dataclasses import dataclass
from pathlib import Path

import faiss
import numpy as np

from chemistry.rag.embedding_service import DIM

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, rel_path TEXT UNIQUE NOT NULL, sha256 TEXT NOT NULL, title TEXT NOT NULL, author TEXT,
  topic TEXT, level TEXT NOT NULL, source_url TEXT, licence TEXT, version TEXT, published TEXT,
  pages INTEGER NOT NULL, empty_pages INTEGER NOT NULL DEFAULT 0, chunks INTEGER NOT NULL, indexed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page INTEGER NOT NULL, section TEXT, text TEXT NOT NULL, digest TEXT UNIQUE NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document_id);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


class StoreError(Exception):
    pass


@dataclass
class StoredPassage:
    chunk_id: int
    score: float
    text: str
    page: int
    section: str | None
    title: str
    author: str | None
    topic: str | None
    level: str
    source_url: str | None
    licence: str | None
    version: str | None
    rel_path: str


class VectorStore:
    def __init__(self, index_path: Path, metadata_path: Path) -> None:
        self.index_path = index_path
        self.metadata_path = metadata_path
        self.version_path = index_path.with_suffix(".version")
        index_path.parent.mkdir(parents=True, exist_ok=True)
        metadata_path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(metadata_path, check_same_thread=False)
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript(SCHEMA)
        self.index = self._load_index()

    # ── consistency ──────────────────────────────────────────────────────────
    def _load_index(self) -> faiss.Index:
        if self.index_path.exists():
            return faiss.read_index(str(self.index_path))
        return faiss.IndexIDMap2(faiss.IndexFlatIP(DIM))

    def stored_version(self) -> str | None:
        row = self.db.execute("SELECT value FROM meta WHERE key = 'version'").fetchone()
        return row[0] if row else None

    def check(self) -> str | None:
        """None when index and metadata agree; otherwise what is wrong."""
        n_chunks = self.db.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]
        if self.index.ntotal != n_chunks:
            return f"index has {self.index.ntotal} vectors but metadata has {n_chunks} passages"
        file_version = self.version_path.read_text().strip() if self.version_path.exists() else None
        if n_chunks and file_version != self.stored_version():
            return "index and metadata come from different indexing runs"
        return None

    def _save(self) -> None:
        version = uuid.uuid4().hex
        tmp = self.index_path.with_suffix(".tmp")
        faiss.write_index(self.index, str(tmp))
        os.replace(tmp, self.index_path)
        self.db.execute("INSERT INTO meta(key, value) VALUES('version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", (version,))
        self.db.commit()
        vtmp = self.version_path.with_suffix(".vtmp")
        vtmp.write_text(version)
        os.replace(vtmp, self.version_path)

    # ── writes (indexing scripts) ────────────────────────────────────────────
    def documents(self) -> dict[str, tuple[int, str]]:
        return {r[0]: (r[1], r[2]) for r in self.db.execute("SELECT rel_path, id, sha256 FROM documents")}

    def has_sha(self, sha: str) -> str | None:
        row = self.db.execute("SELECT rel_path FROM documents WHERE sha256 = ?", (sha,)).fetchone()
        return row[0] if row else None

    def known_digests(self, digests: list[str]) -> set[str]:
        found: set[str] = set()
        for i in range(0, len(digests), 500):
            part = digests[i : i + 500]
            q = f"SELECT digest FROM chunks WHERE digest IN ({','.join('?' * len(part))})"
            found.update(r[0] for r in self.db.execute(q, part))
        return found

    def remove_document(self, rel_path: str, save: bool = True) -> int:
        row = self.db.execute("SELECT id FROM documents WHERE rel_path = ?", (rel_path,)).fetchone()
        if not row:
            return 0
        ids = np.array([r[0] for r in self.db.execute("SELECT id FROM chunks WHERE document_id = ?", (row[0],))], dtype=np.int64)
        if len(ids):
            self.index.remove_ids(ids)
        self.db.execute("DELETE FROM chunks WHERE document_id = ?", (row[0],))
        self.db.execute("DELETE FROM documents WHERE id = ?", (row[0],))
        if save:
            self._save()
        return len(ids)

    def add_document(self, doc: dict, chunks: list[tuple[int, str | None, str, str]], vectors: np.ndarray) -> int:
        """doc: documents columns; chunks: (page, section, text, digest), already without duplicates."""
        if len(chunks) != len(vectors):
            raise StoreError("passages and vectors differ in number")
        cur = self.db.execute(
            "INSERT INTO documents(rel_path, sha256, title, author, topic, level, source_url, licence, version, published, pages, empty_pages, chunks, indexed_at)"
            " VALUES(:rel_path, :sha256, :title, :author, :topic, :level, :source_url, :licence, :version, :published, :pages, :empty_pages, :chunks, datetime('now'))",
            {**doc, "chunks": len(chunks)},
        )
        doc_id = cur.lastrowid
        ids = []
        for page, section, text, digest in chunks:
            ids.append(self.db.execute("INSERT INTO chunks(document_id, page, section, text, digest) VALUES(?, ?, ?, ?, ?)", (doc_id, page, section, text, digest)).lastrowid)
        if ids:
            self.index.add_with_ids(np.ascontiguousarray(vectors, dtype=np.float32), np.array(ids, dtype=np.int64))
        self._save()
        return len(ids)

    def reset(self) -> None:
        self.db.execute("DELETE FROM chunks")
        self.db.execute("DELETE FROM documents")
        self.index = faiss.IndexIDMap2(faiss.IndexFlatIP(DIM))
        self._save()

    # ── reads (question time) ────────────────────────────────────────────────
    def search(self, vector: np.ndarray, k: int) -> list[StoredPassage]:
        if self.index.ntotal == 0:
            return []
        scores, ids = self.index.search(np.ascontiguousarray(vector.reshape(1, -1), dtype=np.float32), min(k, self.index.ntotal))
        hits = [(int(i), float(s)) for i, s in zip(ids[0], scores[0]) if i != -1]
        if not hits:
            return []
        rows = {
            r[0]: r
            for r in self.db.execute(
                "SELECT c.id, c.text, c.page, c.section, d.title, d.author, d.topic, d.level, d.source_url, d.licence, d.version, d.rel_path"
                f" FROM chunks c JOIN documents d ON d.id = c.document_id WHERE c.id IN ({','.join('?' * len(hits))})",
                [i for i, _ in hits],
            )
        }
        out = []
        for i, s in hits:
            r = rows.get(i)
            if r:
                out.append(StoredPassage(i, s, r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11]))
        return out

    def get_many(self, ids: list[int]) -> dict[int, StoredPassage]:
        """Passages by chunk id (score 0), for checking an answer against the passages it was given."""
        if not ids:
            return {}
        rows = self.db.execute(
            "SELECT c.id, c.text, c.page, c.section, d.title, d.author, d.topic, d.level, d.source_url, d.licence, d.version, d.rel_path"
            f" FROM chunks c JOIN documents d ON d.id = c.document_id WHERE c.id IN ({','.join('?' * len(ids))})",
            list(ids),
        )
        return {r[0]: StoredPassage(r[0], 0.0, r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11]) for r in rows}

    def stats(self) -> dict:
        docs = self.db.execute("SELECT COUNT(*), COALESCE(SUM(chunks), 0) FROM documents").fetchone()
        return {"documents": docs[0], "passages": docs[1], "vectors": self.index.ntotal}

    def list_documents(self) -> list[dict]:
        cols = ["rel_path", "title", "author", "level", "topic", "licence", "pages", "empty_pages", "chunks", "indexed_at"]
        return [dict(zip(cols, r)) for r in self.db.execute(f"SELECT {', '.join(cols)} FROM documents ORDER BY rel_path")]

    def close(self) -> None:
        self.db.close()
