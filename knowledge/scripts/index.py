"""Builds or updates the tourism and budget indexes (new and changed documents only; scanned PDFs are read by OCR
once and cached). Usage:  ai-service/.venv/bin/python knowledge/scripts/index.py [tourism|budget|all] [--rebuild]"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from chemistry.config import get_settings  # noqa: E402
from chemistry.rag.embedding_service import Embedder  # noqa: E402
from chemistry.rag.indexer import update  # noqa: E402
from chemistry.rag.vector_store import VectorStore  # noqa: E402
from knowledge.collections import COLLECTIONS  # noqa: E402
from knowledge.extract import extractor_for  # noqa: E402


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    which = args[0] if args else "all"
    routes = list(COLLECTIONS) if which == "all" else [which]
    if any(r not in COLLECTIONS for r in routes):
        print(__doc__)
        return 2
    base = get_settings()
    embedder = Embedder(base.model_path, base.embedding_model_file, base.embedding_threads)
    embedder.load()
    status = 0
    for r in routes:
        c = COLLECTIONS[r]
        s = c.settings(base)
        print(f"\n== {c.name}: {s.docs_path}")
        report = update(s, embedder, rebuild="--rebuild" in sys.argv, extractor=extractor_for())
        store = VectorStore(s.index_path, s.metadata_path)
        st = store.stats()
        print(f"indexed now: {len(report.indexed)}  unchanged: {len(report.unchanged)}  removed: {len(report.removed)}  "
              f"skipped: {len(report.skipped)}  errors: {len(report.errors)}  ({report.seconds:.1f} s)")
        for e in report.errors:
            print(f"  ERROR {e['document']}: {e['error']}")
            status = 1
        print(f"{c.name}: {st['documents']} documents, {st['passages']} passages, index {s.index_path}")
        for d in store.list_documents():
            rep = s.data_dir / "reports" / (Path(d["rel_path"]).stem + ".json")
            if rep.exists():  # read as tables, not page by page (knowledge/appropriation.py)
                import json

                r = json.loads(rep.read_text(encoding="utf-8"))
                print(f"  {d['rel_path']}: {d['title']} ({d['chunks']} passages from a {r['pdf_pages']}-page PDF; "
                      f"figures compared with the other edition: {sum(r.get('figures_compared', {}).values())}, "
                      f"differences: {len(r['differences'])}; report {rep})")
                continue
            print(f"  {d['rel_path']}: {d['title']} ({d['chunks']} passages from {d['pages'] - d['empty_pages']} of {d['pages']} pages)")
        store.close()
    return status


if __name__ == "__main__":
    raise SystemExit(main())
