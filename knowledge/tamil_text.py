"""Repairs the Tamil text layer of government PDFs typeset in InDesign with ArialUnicodeMS (for example the Tamil
Appropriation Bill 2027).

poppler's `pdftotext` reads these PDFs with whole words and no duplicated glyphs (PyMuPDF repeats every word and
doubles consonants), but two faults remain:

- vowel signs are doubled ("திிண", "அமைைச்சு", "சுகாாதார"): Tamil never writes the same vowel sign twice, so a
  repeat is collapsed;
- some vowel signs have no Unicode mapping in the font and come out as U+FFFD. Which sign it stands for follows from
  its neighbours, checked against the printed pages:
  * before ொ / ோ / ௌ it is the left part of that two-part vowel, already present: dropped ("த�ொகை" → "தொகை");
  * after ண ன ல ள it is the ை ligature ("திண�க்களம்" → "திணைக்களம்", "ஏன�ய" → "ஏனைய");
  * after ர it is ா ("பார�ளுமன்ற" → "பாராளுமன்ற", "உள்ளூர�ட்சி" → "உள்ளூராட்சி");
  * otherwise it is the prefix sign ே or ெ. In these documents it is ே ("வேண்டும்", "வேறு", "அதிமேதகு",
    "ஆயுர்வேத", "மே"), except in the word stems listed in `_E_SHORT` ("வெளி", "வெகுசன", "வெடி", "மீண்டெழும்").
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

_BAD = "�"
_VOWEL_SIGNS = "ாிீுூெேைொோௌ்"
_E_SHORT = re.compile(rf"(வ{_BAD}(?=ளி|கு|டி))|(ட{_BAD}(?=ழு))")


def repair(text: str) -> str:
    t = re.sub(rf"([{_VOWEL_SIGNS}])\1+", r"\1", text)
    t = re.sub(rf"{_BAD}(?=[ொோௌ])", "", t)
    t = re.sub(rf"(?<=[ணனலள]){_BAD}", "ை", t)
    t = re.sub(rf"(?<=ர){_BAD}", "ா", t)
    t = _E_SHORT.sub(lambda m: m.group(0)[0] + "ெ", t)
    t = re.sub(rf"(?<=[க-ஹ]){_BAD}", "ே", t)
    t = t.replace(_BAD, "")  # stray marks (a few in running headers)
    return re.sub(rf"([{_VOWEL_SIGNS}])\1+", r"\1", t)


def pdftotext_pages(path: Path, layout: bool = True) -> list[str]:
    """One string per page (1-based page n is item n-1), read with poppler's pdftotext."""
    exe = shutil.which("pdftotext")
    if not exe:
        raise RuntimeError("pdftotext (poppler-utils) is not installed")
    args = [exe, "-enc", "UTF-8"] + (["-layout"] if layout else []) + [str(path), "-"]
    out = subprocess.run(args, capture_output=True, check=True, timeout=300).stdout.decode("utf-8", "replace")
    pages = out.split("\f")
    if pages and not pages[-1].strip():
        pages.pop()
    return pages
