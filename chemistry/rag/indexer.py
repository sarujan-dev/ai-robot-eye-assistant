"""Indexing: new and changed documents are extracted, chunked, embedded and added; removed ones are dropped.

Only one indexing run at a time (lock file). The robot keeps answering during indexing and switches to the new
index when it is saved.
"""

from __future__ import annotations

import fcntl
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from chemistry.config import ChemSettings
from chemistry.rag.chunker import chunk_pages
from chemistry.rag.document_loader import DocumentInfo, scan
from chemistry.rag.embedding_service import Embedder
from chemistry.rag.text_extractor import Extraction, ExtractionError, extract
from chemistry.rag.vector_store import VectorStore


@dataclass
class IndexReport:
    indexed: list[dict] = field(default_factory=list)
    unchanged: list[str] = field(default_factory=list)
    removed: list[str] = field(default_factory=list)
    skipped: list[dict] = field(default_factory=list)
    errors: list[dict] = field(default_factory=list)
    seconds: float = 0.0


@contextmanager
def index_lock(settings: ChemSettings):
    lock_path = settings.index_path.parent / ".indexing.lock"
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with lock_path.open("w") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("another indexing run is in progress") from None
        yield


def _title_for(doc: DocumentInfo, extracted_title: str | None) -> str:
    return doc.meta.get("title") or extracted_title or Path(doc.rel_path).stem.replace("_", " ").replace("-", " ")


def update(settings: ChemSettings, embedder: Embedder, rebuild: bool = False, log: Callable[[str], None] = print,
           extractor: Callable[[DocumentInfo], Extraction] | None = None) -> IndexReport:
    """`extractor` lets another knowledge collection read its documents differently (OCR, page filters)."""
    t0 = time.perf_counter()
    report = IndexReport()
    with index_lock(settings):
        store = VectorStore(settings.index_path, settings.metadata_path)
        try:
            problem = store.check()
            if problem and not rebuild:
                log(f"index out of sync ({problem}): rebuilding")
                rebuild = True
            if rebuild:
                store.reset()
            docs = scan(settings.docs_path)
            known = store.documents()
            present = {d.rel_path for d in docs}
            for rel in sorted(set(known) - present):
                store.remove_document(rel)
                report.removed.append(rel)
                log(f"removed   {rel} (file no longer present)")
            for doc in docs:
                if doc.meta_error:
                    report.errors.append({"document": doc.rel_path, "error": f"metadata file ignored: {doc.meta_error}"})
                if doc.rel_path in known and known[doc.rel_path][1] == doc.sha256:
                    report.unchanged.append(doc.rel_path)
                    continue
                dup = store.has_sha(doc.sha256)
                if dup and dup != doc.rel_path:
                    report.skipped.append({"document": doc.rel_path, "reason": f"same file as {dup}"})
                    log(f"skipped   {doc.rel_path}: same file as {dup}")
                    continue
                if doc.rel_path in known:
                    store.remove_document(doc.rel_path, save=False)  # changed: replaced below
                try:
                    ex = extractor(doc) if extractor else extract(doc.path)
                except ExtractionError as exc:
                    report.errors.append({"document": doc.rel_path, "error": str(exc)})
                    log(f"ERROR     {doc.rel_path}: {exc}")
                    continue
                chunks = chunk_pages(ex.pages, settings.chunk_chars, settings.chunk_overlap)
                seen: set[str] = set()
                unique = []
                existing = store.known_digests([c.digest for c in chunks])
                for c in chunks:
                    if c.digest in existing or c.digest in seen:
                        continue
                    seen.add(c.digest)
                    unique.append(c)
                log(f"indexing  {doc.rel_path}: {len(ex.pages)} pages, {len(unique)} passages …")
                vectors = embedder.embed([c.text for c in unique], kind="passage")
                meta = doc.meta
                row = {
                    "rel_path": doc.rel_path,
                    "sha256": doc.sha256,
                    "title": _title_for(doc, ex.title),
                    "author": meta.get("author") or ex.author,
                    "topic": meta.get("topic"),
                    "level": doc.level,
                    "source_url": meta.get("source_url"),
                    "licence": meta.get("licence"),
                    "version": meta.get("version"),
                    "published": meta.get("published") or ex.published,
                    "pages": len(ex.pages) + len(ex.empty_pages),
                    "empty_pages": len(ex.empty_pages),
                }
                n = store.add_document(row, [(c.page, c.section, c.text, c.digest) for c in unique], vectors)
                entry = {"document": doc.rel_path, "title": row["title"], "passages": n, "pages": row["pages"], "pagesWithoutText": len(ex.empty_pages)}
                report.indexed.append(entry)
                note = f"; {len(ex.empty_pages)} pages without text skipped" if ex.empty_pages else ""
                log(f"indexed   {doc.rel_path}: {n} passages{note}")
            problem = store.check()
            if problem:
                report.errors.append({"document": "(index)", "error": problem})
        finally:
            store.close()
    report.seconds = time.perf_counter() - t0
    return report
