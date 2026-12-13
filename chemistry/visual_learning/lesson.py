"""Visual lesson plans: the instructions Claude gets for an approved template, and strict checking of its reply.

Claude replies with JSON only. It contains narration text and parameter choices, never code. Anything that does
not fit the schema is rejected and the robot falls back to a normal spoken answer.
"""

from __future__ import annotations

import json
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from chemistry.ai import answer_validator
from chemistry.visual_learning.templates import MOLECULES, Template

MAX_NARRATION_CHARS = 950  # whole lesson; TTS accepts 1200 with the source sentence
MAX_STEP_CHARS = 330


class LessonError(Exception):
    pass


class _Step(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(max_length=40)
    narration: str = Field(min_length=3, max_length=MAX_STEP_CHARS)


class _Lesson(BaseModel):
    model_config = ConfigDict(extra="forbid")
    visual: Literal[True]
    title: str = Field(min_length=3, max_length=70)
    objective: str = Field(min_length=3, max_length=200)
    params: dict[str, str] = Field(default_factory=dict)
    steps: list[_Step]
    summary: str | None = Field(default=None, max_length=300)


class _NoVisual(BaseModel):
    model_config = ConfigDict(extra="forbid")
    visual: Literal[False]
    answer: str = Field(min_length=3, max_length=1400)


def instructions(t: Template) -> str:
    """Added to the chemistry system prompt when the question matches template `t`."""
    steps = "\n".join(f'  - "{s.id}": {s.shows}' for s in t.steps)
    params = "\n".join(f'  - "{p.name}": one of {", ".join(p.choices)}: {p.describe}. Default {p.default}.' for p in t.params) or "  (none)"
    return f"""

Visual lesson mode
The robot will show an approved animation, "{t.title}", while your words are spoken. It has these steps, in this order:
{steps}
Parameters you may choose:
{params}
Reply with ONLY one JSON object (no code fences, no other text) in this exact shape:
{{"visual": true, "title": "<short title>", "objective": "<one sentence: what the student will understand>", "params": {{<name>: <value>}}, "steps": [{{"id": "<step id>", "narration": "<what to say while this step is shown>"}}, ...], "summary": "<optional one-sentence summary>"}}
Rules for the lesson:
- Give every step above exactly once, in the same order, with the same ids. Narrate what that step shows, in 1 to 2 short spoken sentences.
- All narration together: 80 to 140 words. The narration follows all the rules above for spoken answers (plain English, no markdown, [n] citations after sentences that rely on a passage).
- Do not describe anything the animation does not show, and never invent experiment results.
- Only choose parameter values from the lists above; leave out a parameter to use its default.
- If this animation does not fit what the student asked (a different reaction or substance, or another question entirely), reply instead with {{"visual": false, "answer": "<your normal spoken answer>"}}.
"""


def _json_object(raw: str) -> dict:
    text = raw.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise LessonError("reply is not JSON")
    try:
        value = json.loads(text[start : end + 1])
    except json.JSONDecodeError as exc:
        raise LessonError(f"reply is not valid JSON: {exc.msg}") from exc
    if not isinstance(value, dict):
        raise LessonError("reply is not a JSON object")
    return value


def _strip_marks(text: str) -> str:
    text = re.sub(r"(?i)\bsources?(?: used)?\s*:[^\n]*?(?:\.(?=\s|$)|$)", "", text)
    text = answer_validator._MARK.sub("", text)
    return re.sub(r"\s+([.,;:!?])", r"\1", re.sub(r"\s{2,}", " ", text)).strip()


def build(raw: str, t: Template, level: str | None, question: str, passages: list, calculation: dict | None) -> dict:
    """Checks Claude's reply. Returns {"lesson": {...}, "text", "segments", "warnings"} or, when Claude decided the
    animation does not fit, {"lesson": None, "text", ...} with a normally validated answer. Raises LessonError."""
    value = _json_object(raw)
    try:
        if value.get("visual") is False:
            nv = _NoVisual.model_validate(value)
            v = answer_validator.validate(nv.answer, passages, calculation)
            return {"lesson": None, "text": v["answer"], "segments": None, "cited": v["cited"], "warnings": v["warnings"]}
        plan = _Lesson.model_validate(value)
    except ValidationError as exc:
        raise LessonError(f"lesson does not match the schema: {exc.errors()[0]['msg']} at {exc.errors()[0]['loc']}") from exc

    ids = [s.id for s in plan.steps]
    want = [s.id for s in t.steps]
    if ids != want:
        raise LessonError(f"lesson steps {ids} do not match the template's {want}")
    params = t.default_params()
    warnings: list[str] = []
    allowed = {p.name: p.choices for p in t.params}
    for k, v in plan.params.items():
        if k not in allowed:
            raise LessonError(f"unknown parameter {k!r}")
        if v not in allowed[k]:
            raise LessonError(f"parameter {k}={v!r} is not one of {allowed[k]}")
        params[k] = v
    narration_total = sum(len(s.narration) for s in plan.steps)
    if narration_total > MAX_NARRATION_CHARS:
        raise LessonError(f"narration too long ({narration_total} characters)")

    # Citations, numbers, formulas and equations are checked on the whole narration, exactly like a spoken answer.
    joined = " ".join(s.narration.strip() for s in plan.steps)
    v = answer_validator.validate(joined, passages, calculation)
    warnings += v["warnings"]
    m = re.search(r"\s(Sources?: .*)$", v["answer"], re.S)
    source = m.group(1) if m and v["cited"] else ""
    segments = [_strip_marks(s.narration) for s in plan.steps]
    if any(not s for s in segments):
        raise LessonError("a step has no narration left after removing citations")
    if source:
        segments[-1] = f"{segments[-1]} {source}"
    # Any correction the validator appended (verified number, balanced equation) is spoken at the end as well.
    body = v["answer"][: m.start() if m else len(v["answer"])].strip()
    plain = _strip_marks(joined)
    tail = body[len(plain) :].strip() if body.startswith(plain) else ""
    if tail:
        segments[-1] = f"{segments[-1]} {tail}"

    lesson = {
        "template": t.id,
        "templateVersion": t.version,
        "concept": t.concept,
        "topic": t.topic,
        "level": level or "school",
        "question": question[:300],
        "title": plan.title,
        "objective": plan.objective,
        "animationType": "svg",
        "kind": t.kind,
        "params": params,
        "equations": t.equations_for(params),
        "safety": t.safety,
        "summary": plan.summary,
        "steps": [{"id": s.id, "caption": s.caption, "narration": seg} for s, seg in zip(t.steps, segments)],
        "sources": [dict(t) for t in dict.fromkeys((("title", c["title"]), ("page", c["page"])) for c in v["cited"])],
    }
    if t.id == "covalent_bonding":
        mol = params["molecule"]
        lesson["molecule"] = {"formula": mol, **MOLECULES[mol]}
    return {"lesson": lesson, "text": " ".join(segments), "segments": segments, "cited": v["cited"], "warnings": warnings}
