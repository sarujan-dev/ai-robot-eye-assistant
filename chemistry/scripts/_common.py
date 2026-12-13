"""Shared command-line plumbing for the indexing scripts."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from chemistry.config import get_settings  # noqa: E402
from chemistry.rag.embedding_service import Embedder  # noqa: E402
from chemistry.rag.indexer import update  # noqa: E402
from chemistry.rag.vector_store import VectorStore  # noqa: E402


def run(rebuild: bool) -> int:
    s = get_settings()
    print(f"documents: {s.docs_path}")
    embedder = Embedder(s.model_path, s.embedding_model_file, s.embedding_threads)
    try:
        embedder.load()
    except Exception as exc:
        print(f"ERROR: {exc}")
        return 2
    try:
        report = update(s, embedder, rebuild=rebuild)
    except RuntimeError as exc:
        print(f"ERROR: {exc}")
        return 2
    store = VectorStore(s.index_path, s.metadata_path)
    stats = store.stats()
    print()
    print(f"Indexed now: {len(report.indexed)}   unchanged: {len(report.unchanged)}   removed: {len(report.removed)}   "
          f"skipped: {len(report.skipped)}   errors: {len(report.errors)}   ({report.seconds:.1f} s)")
    for e in report.errors:
        print(f"  ERROR {e['document']}: {e['error']}")
    print(f"Knowledge base: {stats['documents']} documents, {stats['passages']} passages")
    for d in store.list_documents():
        print(f"  [{d['level']}] {d['rel_path']}: {d['title']} ({d['chunks']} passages, {d['pages']} pages"
              + (f", {d['empty_pages']} without text" if d["empty_pages"] else "") + ")")
    store.close()
    return 1 if report.errors else 0
