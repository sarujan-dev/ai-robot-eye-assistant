"""The chemistry module as used by the robot: classify → retrieve → calculate → context for Claude → validate.

One instance is shared by all tablets. It holds no per-tablet state (sessions and conversation history stay in the
backend), so requests from different tablets cannot mix; the model and index are read-only at question time.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass

from chemistry.ai import answer_generator, answer_validator
from chemistry.calculations import tools
from chemistry.config import ChemSettings, get_settings
from chemistry.rag.retrieval_service import KnowledgeBase
from chemistry.router.chemistry_classifier import classify
from chemistry.visual_learning.service import VisualLearning
from knowledge.collections import COLLECTIONS
from knowledge.service import KnowledgeService

log = logging.getLogger("chemistry")


@dataclass
class PassageRef:
    """What the validator needs of a passage the backend sends back."""

    chunk_id: int
    title: str
    page: int


class ChemistryService:
    def __init__(self, settings: ChemSettings | None = None) -> None:
        self.s = settings or get_settings()
        self.kb = KnowledgeBase(self.s)
        self.visual = VisualLearning(self.s, self.kb.embedder)
        #: Eastern Province tourism and National Budget 2027 collections (same embedder, own indexes).
        self.knowledge = KnowledgeService(self.kb.embedder, self.s)
        self.load_error: str | None = None

    def load(self) -> None:
        try:
            self.kb.load()
            stats = self.kb.stats()
            log.info("chemistry knowledge base: %s documents, %s passages%s", stats["documents"], stats["passages"], f" ({stats['error']})" if stats["error"] else "")
            self.knowledge.load()
        except Exception as exc:  # the robot must keep working without the chemistry module
            self.load_error = str(exc)
            log.warning("chemistry module unavailable: %s", exc)

    def is_ready(self) -> bool:
        return self.kb.embedder.is_ready() and not self.load_error

    def health(self) -> dict:
        try:
            stats = self.kb.stats() if self.kb.embedder.is_ready() else {}
        except Exception as exc:
            stats = {"error": str(exc)}
        return {"ready": self.is_ready(), "enabled": self.s.enabled, "error": self.load_error, **stats, "visual": self.visual.health(), "collections": self.knowledge.health()}

    def prepare(self, question: str, language: str = "en", query: str | None = None, calculation: dict | None = None, route_hint: str | None = None, visual: bool = False) -> dict:
        t0 = time.perf_counter()
        # Tourism and budget questions go to their own collection (checked first: their words are not chemistry).
        if route_hint in COLLECTIONS:
            return self.knowledge.prepare(route_hint, question, language, query, self.knowledge.route_of(question))
        if route_hint is None:
            m = self.knowledge.route_of(question)
            if m:
                out = self.knowledge.prepare(m.route, question, language, query, m)
                out["timings"]["classifyMs"] = round((time.perf_counter() - t0) * 1000 - out["timings"]["retrieveMs"], 1)
                return out
        c = classify(question)
        route = route_hint or c.route
        # Wording that clearly names a practical chemistry process ("electricity passes through water") is chemistry
        # even without a textbook keyword; only exact keyword matches count here, never similarity.
        if route == "general" and visual and self.s.visual_enabled and self.visual.matcher.match(question, allow_meaning=False):
            route = "chemistry"
        t1 = time.perf_counter()
        if route == "general":
            return {"route": "general", "timings": {"classifyMs": round((t1 - t0) * 1000, 1)}}

        # The classifier already ran the question parser; its result (if any) is the verified calculation.
        calc = calculation if calculation is not None else c.calculation
        t2 = time.perf_counter()
        search_text = query or self._search_text(question, language, c.english_terms)
        r = self.kb.retrieve(search_text)
        t3 = time.perf_counter()
        calc_tools_allowed = route == "calculation" and calc is None
        lookup_allowed = query is None and (language != "en" or not r.sufficient) and not r.error
        context = answer_generator.context_block(c.level, c.topic, r.passages, r.sufficient, calc, route == "unsafe")
        system = answer_generator.system_prompt(calc_tools_allowed, lookup_allowed)
        # Practical questions with an approved animation: Claude writes a lesson plan (JSON) instead of plain text.
        plan = self.visual.plan(question, route, c.level, c.english_terms) if visual else None
        return {
            "route": route,
            "topic": c.topic,
            "level": c.level,
            "terms": c.terms,
            "sufficient": r.sufficient,
            "bestScore": r.best_score,
            "retrievalError": r.error,
            "passages": [{"chunkId": p.chunk_id, "title": p.title, "page": p.page, "section": p.section, "score": round(p.score, 4), "level": p.level} for p in r.passages],
            "calculation": calc,
            "calcToolsAllowed": calc_tools_allowed,
            "lookupAllowed": lookup_allowed,
            "system": system + plan["instructions"] if plan else system,
            "plainSystem": system if plan else None,
            "visual": {k: v for k, v in plan.items() if k != "instructions"} if plan else None,
            "context": context,
            "timings": {
                "classifyMs": round((t1 - t0) * 1000 - c.calc_ms, 1),
                "calcMs": round(c.calc_ms, 1) if c.calculation else None,
                "embedMs": round(r.embed_ms, 1),
                "searchMs": round(r.search_ms, 1),
                "retrieveMs": round((t3 - t2) * 1000, 1),
                "cached": r.cached,
            },
        }

    @staticmethod
    def _search_text(question: str, language: str, english_terms: list[str]) -> str:
        """Tamil/Sinhala questions are searched with their English chemistry words (the books are English):
        "அணு என்றால் என்ன?" → "atom". Generic words are dropped when a specific one exists."""
        if not english_terms:
            return question
        generic = {"chemistry", "chemical", "chemistry chemical"}
        specific = [t for t in english_terms if t not in generic] or english_terms
        if language == "en":
            return f"{question} ({', '.join(specific)})"
        return ", ".join(specific)

    def calculate(self, tool: str, args: dict | None) -> dict:
        t0 = time.perf_counter()
        out = tools.run(tool, args)
        out["ms"] = round((time.perf_counter() - t0) * 1000, 2)
        return out

    def lesson(self, raw: str, template: str, level: str | None, question: str, passages: list[dict], calculation: dict | None, video: dict | None) -> dict:
        refs = [PassageRef(int(p["chunkId"]), str(p["title"]), int(p.get("page") or 0)) for p in passages]
        t0 = time.perf_counter()
        out = self.visual.lesson(raw, template, level, question, refs, calculation, video)
        out["ms"] = round((time.perf_counter() - t0) * 1000, 2)
        return out

    def validate(self, answer: str, passages: list[dict], calculation: dict | None, route: str | None = None, final: bool = True,
                 language: str = "en") -> dict:
        refs = [PassageRef(int(p["chunkId"]), str(p["title"]), int(p.get("page") or 0)) for p in passages]
        if route in COLLECTIONS:
            return self.knowledge.validate(route, answer, refs, final, language)
        return answer_validator.validate(answer, refs, calculation)  # type: ignore[arg-type]
