"""How the collections' documents are read: scanned PDFs through OCR (cached), text PDFs with the chemistry
extractor, trilingual PDFs reduced to their English pages, and table pages labelled with their heading and column
years so a passage cut from the middle of a table still says what its numbers are."""

from __future__ import annotations

import json
import re

from chemistry.rag.document_loader import DocumentInfo
from chemistry.rag.text_extractor import MIN_PAGE_CHARS, Extraction, ExtractionError, Page, _clean, extract

from knowledge.ocr import ocr_pdf

_COMMON = {"the", "and", "for", "will", "government", "budget", "from", "this", "that", "with", "which", "are", "has",
           "have", "been", "its", "million", "billion", "rupees", "expenditure", "revenue", "development", "of", "to", "in"}


def is_english(text: str) -> bool:
    """True for a page written in English. The budget speech is printed in Sinhala, Tamil and English, and older
    Sinhala/Tamil fonts extract as Latin-letter gibberish ("nryTj; jpl;l"), so letters alone are not enough:
    real English words must make up a good share of the page."""
    words = re.findall(r"[A-Za-z]+", text)
    if len(words) < 15:
        return False
    common = sum(1 for w in words if w.lower() in _COMMON)
    non_latin = len(re.findall(r"[஀-௿඀-෿]", text))
    return common >= 5 and common / len(words) > 0.08 and non_latin < len(text) * 0.05


_YEARS = re.compile(r"\b20[2-3]\d\b")


def table_label(text: str) -> str | None:
    """'Summary of Expenditure by Category | Rs.Million | columns: 2025 2026 2027 2028 2029' for a table page."""
    lines = [re.sub(r"\s+", " ", l).strip() for l in text.split("\n") if l.strip()]
    if sum(1 for l in lines if len(re.findall(r"\d[\d,]{3,}", l)) >= 2) < 4:
        return None  # not a table page
    head = []
    for l in lines[:8]:
        if len(_YEARS.findall(l)) >= 3:
            head.append("columns: " + " ".join(_YEARS.findall(l)))
            break
        if not re.search(r"\d[\d,]{3,}", l) and 3 <= len(l) <= 90:
            head.append(l)
    unit = next((u for u in ("Rs.Million", "Rs. Million", "Rs. Mn", "Rs.Bn", "Rs. Billion") if u in text[:600]), None)
    if unit and unit not in " ".join(head):
        head.append(unit)
    return " | ".join(head)[:240] or None


def _english_only(doc: DocumentInfo) -> bool:
    """Set per document (`\"english_pages_only\": true` in its .meta.json): only multilingual documents need it."""
    try:
        return bool(json.loads(doc.path.with_name(doc.path.name + ".meta.json").read_text(encoding="utf-8")).get("english_pages_only"))
    except (OSError, ValueError):
        return False


_NOT_SECTION = re.compile(r"blank page|front pages|^\d+\s*-", re.I)


def _prose_in_block_order(doc: DocumentInfo, pages: list[Page]) -> list[Page]:
    """The chemistry extractor sorts text by position, which keeps table rows together but interleaves the lines
    of two-column prose. Pages that are not tables are re-read in PyMuPDF's block order (column by column)."""
    import pymupdf

    from chemistry.rag.text_extractor import strip_repeated_lines

    out = []
    with pymupdf.open(doc.path) as d:
        for p in pages:
            if table_label(p.text):
                out.append(p)
            else:
                out.append(Page(p.number, _clean(d[p.number - 1].get_text("text")), p.section))
    return [q for q in strip_repeated_lines(out) if len(q.text) >= MIN_PAGE_CHARS]


def _appropriation(doc: DocumentInfo) -> Extraction:
    """The Appropriation Bill editions: clauses as pages, schedules as one passage per ministry / row group
    (see knowledge.appropriation). The comparison report is saved next to the collection's index."""
    from knowledge.appropriation import build, report

    try:
        built = build(doc.path)
    except (ValueError, KeyError, RuntimeError) as exc:
        raise ExtractionError(f"Appropriation Bill not indexed: {exc}") from exc
    report(doc.path.parents[1] / "data" / "reports" / (doc.path.stem + ".json"), built["report"])
    return Extraction(pages=[Page(n, text, section) for n, text, section in built["pages"]])


def extractor_for(english_pages_only: bool = False):
    def run(doc: DocumentInfo) -> Extraction:
        from knowledge.appropriation import is_appropriation_bill

        if is_appropriation_bill(doc.path):
            return _appropriation(doc)
        if doc.path.suffix.lower() == ".pdf":
            import pymupdf

            with pymupdf.open(doc.path) as d:
                has_text = sum(len(p.get_text().strip()) for p in d) > 200 * max(1, d.page_count // 10)
            if not has_text:
                data = ocr_pdf(doc.path, doc.sha256)
                pages = [Page(p["page"], _clean(p["text"])) for p in data["pages"] if len(p["text"].strip()) >= MIN_PAGE_CHARS]
                if not pages:
                    raise ExtractionError("OCR found no text")
                empty = [p["page"] for p in data["pages"] if len(p["text"].strip()) < MIN_PAGE_CHARS]
                return Extraction(pages=pages, empty_pages=empty)
        ex = extract(doc.path)
        pages = ex.pages
        if doc.path.suffix.lower() == ".pdf":
            pages = _prose_in_block_order(doc, pages)
        if english_pages_only or _english_only(doc):
            kept = [p for p in pages if is_english(p.text)]
            ex.empty_pages = sorted(ex.empty_pages + [p.number for p in pages if p not in kept])
            pages = kept
            if not pages:
                raise ExtractionError("no English pages found")
        ex.pages = [Page(p.number, p.text, table_label(p.text) or (p.section if p.section and not _NOT_SECTION.search(p.section) else None)) for p in pages]
        return ex

    return run
