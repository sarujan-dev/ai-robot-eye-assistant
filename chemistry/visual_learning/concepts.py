"""Which approved visual concept (if any) a chemistry question is about.

1. Keywords: clear wording such as "electrolysis of water", "titration", "covalent bond".
2. Meaning: otherwise the question is compared (multilingual-e5-small, already loaded for the knowledge base) with
   example phrasings of each concept, e.g. "What happens when electricity passes through water?". A concept is
   chosen only above a calibrated similarity and clearly ahead of the next one.
Questions that name a different variant of the concept (electrolysis of brine, ionic bonding, ...) get no visual,
so a lesson is never shown for something it does not depict.
"""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass

import numpy as np

from chemistry.visual_learning.templates import BY_CONCEPT

_KEYWORDS: dict[str, list[re.Pattern]] = {
    "electrolysis_of_water": [
        re.compile(r"electroly\w*\b.{0,40}\b(water|h2o)\b|\b(water|h2o)\b.{0,40}\belectroly\w*", re.I),
        re.compile(r"\b(split\w*|decompos\w*|break\w*)\b.{0,20}\bwater\b.{0,40}\b(electric\w*|current|battery)", re.I),
        re.compile(r"\b(electric\w*|current)\b.{0,40}\b(through|into|in)\b.{0,10}\bwater\b", re.I),
        re.compile(r"^\W*(what|how|explain|describe)\b.{0,25}\belectrolysis\W*$", re.I),  # "What is electrolysis?"
    ],
    "acid_base_titration": [
        re.compile(r"\btitrat\w*", re.I),
        # a practical acid–base procedure, even when speech recognition garbles the last word ("acid-base tag creation")
        re.compile(r"\bhow (do|would|can|to)\b.{0,15}\b(do|carry out|perform|run)\b.{0,10}\bacid[- ]?(and )?(base|alkali)\b", re.I),
        re.compile(r"\bneutrali[sz]\w*\b.{0,40}\b(acid|alkali|base)s?\b|\b(acid|alkali|base)s?\b.{0,40}\bneutrali[sz]\w*", re.I),
        re.compile(r"\bacids?\b.{0,30}\b(react\w*|mix\w*|add\w*)\b.{0,30}\b(alkali\w*|bases?|hydroxide)\b", re.I),
    ],
    "covalent_bonding": [
        re.compile(r"\bcovalent\w*", re.I),
        re.compile(r"\bshar\w*\b.{0,20}\belectrons?\b|\belectrons?\b.{0,20}\bshar\w*", re.I),
        re.compile(r"\b(bond\w*|held|holds?|joined|join)\b.{0,40}\b(molecules?|H2O|CH4|NH3|CO2|Cl2|O2|H2|HCl|methane|ammonia)\b", re.I),
        re.compile(r"\b(molecules?|H2O|CH4|NH3|CO2|Cl2|O2|H2|HCl|methane|ammonia)\b.{0,25}\b(bonded|held together|joined)\b", re.I),
    ],
}

#: Wording that names a different variant than the template draws: no visual for these.
_EXCLUDE: dict[str, re.Pattern] = {
    "electrolysis_of_water": re.compile(r"\b(brine|sodium chloride|nacl|molten|copper|cuso4|aluminium|aluminum|bauxite|electroplat\w*|refin\w*|lead bromide|purif\w*|fuel cells?)\b|\bbatter(y|ies)\b.{0,15}\bwork", re.I),
    "acid_base_titration": re.compile(r"\b(redox|permanganate|iodine|thiosulfate|back titration|conductometric|potentiometric)\b", re.I),
    "covalent_bonding": re.compile(r"\b(ionic|metallic|hydrogen bond\w*|coordinate|dative|hybridi[sz]\w*|orbital\w*|vsepr|resonance)\b", re.I),
}

#: Example phrasings for the meaning-based match (English; Tamil/Sinhala questions arrive with English terms).
_EXAMPLES: dict[str, list[str]] = {
    "electrolysis_of_water": [
        "How does electrolysis of water work?",
        "What happens when electricity passes through water?",
        "How can water be split into hydrogen and oxygen gas using a battery?",
        "Which gases form at the electrodes when water is electrolysed?",
    ],
    "acid_base_titration": [
        "How do you do an acid base titration?",
        "How is an acid neutralised by an alkali using an indicator and a burette?",
        "How do you find the concentration of an acid with sodium hydroxide?",
        "What happens when hydrochloric acid reacts with sodium hydroxide?",
    ],
    "covalent_bonding": [
        "How do atoms share electrons to form a molecule?",
        "How is a covalent bond formed?",
        "How are the atoms in a water molecule bonded together?",
        "What kind of bond holds a methane molecule together?",
    ],
}


@dataclass
class ConceptMatch:
    concept: str
    via: str  # "keyword" | "meaning"
    score: float | None = None
    ms: float = 0.0


class ConceptMatcher:
    def __init__(self, embedder=None, min_score: float = 0.90, margin: float = 0.02) -> None:
        self.embedder = embedder
        self.min_score = min_score
        self.margin = margin
        self._examples: tuple[list[str], np.ndarray] | None = None
        self._lock = threading.Lock()

    def _example_vectors(self) -> tuple[list[str], np.ndarray] | None:
        if self.embedder is None or not self.embedder.is_ready():
            return None
        with self._lock:
            if self._examples is None:
                labels = [c for c, xs in _EXAMPLES.items() for _ in xs]
                vecs = self.embedder.embed([x for xs in _EXAMPLES.values() for x in xs], kind="query")
                self._examples = (labels, vecs)
        return self._examples

    def match(self, question: str, english_terms: list[str] | None = None, allow_meaning: bool = True) -> ConceptMatch | None:
        t0 = time.perf_counter()
        text = question if not english_terms else f"{question} ({', '.join(english_terms)})"
        done = lambda m: (setattr(m, "ms", round((time.perf_counter() - t0) * 1000, 2)) or m) if m else None  # noqa: E731

        for concept, patterns in _KEYWORDS.items():
            if any(p.search(text) for p in patterns) and not _EXCLUDE[concept].search(text):
                return done(ConceptMatch(concept, "keyword"))

        ex = self._example_vectors() if allow_meaning else None
        if ex is None:
            return None
        labels, vecs = ex
        q = self.embedder.embed([text], kind="query")[0]
        sims = vecs @ q
        best: dict[str, float] = {}
        for label, s in zip(labels, sims):
            best[label] = max(best.get(label, -1.0), float(s))
        ranked = sorted(best.items(), key=lambda kv: kv[1], reverse=True)
        (top, score), second = ranked[0], (ranked[1][1] if len(ranked) > 1 else -1.0)
        if score >= self.min_score and score - second >= self.margin and not _EXCLUDE[top].search(text) and top in BY_CONCEPT:
            return done(ConceptMatch(top, "meaning", round(score, 4)))
        return None

    def scores(self, question: str) -> dict[str, float]:
        """Best similarity per concept (for calibration and diagnostics)."""
        ex = self._example_vectors()
        if ex is None:
            return {}
        labels, vecs = ex
        sims = vecs @ self.embedder.embed([question], kind="query")[0]
        out: dict[str, float] = {}
        for label, s in zip(labels, sims):
            out[label] = round(max(out.get(label, -1.0), float(s)), 4)
        return out
