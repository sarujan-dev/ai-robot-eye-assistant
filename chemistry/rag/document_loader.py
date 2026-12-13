"""Finds documents in chemistry/documents/ and collects their metadata.

Metadata comes from, in order: an optional sidecar file `<document>.meta.json` next to the document, the PDF's own
properties, and the folder (school/, university/, shared/ = education level). Nothing is invented: unknown fields
stay empty.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path

from chemistry.rag.text_extractor import SUPPORTED

LEVELS = ("school", "university", "shared")
META_FIELDS = ("title", "author", "topic", "level", "source_url", "licence", "version", "published")


@dataclass
class DocumentInfo:
    path: Path
    rel_path: str
    sha256: str
    level: str
    meta: dict[str, str | None] = field(default_factory=dict)
    meta_error: str | None = None


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def read_sidecar(path: Path) -> tuple[dict[str, str | None], str | None]:
    side = path.with_name(path.name + ".meta.json")
    if not side.exists():
        return {}, None
    try:
        data = json.loads(side.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return {}, f"{side.name}: {exc}"
    if not isinstance(data, dict):
        return {}, f"{side.name}: must be a JSON object"
    return {k: (str(data[k]).strip() or None) if data.get(k) is not None else None for k in META_FIELDS if k in data}, None


def scan(docs_dir: Path) -> list[DocumentInfo]:
    """All supported documents under docs_dir (sorted), with checksum and sidecar metadata."""
    found: list[DocumentInfo] = []
    if not docs_dir.exists():
        return found
    for path in sorted(docs_dir.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in SUPPORTED or path.name.lower() == "readme.md":
            continue
        rel = path.relative_to(docs_dir).as_posix()
        top = rel.split("/", 1)[0]
        meta, err = read_sidecar(path)
        level = meta.get("level") or (top if top in LEVELS else "shared")
        found.append(DocumentInfo(path=path, rel_path=rel, sha256=sha256_of(path), level=level, meta=meta, meta_error=err))
    return found
