"""Tourism and budget collections: routing, OCR text repair, page filters, figure checks, retrieval."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from chemistry.rag.vector_store import StoredPassage  # noqa: E402
from knowledge.collections import BUDGET, TOURISM  # noqa: E402
from knowledge.extract import is_english, table_label  # noqa: E402
from knowledge.router import classify_domain  # noqa: E402
from knowledge.service import _drop_sentences_with, figures, ungrounded  # noqa: E402
from knowledge.textfix import fix_spacing  # noqa: E402


@pytest.mark.parametrize("q,route", [
    ("What are the famous tourist attractions in Trincomalee?", "tourism"),
    ("Tell me about historical places in Batticaloa.", "tourism"),
    ("What tourist activities are available in Ampara?", "tourism"),
    ("When is the best time to visit Arugam Bay?", "tourism"),
    ("What is the best beach in the east?", "tourism"),
    ("திருகோணமலையில் பார்க்க வேண்டிய இடங்கள் என்ன?", "tourism"),
    ("What is Sri Lanka's National Budget 2027?", "budget"),
    ("How much is allocated for education in the 2027 budget?", "budget"),
    ("What are the healthcare allocations?", "budget"),
    ("What are the proposed tax changes for 2027?", "budget"),
    ("What is the budget deficit?", "budget"),
    ("What is the public debt?", "budget"),
    ("What does the medium termed debt management strategy 2027-2031 say?", "budget"),
    ("What development projects are included in the national budget?", "budget"),
    ("2027 අයවැයේ අධ්‍යාපනයට වෙන් කළ මුදල කීයද?", "budget"),
    ("2027 வரவு செலவுத் திட்டத்தில் கல்விக்கு எவ்வளவு ஒதுக்கப்பட்டுள்ளது?", "budget"),
    ("What hotels are cheap in Trincomalee on a budget?", "tourism"),
    ("Tell me about historical places in Batakaloa.", "tourism"),
    ("What are the famous tourist attractions in Trincon Malie?", "tourism"),
    ("திருக்கோனமலையில் பார்க்க வேண்டிய இடங்கள் என்ன", "tourism"),
    ("திருக்கோனம் மலையில் பார்க்க வேண்டிய இடங்கள் என்ன", "tourism"),
    ("When is the best time to visit Ergim Bay?", "tourism"),
    ("Is Anura Kumara the president?", None),
    ("What battery should I buy?", None),
    ("Tell me about the incomplete battalion in Attica", None),
    ("Explain the trinomial theorem", None),
    ("What is an atom?", None),
    ("What is the capital of France?", None),
    ("What is the molar mass of water?", None),
    ("Who is the president of Sri Lanka?", None),
])
def test_routing(q, route):
    m = classify_domain(q)
    assert (m.route if m else None) == route


def test_tamil_and_sinhala_search_in_english():
    assert classify_domain("திருகோணமலையில் பார்க்க வேண்டிய இடங்கள் என்ன?").english_terms == ["Trincomalee"]
    assert "Ministry of Education allocation" in classify_domain("2027 வரவு செலவுத் திட்டத்தில் கல்விக்கு எவ்வளவு?").english_terms


def test_ocr_spacing_repair_keeps_place_names():
    assert fix_spacing("Thebeach.isidealforswimming,watersports,andrelaxation.") == "The beach. is ideal for swimming, watersports, and relaxation."
    assert fix_spacing("CulturalSites:Explore theKoneswaramTempleandFortFrederick.") == "Cultural Sites: Explore the Koneswaram Temple and Fort Frederick."
    names = "Trincomalee Batticaloa Ampara Pasikudah Kalkudah Nilaveli Uppuveli Koneswaram Valaichchenai Kattankudy Akkaraipattu"
    assert fix_spacing(names) == names


def test_english_page_filter():
    assert is_english("The Government will allocate Rs. 5,000 million for the development of schools and the budget proposals for 2027 are as follows and this will help")
    assert not is_english("wh jeh l:dj - 2027 tuT nryTj; jpl;l ciu - 2027 wkqr l=udr Èidkdhl uqo,a l%uiïmdok iy wd¾Ól ixj¾Ok")
    assert not is_english("81 වන අයවැය කථාව 2027 2026 නොවැම්බර් 12 දින ශ්‍රී ලංකා පාර්ලිමේන්තුව " * 3)


def test_table_label_keeps_column_years():
    page = ("Estimates 2027\nSummary of Expenditure by Category\nRs.Million\nCategory 2025 2026 2027 2028 2029\n"
            "Recurrent Expenditure 5,263,008 5,870,354 5,963,472 6,577,791 7,022,791\n"
            "Personal Emoluments 786,333 888,952 946,809 1,007,084 1,085,277\n"
            "Supplies 340,429 395,370 412,896 460,605 503,960\nServices 103,181 119,949 155,048 195,715 249,950\n")
    label = table_label(page)
    assert "Summary of Expenditure by Category" in label and "columns: 2025 2026 2027 2028 2029" in label and "Rs.Million" in label
    assert table_label("Plain prose about the budget for 2027 without any table.") is None


def _p(text: str) -> StoredPassage:
    return StoredPassage(1, 0.9, text, 5, None, "Doc", None, None, "shared", None, None, None, "doc.pdf")


def test_figures_ignore_years_and_small_counts():
    got = [n for _w, n in figures("In 2027, three of the 5 schemes get Rs. 7,933 billion, 4.5 percent of GDP and 12 percent more.")]
    assert got == ["7933", "4.5", "12"]


def test_ungrounded_figures_are_found_and_removed():
    passages = [_p("Total expenditure is estimated at Rs. 7,933 billion. The deficit is 4.5 percent of GDP.")]
    ans = "Total spending is Rs. 7,933 billion [1]. The deficit is 4.5 percent of GDP [1]. Education gets Rs. 980 billion."
    bad = ungrounded(ans, passages)
    assert bad == ["980"]
    kept = _drop_sentences_with(ans, bad)
    assert "980" not in kept and "7,933" in kept and "4.5" in kept


def test_number_formats_match():
    assert ungrounded("It is Rs. 7933 billion.", [_p("Rs. 7,933 billion")]) == []
    assert ungrounded("It is 4.50 percent.", [_p("4.5 percent")]) == []


def _ready(c) -> bool:
    return (c.dir / "data" / "faiss_index" / "chunks.faiss").exists()


@pytest.fixture(scope="module")
def service():
    from chemistry.service import ChemistryService

    s = ChemistryService()
    s.load()
    if not s.is_ready() or not (_ready(TOURISM) and _ready(BUDGET)):
        pytest.skip("indexes or embedding model not available")
    return s


def test_tourism_retrieval_finds_the_place(service):
    r = service.prepare("Tell me about Pasikudah beach")
    assert r["route"] == "tourism" and r["sufficient"]
    assert any("Pasikud" in service.knowledge._passages("tourism", [p["chunkId"]])[p["chunkId"]].text for p in r["passages"])
    assert "<knowledge_sources>" in r["context"] and "Enchanted Haven" in r["context"]


def test_budget_retrieval_has_status_and_only_budget_documents(service):
    r = service.prepare("What is the budget deficit for 2027?")
    assert r["route"] == "budget" and r["passages"]
    assert "status:" in r["context"] and "Chemistry 2e" not in r["context"]
    assert "NOT in your collection" in r["system"] and "Appropriation Act 2027" in r["system"]


def test_follow_up_rounds_keep_the_collection(service):
    r = service.prepare("What about education?", route_hint="budget", query="education allocation 2027")
    assert r["route"] == "budget"


def test_validate_routes_to_collection(service):
    r = service.prepare("What is the budget deficit for 2027?")
    refs = [{"chunkId": p["chunkId"], "title": p["title"], "page": p["page"]} for p in r["passages"]]
    v = service.validate("The deficit is 99.9 percent of GDP [1].", refs, None, "budget", final=False)
    assert v["ungrounded"] == ["99.9"]
    v = service.validate("The deficit is 99.9 percent of GDP [1]. It is a proposal [1].", refs, None, "budget", final=True)
    assert "99.9" not in v["answer"] and v["answer"].startswith("It is a proposal") and "Source" in v["answer"]


def test_chemistry_still_routes_to_chemistry(service):
    assert service.prepare("What is an atom?")["route"] == "chemistry"
    assert service.prepare("What is the capital of France?")["route"] == "general"
