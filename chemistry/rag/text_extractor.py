"""Text extraction from PDF, TXT and Markdown files, page by page (PyMuPDF for PDFs)."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

SUPPORTED = {".pdf", ".txt", ".md", ".markdown"}
#: Pages with less text than this are treated as scanned images (no text layer).
MIN_PAGE_CHARS = 20


@dataclass
class Page:
    number: int  # 1-based page number (text files: 1)
    text: str
    section: str | None = None  # chapter / section heading this page belongs to, when known


@dataclass
class Extraction:
    pages: list[Page]
    title: str | None = None
    author: str | None = None
    published: str | None = None
    #: Pages without a text layer (probably scanned); they are skipped, not guessed.
    empty_pages: list[int] = field(default_factory=list)


class ExtractionError(Exception):
    pass


def _clean(text: str) -> str:
    text = text.replace("­", "")  # soft hyphens
    text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)  # words hyphenated at line ends
    text = re.sub(r"[ \t ]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


#: Sections that list topics or page numbers rather than explain anything.
SKIP_SECTIONS = re.compile(r"^(contents|table of contents|index|glossary of terms|about the authors?)$", re.I)


def strip_repeated_lines(pages: list[Page]) -> list[Page]:
    """Removes running headers and footers: lines at the top or bottom of a page (first/last 3 lines) that repeat,
    digits ignored, on many pages of the document. Body text is never touched."""
    if len(pages) < 10:
        return pages
    norm = lambda line: re.sub(r"\d+", "#", line.strip().lower())  # noqa: E731
    counts: dict[str, int] = {}
    def edges(text: str) -> list[str]:
        lines = [l for l in text.split("\n") if l.strip()]
        return lines[:3] + lines[-3:] if len(lines) > 6 else lines

    for p in pages:
        for line in {norm(l) for l in edges(p.text)}:
            counts[line] = counts.get(line, 0) + 1
    limit = max(5, len(pages) // 20)
    common = {k for k, n in counts.items() if n >= limit}
    out = []
    for p in pages:
        lines = p.text.split("\n")
        edge = set(edges(p.text))
        kept = "\n".join(l for l in lines if not (l in edge and (norm(l) in common or re.fullmatch(r"\s*\d{1,4}\s*", l))))
        out.append(Page(p.number, _clean(kept), p.section))
    return out


def extract(path: Path) -> Extraction:
    ext = path.suffix.lower()
    if ext not in SUPPORTED:
        raise ExtractionError(f"unsupported file type {ext}")
    if ext == ".pdf":
        return _extract_pdf(path)
    try:
        raw = path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise ExtractionError("text file is not UTF-8") from exc
    text = _clean(raw)
    if len(text) < MIN_PAGE_CHARS:
        raise ExtractionError("file contains no text")
    title = None
    if ext in (".md", ".markdown"):
        m = re.search(r"^#\s+(.+)$", raw, re.M)
        title = m.group(1).strip() if m else None
    else:
        first = text.split("\n", 1)[0].strip()
        title = first if 0 < len(first) <= 120 else None
    return Extraction(pages=[Page(1, text)], title=title)


def _extract_pdf(path: Path) -> Extraction:
    import pymupdf

    try:
        doc = pymupdf.open(path)
    except Exception as exc:  # PyMuPDF raises several types for damaged files
        raise ExtractionError(f"cannot open PDF: {exc}") from exc
    try:
        if doc.needs_pass:
            raise ExtractionError("PDF is password protected")
        meta = doc.metadata or {}
        # Table of contents → the chapter/section each page belongs to (deepest heading starting on or before it).
        starts: list[tuple[int, str]] = []
        for level, heading, page in doc.get_toc(simple=True):
            if page >= 1 and level <= 2:
                starts.append((page, re.sub(r"\s+", " ", heading).strip()))
        starts.sort(key=lambda s: s[0])
        pages: list[Page] = []
        empty: list[int] = []
        si = -1
        for i, page in enumerate(doc):
            n = i + 1
            while si + 1 < len(starts) and starts[si + 1][0] <= n:
                si += 1
            text = _clean(page.get_text("text", sort=True))
            if len(text) < MIN_PAGE_CHARS:
                empty.append(n)
                continue
            section = starts[si][1] if si >= 0 else None
            if section and SKIP_SECTIONS.match(section):
                continue
            pages.append(Page(n, text, section))
        pages = [p for p in strip_repeated_lines(pages) if len(p.text) >= MIN_PAGE_CHARS]
        if not pages:
            raise ExtractionError("no text layer (scanned PDF?): OCR it first, then add it again")
        return Extraction(
            pages=pages,
            title=(meta.get("title") or "").strip() or None,
            author=(meta.get("author") or "").strip() or None,
            published=(meta.get("creationDate") or "")[2:10] or None,
            empty_pages=empty,
        )
    finally:
        doc.close()
