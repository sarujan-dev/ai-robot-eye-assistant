"""PDF/TXT/Markdown extraction, metadata and chunking."""

from pathlib import Path

import pymupdf
import pytest

from chemistry.rag.chunker import chunk_pages
from chemistry.rag.document_loader import scan
from chemistry.rag.text_extractor import ExtractionError, Page, extract, strip_repeated_lines


def make_pdf(path: Path, pages: list[str], toc: list | None = None) -> None:
    doc = pymupdf.open()
    for text in pages:
        page = doc.new_page()
        if text:
            page.insert_textbox(pymupdf.Rect(50, 50, 550, 800), text, fontsize=10)
    if toc:
        doc.set_toc(toc)
    doc.set_metadata({"title": "Sample PDF", "author": "Test Author"})
    doc.save(path)


def test_pdf_pages_numbers_sections_and_empty_pages(tmp_path):
    pdf = tmp_path / "sample.pdf"
    make_pdf(pdf, ["Chapter one text about atoms and electrons.", "", "Chapter two text about acids and bases and pH."], toc=[[1, "1 Atoms", 1], [1, "2 Acids", 3]])
    ex = extract(pdf)
    assert [p.number for p in ex.pages] == [1, 3]
    assert ex.empty_pages == [2]
    assert ex.pages[0].section == "1 Atoms" and ex.pages[1].section == "2 Acids"
    assert "atoms" in ex.pages[0].text and ex.title == "Sample PDF" and ex.author == "Test Author"


def test_scanned_pdf_reports_error(tmp_path):
    pdf = tmp_path / "scan.pdf"
    make_pdf(pdf, ["", ""])
    with pytest.raises(ExtractionError, match="no text layer"):
        extract(pdf)


def test_damaged_and_unsupported_files(tmp_path):
    bad = tmp_path / "bad.pdf"
    bad.write_bytes(b"not a pdf")
    with pytest.raises(ExtractionError):
        extract(bad)
    with pytest.raises(ExtractionError, match="unsupported"):
        extract(tmp_path / "x.docx")


def test_markdown_title_and_text(tmp_path):
    md = tmp_path / "a.md"
    md.write_text("# Moles\n\nA mole contains 6.022 x 10^23 particles.", encoding="utf-8")
    ex = extract(md)
    assert ex.title == "Moles" and ex.pages[0].number == 1


def test_running_headers_removed():
    body = ["Atoms share electrons.", "Acids donate protons.", "Bases accept protons.", "Ions carry charge.", "Salts are ionic."]
    pages = [Page(i, f"{i} Chapter header\nPage {i} body: {body[i % 5]} Topic {chr(65 + i)}.\nMore text.\nEven more {chr(70 + i)}.\nLine five.\nLine six.\nLine seven.\nAccess for free at example.org") for i in range(1, 30)]
    cleaned = strip_repeated_lines(pages)
    assert all("Access for free" not in p.text and "Chapter header" not in p.text for p in cleaned)
    assert all(f"Page {p.number} body" in p.text and "Line five." in p.text for p in cleaned)  # body lines stay


def test_loader_metadata_sidecar_level_and_checksum(tmp_path):
    (tmp_path / "school").mkdir()
    f = tmp_path / "school" / "notes.txt"
    f.write_text("Some chemistry notes long enough to count.", encoding="utf-8")
    (tmp_path / "school" / "notes.txt.meta.json").write_text('{"title": "Notes", "licence": "CC BY 4.0", "source_url": "https://example.org"}')
    (tmp_path / "README.md").write_text("instructions")
    docs = scan(tmp_path)
    assert len(docs) == 1
    d = docs[0]
    assert d.level == "school" and d.meta["title"] == "Notes" and d.meta["licence"] == "CC BY 4.0" and len(d.sha256) == 64


def test_chunks_keep_pages_overlap_and_whole_lines():
    eq = "2H2 + O2 → 2H2O is the balanced equation for burning hydrogen."
    text = "\n\n".join([f"Paragraph {i}. " + "Words about chemistry. " * 12 for i in range(8)] + [eq])
    chunks = chunk_pages([Page(5, text, "Section A"), Page(6, "Short page text about bonds and electrons in atoms. It is long enough to be kept as a passage of its own, with a second sentence.", "Section B")], 400, 80)
    assert all(len(c.text) <= 400 for c in chunks)
    assert {c.page for c in chunks} == {5, 6}
    assert any(eq in c.text for c in chunks)  # the equation line is never cut
    p5 = [c for c in chunks if c.page == 5]
    last_sentence = lambda t: t.rstrip().rsplit(". ", 1)[-1]  # noqa: E731
    assert all(last_sentence(p5[i].text) in p5[i + 1].text for i in range(len(p5) - 1))  # overlap between passages
    with pytest.raises(ValueError):
        chunk_pages([], 100, 10)
