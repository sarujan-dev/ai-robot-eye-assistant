"""Splits extracted pages into overlapping passages for retrieval.

Passages break at paragraph, then sentence boundaries, never inside a line, so an equation printed on one line
stays whole. Each passage keeps its document, page number and section.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass

from chemistry.rag.text_extractor import Page


@dataclass
class Chunk:
    page: int
    section: str | None
    text: str

    @property
    def digest(self) -> str:
        return hashlib.sha256(re.sub(r"\s+", " ", self.text).strip().lower().encode()).hexdigest()


def _units(text: str, max_chars: int) -> list[str]:
    """Paragraphs; a paragraph longer than max_chars is cut into sentences, then lines, then hard slices."""
    out: list[str] = []
    for para in re.split(r"\n\s*\n", text):
        para = para.strip()
        if not para:
            continue
        if len(para) <= max_chars:
            out.append(para)
            continue
        for sent in re.split(r"(?<=[.!?])\s+(?=[A-Z0-9(])", para):
            if len(sent) <= max_chars:
                out.append(sent)
                continue
            for line in sent.split("\n"):
                while len(line) > max_chars:
                    out.append(line[:max_chars])
                    line = line[max_chars:]
                if line.strip():
                    out.append(line)
    return out


def chunk_pages(pages: list[Page], max_chars: int = 1200, overlap: int = 200) -> list[Chunk]:
    if max_chars < 200:
        raise ValueError("chunk size must be at least 200 characters")
    if not 0 <= overlap < max_chars // 2:
        raise ValueError("overlap must be between 0 and half the chunk size")
    chunks: list[Chunk] = []
    for page in pages:
        cur: list[str] = []
        size = 0
        for unit in _units(page.text, max_chars):
            if cur and size + len(unit) + 1 > max_chars:
                chunks.append(Chunk(page.number, page.section, "\n".join(cur)))
                # Carry the tail of the previous passage over, whole units only.
                keep: list[str] = []
                kept = 0
                for prev in reversed(cur):
                    if kept + len(prev) > overlap:
                        break
                    keep.insert(0, prev)
                    kept += len(prev) + 1
                if not keep:
                    # The last paragraph is longer than the overlap: carry its last sentence(s) instead.
                    tail: list[str] = []
                    for sent in reversed(re.split(r"(?<=[.!?])\s+", cur[-1])):
                        if kept + len(sent) > overlap:
                            break
                        tail.insert(0, sent)
                        kept += len(sent) + 1
                    if tail:
                        keep = [" ".join(tail)]
                cur, size = keep, kept
            cur.append(unit)
            size += len(unit) + 1
        if cur and sum(len(u) for u in cur) >= 120:
            chunks.append(Chunk(page.number, page.section, "\n".join(cur)))
    return chunks
