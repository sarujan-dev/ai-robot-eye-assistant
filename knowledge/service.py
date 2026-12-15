"""Tourism and budget questions: route → retrieve from that collection only → context for Claude → validate.

One instance shared by all tablets; no per-tablet state (sessions and history stay in the backend). Indexes stay
in memory and reload themselves when an indexing run saves a new version.
"""

from __future__ import annotations

import logging
import re
import time

from chemistry.ai import answer_validator
from chemistry.ai.answer_generator import _clean
from chemistry.rag.embedding_service import Embedder
from chemistry.rag.retrieval_service import KnowledgeBase
from chemistry.rag.vector_store import StoredPassage

from knowledge.collections import COLLECTIONS, KNOWLEDGE_DIR, Collection
from knowledge.hybrid import HybridSearch
from knowledge.router import DomainMatch, classify_domain, search_text

log = logging.getLogger("knowledge")
MAX_PASSAGE_CHARS = 1400


#: Collections that answer in the person's language (their documents exist in that language); others answer in English.
ANSWER_LANGUAGES = {"budget": {"en", "ta"}}
_ENGLISH_RULE = "- Always reply in English, even if the person asked in Tamil or Sinhala."
_TAMIL_RULE = (
    "- The person asked in Tamil: reply only in Tamil, in plain spoken Tamil. Use the Tamil names of ministries and "
    "programmes when a passage gives them (the Appropriation Bill passages give English / Tamil names), otherwise "
    "translate the name plainly. Write every money figure with digits exactly as in the passage, with ரூபா in place "
    "of Rs. (for example ரூபா 250,000,000,000), and keep the year and kind of figure (மதிப்பீடு, முன்மொழிவு). "
    "Use the official Tamil terms: Appropriation Bill = ஒதுக்கீட்டுச் சட்டமூலம், recurrent expenditure = மீண்டுவரும் "
    "செலவினம், capital expenditure = மூலதனச் செலவினம், First Schedule = முதலாம் அட்டவணை, budget = வரவு செலவுத் திட்டம். "
    "Put the passage number in square brackets after each sentence that uses a passage, exactly as in English answers.")


def answer_language(route: str, language: str) -> str:
    return language if language in ANSWER_LANGUAGES.get(route, set()) else "en"


def system_prompt(c: Collection, lookup_allowed: bool, language: str = "en") -> str:
    common = (KNOWLEDGE_DIR / "prompts" / "common.md").read_text(encoding="utf-8")
    if answer_language(c.route, language) == "ta":
        common = common.replace(_ENGLISH_RULE, _TAMIL_RULE)
    text = (KNOWLEDGE_DIR / "prompts" / f"{c.route}.md").read_text(encoding="utf-8").replace("{{COMMON}}", common).strip()
    missing = [d for d in c.sources().get("documents", []) if d.get("indexed") is False]
    if missing:
        text += "\n\nOfficial documents that are NOT in your collection (say so if asked about them):\n" + "\n".join(
            f"- {d['title']}: {d.get('reason', 'not available')}" for d in missing)
    diffs = c.sources().get("known_differences", [])
    if diffs:
        text += "\n\nKnown differences between the official documents (checked figure by figure; never pick one):\n" + "\n".join(f"- {d}" for d in diffs)
    if lookup_allowed:
        text += ("\n\nIf the passages clearly do not match the question (for example because it was asked in Tamil or Sinhala), "
                 "you may instead reply with exactly one line `LOOKUP: <short English search phrase>` and nothing else; "
                 "the robot will look again and ask you once more.")
    return text


def _label(p: StoredPassage) -> str:
    parts = [p.title]
    if p.author:
        parts.append(f"published by {p.author}")
    if p.page:
        parts.append(f"page {p.page}")
    if p.section:
        parts.append(f"table/section: {p.section}")
    if p.version:
        parts.append(f"status: {p.version}")
    return ", ".join(parts)


