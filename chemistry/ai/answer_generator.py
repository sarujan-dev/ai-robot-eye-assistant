"""Builds the chemistry context Claude receives: the retrieved passages (numbered, with sources) and the verified
calculation. Claude itself is run by the existing backend integration (Claude Code CLI); this module only
prepares the material, so Python and the backend agree on passage numbers.
"""

from __future__ import annotations

import json
import re

from chemistry.config import CHEM_DIR
from chemistry.calculations import tools
from chemistry.rag.vector_store import StoredPassage

PROMPT_FILE = CHEM_DIR / "ai" / "chemistry_prompt.md"
MAX_PASSAGE_CHARS = 1400


def _clean(text: str) -> str:
    """Removes characters and tags that could fake the prompt's own markup."""
    text = re.sub(r"</?\s*(chemistry_sources|calculation|visitor|search_results)\s*>", " ", text, flags=re.I)
    return re.sub(r"[\u0000-\u0008\u000b-\u001f]", " ", text).strip()


def source_label(p: StoredPassage) -> str:
    who = f" by {p.author}" if p.author else ""
    where = f", page {p.page}" if p.page else ""
    section = f", section '{p.section}'" if p.section else ""
    return f"{p.title}{who}{where}{section}"


def system_prompt(calc_tools_allowed: bool, lookup_allowed: bool = False) -> str:
    text = PROMPT_FILE.read_text(encoding="utf-8")
    if calc_tools_allowed:
        tool_text = (
            "- If the question needs a number and no <calculation> is given, do not answer yet: reply with exactly one line "
            '`CALC: {"tool": "<name>", "args": {...}}` and nothing else, using one of these tools (formulas like H2O or names like water; '
            "masses in grams unless you give \"unit\"; concentrations in mol/L; volumes with \"volume_unit\"):\n"
            + tools.describe()
            + "\n- If no tool fits, explain the method and say that the robot cannot verify this calculation."
        )
    else:
        tool_text = "- If a needed calculation is not given and the tools could not do it, explain the method and say that the robot cannot verify the number."
    text = text.replace("{{CALC_TOOLS}}", tool_text).strip()
    if lookup_allowed:
        text += (
            "\n\nIf the passages clearly do not match the question (for example because it was asked in Tamil or Sinhala), "
            "you may instead reply with exactly one line `LOOKUP: <short English search phrase for the chemistry books>` and nothing else; "
            "the robot will look again and ask you once more."
        )
    return text


def context_block(question_level: str | None, topic: str | None, passages: list[StoredPassage], sufficient: bool, calculation: dict | None, unsafe: bool) -> str:
    lines = ["", f"Student level: {question_level or 'not known'}. Likely topic: {topic or 'not identified'}."]
    if unsafe:
        lines.append("This question asks for something potentially harmful. Follow the safety rules: conceptual explanation and safety advice only.")
    lines.append("<chemistry_sources>")
    if passages:
        for i, p in enumerate(passages, 1):
            lines += ["", f"[{i}] Source: {source_label(p)} (level: {p.level}" + (f"; licence: {p.licence}" if p.licence else "") + ")", _clean(p.text)[:MAX_PASSAGE_CHARS]]
    else:
        lines.append("(no relevant passages found in the knowledge base)")
    if passages and not sufficient:
        lines.append("Note: these passages are only weakly related to the question.")
    lines.append("</chemistry_sources>")
    if calculation:
        if "error" in calculation:
            lines += ["<calculation>", f"The calculation tool could not compute this: {_clean(calculation['error'])}. Do not give a number; explain the method or ask for the missing value.", "</calculation>"]
        else:
            shown = {k: calculation[k] for k in ("tool", "inputs", "result", "steps", "assumptions", "balanced", "coefficients") if k in calculation}
            lines += ["<calculation>", "Verified by the robot's calculation tools (use these numbers exactly):", json.dumps(shown, ensure_ascii=False, default=str), "</calculation>"]
    return "\n".join(lines)
