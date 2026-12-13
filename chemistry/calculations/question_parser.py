"""Recognises the most common calculation questions in plain English, so the result is ready before Claude is
asked (one Claude call instead of two). Anything not recognised here is left to Claude, who can still request a
calculation tool; nothing is guessed.
"""

from __future__ import annotations

import re

from chemistry.calculations import tools
from chemistry.calculations.names import resolve
from chemistry.calculations.units import sig_figs

NUM = r"(\d+(?:\.\d+)?(?:\s*[x×]\s*10\^?-?\d+|e-?\d+)?)"
MASS_UNIT = r"(kg|kilograms?|mg|milligrams?|g|grams?|gm)\b"
SMALL = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
         "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
         "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}


def _words_to_numbers(text: str) -> str:
    """'thirty six grams' → '36 grams' (speech recognition sometimes writes numbers as words)."""
    def repl(m: re.Match) -> str:
        parts = m.group(0).lower().replace("-", " ").split()
        total, cur = 0, 0
        for p in parts:
            if p == "hundred":
                cur = (cur or 1) * 100
            elif p == "thousand":
                total += (cur or 1) * 1000
                cur = 0
            elif p != "and":
                cur += SMALL[p]
        return str(total + cur)
    words = "|".join(sorted(SMALL, key=len, reverse=True))
    return re.sub(rf"\b(?:{words})(?:[\s-]+(?:{words}|hundred|thousand|and(?=\s+(?:{words}))))*\b", repl, text, flags=re.I)


def _number(s: str) -> float:
    s = s.replace(" ", "").replace("×", "x")
    m = re.match(r"^([\d.]+)x10\^?(-?\d+)$", s)
    return float(m.group(1)) * 10 ** int(m.group(2)) if m else float(s)


def _substance(text: str) -> str | None:
    t = re.split(r"\b(?:in|at|with|when|if|dissolved|solution)\b|[?,]", text.strip(), maxsplit=1)[0].strip()
    r = resolve(t)
    return r[0] if r else None


def parse(question: str) -> dict | None:
    """{tool, args, sigFigs, note} for a recognised calculation question, else None."""
    q = _words_to_numbers(question)
    q = re.sub(r"\s+", " ", q).strip()

    m = re.search(rf"(?:how many|number of|calculate (?:the )?(?:number of )?|find (?:the )?(?:number of )?)?moles?\b.*?\b(?:in|of|and|are in|present in|contained in)\s+{NUM}\s*{MASS_UNIT}\s*(?:of\s+)?(.+)", q, re.I)
    if m:
        f = _substance(m.group(3))
        if f:
            return {"tool": "moles_from_mass", "args": {"formula": f, "mass": _number(m.group(1)), "unit": _unit(m.group(2))}, "sigFigs": sig_figs(m.group(1))}

    m = re.search(rf"(?:mass|how many grams|weight)\b.*?\b{NUM}\s*(?:moles?|mol)\b\s*(?:of\s+)?(.+)", q, re.I)
    if m:
        f = _substance(m.group(2))
        if f:
            return {"tool": "mass_from_moles", "args": {"formula": f, "moles": _number(m.group(1))}, "sigFigs": sig_figs(m.group(1))}

    m = re.search(r"(?:molar|molecular|formula|relative molecular) (?:mass|weight)\s+of\s+(.+)", q, re.I)
    if m:
        f = _substance(m.group(1))
        if f:
            return {"tool": "molar_mass", "args": {"formula": f}, "sigFigs": None}

    m = re.search(rf"\bpH\b.*?\b{NUM}\s*(?:M|mol/L|mol/dm3|molar|mol per litre|mol per liter)\b\s*(?:of\s+)?(?:solution of\s+)?(.+)?", q, re.I)
    if m:
        c = _number(m.group(1))
        f = _substance(m.group(2) or "") if m.group(2) else None
        if f in tools.ph_calculator.STRONG_ACIDS:
            return {"tool": "ph_strong_acid", "args": {"concentration": c, "formula": f}, "sigFigs": sig_figs(m.group(1))}
        if f in tools.ph_calculator.STRONG_BASES:
            return {"tool": "ph_strong_base", "args": {"concentration": c, "formula": f}, "sigFigs": sig_figs(m.group(1))}

    m = re.search(rf"\bpH\b.*?\[?\s*H\s*\+?\s*\]?\s*(?:ion )?(?:concentration )?(?:is|=|of)\s*{NUM}", q, re.I)
    if m:
        return {"tool": "ph_from_h", "args": {"h": _number(m.group(1))}, "sigFigs": sig_figs(m.group(1))}

    m = re.search(r"balance\s*(?:the\s+)?(?:equation\s*)?:?\s*(.+?(?:->|→|=).+)$", q, re.I)
    if m:
        return {"tool": "balance", "args": {"equation": m.group(1).strip().rstrip("?.")}, "sigFigs": None}
    return None


def _unit(u: str) -> str:
    u = u.lower()
    return "kg" if u.startswith("k") else "mg" if u.startswith("m") else "g"


def solve(question: str) -> dict | None:
    p = parse(question)
    if not p:
        return None
    out = tools.run(p["tool"], p["args"], p.get("sigFigs"))
    if "error" in out:
        return None  # not confidently understood: leave it to Claude and the CALC tool
    return out