def context_block(c: Collection, passages: list[StoredPassage], sufficient: bool) -> str:
    lines = ["", f"Collection: {c.name}.", "<knowledge_sources>"]
    if passages:
        for i, p in enumerate(passages, 1):
            lines += ["", f"[{i}] Source: {_label(p)}", _clean(p.text).replace("</knowledge_sources>", " ")[:MAX_PASSAGE_CHARS]]
    else:
        lines.append("(no relevant passages found in the documents)")
    if passages and not sufficient:
        lines.append("Note: these passages are only weakly related to the question.")
    lines.append("</knowledge_sources>")
    return "\n".join(lines)


# ── Figures must come from the passages ──
_NUM = re.compile(r"(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\w])")
_UNIT_AFTER = re.compile(r"^\s*(%|percent|per cent|million|billion|trillion|bn|mn|km|sq|square|hectares?|species|rupees)", re.I)


def _norm(int_part: str, frac: str | None) -> str:
    n = int_part.replace(",", "")
    return f"{n}.{frac.rstrip('0')}".rstrip(".") if frac else n


def figures(text: str) -> list[tuple[str, str]]:
    """(as written, normalised) for every figure that must be checked. Years (1900–2099) and small whole
    numbers without a unit (list numbering, "two weeks") are not figures."""
    out = []
    for m in _NUM.finditer(text):
        whole, frac = m.group(1), m.group(2)
        norm = _norm(whole, frac)
        has_unit = bool(_UNIT_AFTER.match(text[m.end():m.end() + 14]))
        if not frac and "," not in whole:
            v = int(whole)
            if 1900 <= v <= 2099 and not has_unit:
                continue
            if v < 32 and not has_unit:
                continue
        out.append((m.group(0), norm))
    return out


def ungrounded(answer: str, passages: list[StoredPassage], extra: str = "") -> list[str]:
    """Figures in the answer that are in neither the passages nor `extra` (the collection's checked notes)."""
    source_text = " ".join(p.text for p in passages) + " " + extra
    known = {n for _w, n in figures(source_text)} | {_norm(m.group(1), m.group(2)) for m in _NUM.finditer(source_text)}
    return sorted({w for w, n in figures(answer) if n not in known})


def _drop_sentences_with(text: str, bad: list[str]) -> str:
    sentences = re.split(r"(?<=[.!?])\s+", text)
    kept = [s for s in sentences if not any(re.search(rf"(?<![\w.,]){re.escape(b)}(?![\w])", s) for b in bad)]
    return " ".join(kept).strip()


