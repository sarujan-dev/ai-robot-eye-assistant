"""Checks Claude's chemistry answer before it is spoken.

- Citations: [n] markers must name a passage that was given; they are removed from the spoken text and turned
  into one honest "Source" sentence listing only the cited passages' titles and pages. Invalid markers are dropped.
- Calculation: when a verified result exists, the answer must state it; if it does not, the verified value is
  appended. A different number for the same quantity is reported as a warning.
- Formulas: tokens that look like chemical formulas must parse (real element symbols).
- Equations: an equation written with an arrow must be balanced; otherwise the balanced form is added.
Not a guarantee of scientific accuracy: it catches the mistakes that can be checked mechanically.
"""

from __future__ import annotations

import re

from chemistry.calculations.equation_balancer import BalanceError, balance, is_balanced
from chemistry.calculations.molar_mass import FormulaError, parse_formula
from chemistry.rag.vector_store import StoredPassage

_MARK = re.compile(r"\s*\[(\d{1,2})(?:\s*,\s*(\d{1,2}))*\]")
_FORMULA = re.compile(r"(?<![\w(])((?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d+){2,}|[A-Z][a-z]?\d+)(?![\w)])")
_EQUATION = re.compile(r"((?:\d*\s*(?:[A-Z][a-z]?\d*|\([A-Za-z0-9]+\)\d*)+(?:\s*\((?:s|l|g|aq)\))?\s*\+\s*)*\d*\s*(?:[A-Z][a-z]?\d*|\([A-Za-z0-9]+\)\d*)+(?:\s*\((?:s|l|g|aq)\))?)\s*(?:->|→|⟶)\s*((?:\d*\s*(?:[A-Z][a-z]?\d*|\([A-Za-z0-9]+\)\d*)+(?:\s*\((?:s|l|g|aq)\))?\s*\+\s*)*\d*\s*(?:[A-Z][a-z]?\d*|\([A-Za-z0-9]+\)\d*)+(?:\s*\((?:s|l|g|aq)\))?)")
_NOT_FORMULAS = {"OK", "TV", "CEO", "USA", "UK", "AI", "IT", "PM", "AM", "NO", "BBC", "DNA", "RNA", "ATP", "IUPAC", "STP", "SATP", "PH"}


def _numbers(text: str) -> list[float]:
    out = []
    for m in re.finditer(r"(?<![\w.])(\d+(?:[.,]\d+)?)(?:\s*(?:x|×)\s*10\^?\s*(-?\d+))?", text):
        try:
            v = float(m.group(1).replace(",", ""))
            if m.group(2):
                v *= 10 ** int(m.group(2))
            out.append(v)
        except ValueError:
            pass
    return out


def _source_sentence(cited: list[StoredPassage]) -> str:
    by_title: dict[str, list[int]] = {}
    for p in cited:
        by_title.setdefault(p.title, [])
        if p.page and p.page not in by_title[p.title]:
            by_title[p.title].append(p.page)
    parts = []
    for title, pages in by_title.items():
        pages.sort()
        if not pages:
            parts.append(title)
        elif len(pages) == 1:
            parts.append(f"{title}, page {pages[0]}")
        else:
            parts.append(f"{title}, pages {', '.join(map(str, pages[:-1]))} and {pages[-1]}")
    return ("Source: " if len(parts) == 1 else "Sources: ") + "; ".join(parts) + "."


def validate(answer: str, passages: list[StoredPassage], calculation: dict | None) -> dict:
    warnings: list[str] = []
    text = answer.strip()
    # Claude's own "Source(s): ..." lines are replaced by the verified one built from the markers.
    text = re.sub(r"(?i)\bsources?(?: used)?\s*:[^\n]*?(?:\.(?=\s|$)|$)", "", text).strip()

    cited_idx: list[int] = []
    for m in _MARK.finditer(text):
        for n in re.findall(r"\d+", m.group(0)):
            i = int(n)
            if 1 <= i <= len(passages):
                if i not in cited_idx:
                    cited_idx.append(i)
            else:
                warnings.append(f"citation [{i}] does not match any retrieved passage; removed")
    text = _MARK.sub("", text)
    text = re.sub(r"\s+([.,;:!?])", r"\1", text)

    # Calculation result must be stated.
    calc_ok = None
    if calculation and "error" not in calculation:
        res = calculation.get("result", {})
        val, rounded, unit = res.get("value"), res.get("rounded", res.get("value")), res.get("unit")
        if isinstance(val, (int, float)):
            nums = _numbers(text)
            targets = [v for v in (val, rounded) if isinstance(v, (int, float))]
            calc_ok = any(abs(n - t) <= max(abs(t) * 0.01, 0.005) for n in nums for t in targets)
            if not calc_ok:
                warnings.append("verified calculation result missing from the answer; appended")
                text = f"{text} The verified result is {rounded:g} {unit or ''}.".replace(" .", ".")
        elif isinstance(val, str) and calculation.get("tool") == "balance":
            calc_ok = val.replace(" ", "") in text.replace(" ", "").replace("->", "→")
            if not calc_ok:
                warnings.append("balanced equation missing from the answer; appended")
                text = f"{text} The balanced equation is {val}."

    # Formulas must be real.
    for tok in set(_FORMULA.findall(text)):
        if tok.upper() in _NOT_FORMULAS:
            continue
        try:
            parse_formula(tok)
        except FormulaError as exc:
            warnings.append(f"formula '{tok}' is not valid: {exc}")

    # Equations must balance.
    for m in _EQUATION.finditer(text):
        eq = f"{m.group(1)} -> {m.group(2)}"
        try:
            if not is_balanced(eq):
                fixed = balance(eq)["result"]["value"]
                warnings.append(f"equation '{eq}' is not balanced; balanced form added")
                text = f"{text} Balanced, the equation is {fixed}."
        except (BalanceError, FormulaError):
            continue

    cited = [passages[i - 1] for i in cited_idx]
    if cited:
        text = f"{text.rstrip()} {_source_sentence(cited)}"
    return {
        "answer": re.sub(r"\s{2,}", " ", text).strip(),
        "cited": [{"title": p.title, "page": p.page, "chunkId": p.chunk_id} for p in cited],
        "calculationStated": calc_ok,
        "warnings": warnings,
    }
