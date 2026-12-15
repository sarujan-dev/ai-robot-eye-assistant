"""Appropriation Bill 2027 (English + Tamil editions) and Tamil budget answers."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from knowledge.appropriation import (  # noqa: E402
    Group, HeadRow, Programme, Schedule, build, check_totals, compare, group_passages, pack, parse_first_schedule,
)
from knowledge.collections import BUDGET  # noqa: E402
from knowledge.router import classify_domain, search_text  # noqa: E402
from knowledge.service import answer_language, system_prompt  # noqa: E402
from knowledge.tamil_text import repair  # noqa: E402

DOCS = ROOT / "knowledge" / "budget2027" / "documents"
EN = DOCS / "appropriation-bill-2027-en.pdf"
TA = DOCS / "appropriation-bill-2027-ta.pdf"
needs_pdfs = pytest.mark.skipif(not (EN.exists() and TA.exists()), reason="Appropriation Bill PDFs not present")


def test_tamil_repair_fixes_doubled_signs_and_unmapped_glyphs():
    assert repair("சுகாாதார மற்றும் வ�குசன ஊடக அமைைச்சு") == "சுகாதார மற்றும் வெகுசன ஊடக அமைச்சு"
    assert repair("திிண�க்களம்") == "திணைக்களம்"
    assert repair("ஆண�க்குழு") == "ஆணைக்குழு"
    assert repair("பாார�ளுமன்ற") == "பாராளுமன்ற"
    assert repair("த�ொகை ந�ோக்கம் ப�ௌத்த") == "தொகை நோக்கம் பௌத்த"
    assert repair("வ�ண்டும் வ�று அதிிம�தகு") == "வேண்டும் வேறு அதிமேதகு"
    assert repair("வ�ளிிநாாட்டு மீீண்ட�ழும்") == "வெளிநாட்டு மீண்டெழும்"
    assert repair("Rs. 470,499,998,000") == "Rs. 470,499,998,000"  # figures untouched


def _sched(groups, total):
    return Schedule(groups, total, 39, list(range(10, 40)))


def test_totals_check_and_bilingual_comparison():
    g = Group("Ministry of Health", "300", "30", 20, [HeadRow("111", "Minister of Health", 20, [
        Programme("01", "Operational Activities", "100", "10", 20), Programme("02", "Development Activities", "200", "20", 20)])])
    en = _sched([g], ("300", "30"))
    assert check_totals(en) == []
    bad = _sched([Group("Ministry of Health", "300", "31", 20, g.heads)], ("300", "31"))
    assert check_totals(bad) and "rows add up" in check_totals(bad)[0]
    gt = Group("சுகாதார அமைச்சு", "300", "30", 22, [HeadRow("111", "சுகாதார அமைச்சர்", 22, [
        Programme("01", "செயல்முறைச் செயற்பாடுகள்", "100", "10", 22), Programme("02", "அபிவிருத்திச் செயற்பாடுகள்", "200", "21", 22)])])
    diff = compare(en, _sched([gt], ("300", "30")))
    assert len(diff) == 1 and "Head 111" in diff[0] and "'21'" in diff[0]  # a differing figure is reported, never chosen


def test_bilingual_passage_keeps_both_names_figures_and_pages():
    g = Group("Ministry of Health", "300", "30", 20, [HeadRow("111", "Minister of Health", 20, [Programme("01", "Operational Activities", "100", "10", 20)])])
    gt = Group("சுகாதார அமைச்சு", "300", "30", 22, [HeadRow("111", "சுகாதார அமைச்சர்", 22, [Programme("01", "x", "100", "10", 22)])])
    [(page, section, text), _total] = group_passages(_sched([g], ("300", "30")), _sched([gt], ("300", "30")), "Tamil")
    assert page == 20 and section == "Ministry of Health"
    assert "Ministry of Health / சுகாதார அமைச்சு" in text and "Rs. 300" in text and "Tamil edition page 22" in text
    assert "Head 111 Minister of Health / சுகாதார அமைச்சர்" in text


def test_pack_keeps_rows_whole_and_repeats_intro():
    parts = pack("INTRO", [(1, "a" * 600), (2, "b" * 600), (3, "c" * 10)], max_chars=1000)
    assert len(parts) == 2 and all(t.startswith("INTRO\n") for _, t in parts) and parts[1][0] == 2


@needs_pdfs
def test_real_bill_parses_completely_and_editions_agree():
    built = build(EN)
    rep = built["report"]
    assert rep["problems"] == [] and rep["differences"] == []
    assert list(rep["first_schedule"]["total"]) == ["3,240,242,388,000", "1,752,531,000,000"]
    assert list(rep["second_schedule"]["total"]) == ["2,723,229,612,000", "2,204,000,000,000", "4,927,229,612,000"]
    assert rep["first_schedule"]["ministries_and_units"] == 27 and rep["first_schedule"]["bilingual"]
    health = next(t for _p, t, s in built["pages"] if s == "First Schedule: Ministry of Health and Mass Media")
    assert "Rs. 470,499,998,000" in health and "Rs. 120,000,000,000" in health and "சுகாதார மற்றும் வெகுசன ஊடக அமைச்சு" in health
    ta = build(TA)
    assert all("merged" in str(v) for k, v in ta["report"]["pages"].items() if k != "text")


@needs_pdfs
def test_tamil_first_schedule_parses_with_tamil_names():
    from knowledge.tamil_text import pdftotext_pages

    s = parse_first_schedule(pdftotext_pages(TA), 12, 41, "ta")
    assert check_totals(s) == []
    assert any(g.name == "கல்வி, உயர் கல்வி மற்றும் தொழிற் கல்வி அமைச்சு" and g.recurrent == "250,000,000,000" for g in s.groups)


def test_tamil_budget_questions_route_and_keep_the_tamil_question():
    for q in ("இலங்கையின் 2027 வரவு செலவுத் திட்டத்தில் கல்விக்காக எவ்வளவு நிதி ஒதுக்கப்பட்டுள்ளது?",
              "சுகாதாரத் துறைக்கான நிதி ஒதுக்கீடு என்ன?", "2027 வரவு செலவுத் திட்டத்தின் பற்றாக்குறையை விளக்கவும்.",
              "அரசாங்கம் 2027 இல் எவ்வளவு கடன் பெறலாம்?"):
        m = classify_domain(q)
        assert m and m.route == "budget", q
        assert search_text(q, "ta", m).startswith(q)
    assert classify_domain("எனக்கு கடன் வேண்டும்") is None  # a personal loan is not the national budget
    assert classify_domain("மட்டக்களப்பு கடற்கரை").route == "tourism"


def test_answer_language_tamil_only_for_budget():
    assert answer_language("budget", "ta") == "ta"
    assert answer_language("budget", "si") == "en" and answer_language("tourism", "ta") == "en"
    ta = system_prompt(BUDGET, False, "ta")
    assert "reply only in Tamil" in ta and "Always reply in English" not in ta and "ரூபா" in ta
    assert "Always reply in English" in system_prompt(BUDGET, False, "en")


def test_tamil_source_line(tmp_path, monkeypatch):
    from knowledge.service import KnowledgeService

    k = KnowledgeService.__new__(KnowledgeService)
    monkeypatch.setattr(k, "tamil_titles", lambda route: {"Appropriation Bill 2027 (English edition)": "2027 ஒதுக்கீட்டுச் சட்டமூலம் (ஆங்கிலப் பதிப்பு)"})
    out = k._source_in_tamil("budget", "கல்விக்கு ரூபா 250,000,000,000. Sources: Appropriation Bill 2027 (English edition), pages 27 and 28; Other, page 9.")
    assert out == "கல்விக்கு ரூபா 250,000,000,000. ஆதாரம்: 2027 ஒதுக்கீட்டுச் சட்டமூலம் (ஆங்கிலப் பதிப்பு), பக்கங்கள் 27, 28; Other, பக்கம் 9."
    assert k._source_in_tamil("budget", "No source here.") == "No source here."


def test_misheard_tamil_allocation_word_still_routes_to_budget():
    assert classify_domain("சுகாதாரத் துரைக்காணன் இதி உதுக்கிடு இன்ன").route == "budget"


def test_spoken_tamil_ministry_forms_keep_their_topic():
    m = classify_domain("பாதுகாப்பு அமைச்சிக்கு எவ்வளவு ஒதுக்கப்பட்டுள்ளது?")
    assert m.route == "budget" and "Ministry of Defence allocation" in m.english_terms
    q = "2027 வரவு செலவுத் திட்டம் பற்றிச் சொல்லுங்கள்"
    assert search_text(q, "ta", classify_domain(q)).startswith(q)  # an overview question keeps the Tamil words too


def test_figures_from_checked_notes_count_as_grounded():
    from knowledge.service import ungrounded

    assert ungrounded("The draft gives Rs. 521,350 million.", [], "") == ["521,350"]
    assert ungrounded("The draft gives Rs. 521,350 million.", [], "the draft (page 19) gives Rs. 521,350 million") == []