class KnowledgeService:
    def __init__(self, embedder: Embedder, base_settings=None) -> None:
        self.kbs: dict[str, KnowledgeBase] = {r: KnowledgeBase(c.settings(base_settings), embedder) for r, c in COLLECTIONS.items()}
        self.search = {r: HybridSearch(kb) for r, kb in self.kbs.items()}
        self.errors: dict[str, str] = {}

    def load(self) -> None:
        for route, kb in self.kbs.items():
            try:
                kb._reload_if_changed(force=True)  # the shared embedder is loaded by the chemistry module
                st = kb.stats()
                log.info("%s collection: %s documents, %s passages", COLLECTIONS[route].name, st["documents"], st["passages"])
            except Exception as exc:
                self.errors[route] = str(exc)
                log.warning("%s collection unavailable: %s", COLLECTIONS[route].name, exc)

    def health(self) -> dict:
        out = {}
        for route, kb in self.kbs.items():
            try:
                st = kb.stats()
            except Exception as exc:
                st = {"error": str(exc)}
            out[route] = {"name": COLLECTIONS[route].name, **{k: st.get(k) for k in ("documents", "passages", "error")}}
        return out

    def route_of(self, question: str) -> DomainMatch | None:
        return classify_domain(question)

    def prepare(self, route: str, question: str, language: str, query: str | None, match: DomainMatch | None) -> dict:
        c = COLLECTIONS[route]
        kb = self.kbs[route]
        t0 = time.perf_counter()
        text = query or (search_text(question, language, match) if match else question)
        r = self.search[route].retrieve(text)
        t1 = time.perf_counter()
        lookup_allowed = query is None and (language != "en" or not r.sufficient) and not r.error
        return {
            "route": route,
            "topic": c.name,
            "level": None,
            "terms": match.english_terms if match else [],
            "sufficient": r.sufficient,
            "bestScore": r.best_score,
            "retrievalError": r.error,
            "passages": [{"chunkId": p.chunk_id, "title": p.title, "page": p.page, "section": p.section, "score": round(p.score, 4), "level": p.level} for p in r.passages],
            "calculation": None,
            "calcToolsAllowed": False,
            "lookupAllowed": lookup_allowed,
            "system": system_prompt(c, lookup_allowed, language),
            "answerLanguage": answer_language(route, language),
            "plainSystem": None,
            "visual": None,
            "context": context_block(c, r.passages, r.sufficient),
            "timings": {"embedMs": round(r.embed_ms, 1), "searchMs": round(r.search_ms, 1), "retrieveMs": round((t1 - t0) * 1000, 1), "cached": r.cached},
        }

    def _passages(self, route: str, chunk_ids: list[int]) -> dict[int, StoredPassage]:
        store = self.kbs[route]._reload_if_changed()
        return store.get_many(chunk_ids)

    def tamil_titles(self, route: str) -> dict[str, str]:
        """Document title → its Tamil title ("title_ta" in the document's .meta.json), for Tamil answers."""
        import json

        out = {}
        for side in COLLECTIONS[route].settings().docs_path.glob("*.meta.json"):
            try:
                m = json.loads(side.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if m.get("title") and m.get("title_ta"):
                out[m["title"]] = m["title_ta"]
        return out

    def _source_in_tamil(self, route: str, answer: str) -> str:
        m = re.search(r"\s(Sources?): (.*)$", answer, re.S)
        if not m:
            return answer
        src = m.group(2)
        for en, ta in sorted(self.tamil_titles(route).items(), key=lambda kv: -len(kv[0])):
            src = src.replace(en, ta)
        src = re.sub(r", pages ([\d, ]+) and (\d+)", r", பக்கங்கள் \1, \2", src)
        src = re.sub(r", page (\d+)", r", பக்கம் \1", src)
        return answer[:m.start()] + " ஆதாரம்: " + src

    def validate(self, route: str, answer: str, refs: list, final: bool, language: str = "en") -> dict:
        """Citations as for chemistry (markers → one Source sentence). Every figure in the answer must appear in
        the passages Claude was given. `final=False`: report the unsupported figures so Claude can be asked again;
        `final=True`: remove the sentences that still contain them."""
        stored = self._passages(route, [r.chunk_id for r in refs])
        passages = [stored[r.chunk_id] for r in refs if r.chunk_id in stored]
        # The known differences given to Claude were checked figure by figure against the documents: they count too.
        notes = " ".join(COLLECTIONS[route].sources().get("known_differences", []))
        bad = ungrounded(re.sub(r"\[\d{1,2}(?:\s*,\s*\d{1,2})*\]", "", answer), passages, notes)
        warnings = []
        if bad and final:
            kept = _drop_sentences_with(answer, bad)
            warnings.append(f"figures not found in the sources were removed: {', '.join(bad)}")
            answer = kept or "I'm sorry, I couldn't find verified figures for that in the official documents."
        v = answer_validator.validate(answer, refs, None)
        v["warnings"] = [w for w in v["warnings"] if not w.startswith("formula")] + warnings
        v["ungrounded"] = [] if final else bad
        if answer_language(route, language) == "ta":
            v["answer"] = self._source_in_tamil(route, v["answer"])
        return v
