"""Repairs OCR text whose spaces went missing ("Thebeachisidealforswimming" → "The beach is ideal for swimming").

Only run-together common English words are split: a word is split when it is not itself a known word and every
piece is a common word. Place names (Trincomalee, Koneswaram, Pasikudah) are not common words, so they stay whole.
"""

from __future__ import annotations

import re
from functools import lru_cache

import wordninja

_LM = wordninja.DEFAULT_LANGUAGE_MODEL
_RANK = {w: i for i, w in enumerate(sorted(_LM._wordcost, key=_LM._wordcost.get))}
_SINGLE = {"a", "i"}
_KNOWN_MAX = 60000  # a word this common is left as it is
_PIECE_MAX = 25000  # every short piece of a split must be at least this common
_LONG_PIECE_MAX = 90000  # pieces of 6+ letters ("windsurfing", "beachfront") may be rarer
_TWO = {"of", "in", "to", "is", "at", "on", "an", "by", "as", "it", "or", "be", "we", "up", "no", "so", "do", "go", "he", "me", "my", "us", "if"}


def _rank(w: str) -> int:
    return _RANK.get(w.lower(), 10**9)


@lru_cache(maxsize=50000)
def _split_word(word: str) -> str:
    if len(word) < 5 or _rank(word) < _KNOWN_MAX:
        return word
    pieces = wordninja.split(word)
    if len(pieces) < 2 or "".join(pieces) != word:
        return word
    capital = word[0].isupper()
    for p in pieces:
        low = p.lower()
        if capital and (len(p) == 1 or _rank(p) > 5000):  # names: split only into very common words
            return word
        if len(p) == 1 and low not in _SINGLE:
            return word
        if len(p) == 2 and low not in _TWO:
            return word
        if _rank(p) > (_LONG_PIECE_MAX if len(p) >= 6 else _PIECE_MAX):
            return word
    return " ".join(pieces)


def fix_spacing(text: str) -> str:
    t = re.sub(r"(?<=[a-z])(?=[A-Z][a-z])", " ", text)  # lower→Upper: "KoneswaramTemple"
    t = re.sub(r"(?<=[a-z])([,.;:!?])(?=[A-Za-z])", r"\1 ", t)  # "sands,is" → "sands, is"
    t = re.sub(r"(?<=[a-z])(&)(?=[A-Za-z])", r" \1 ", t)
    t = re.sub(r"(?<=\d)\.(?=[A-Z])", ". ", t)  # "2.Trincomalee"
    t = re.sub(r"[A-Za-z]+(?:'[a-z]+)?", lambda m: _split_word(m.group(0)) if "'" not in m.group(0) else _split_apos(m.group(0)), t)
    return re.sub(r"[ \t]{2,}", " ", t)


def _split_apos(tok: str) -> str:
    # "Lanka'smost" → "Lanka's most"
    m = re.fullmatch(r"([A-Za-z]+)'s([a-z]{2,})", tok)
    if m and _rank(m.group(2)) < _PIECE_MAX:
        return f"{m.group(1)}'s {_split_word(m.group(2))}"
    return tok
