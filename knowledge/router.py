"""Decides whether a question is about Eastern Province tourism or Sri Lanka's 2027 national budget.

Keyword rules (English, Tamil, Sinhala), run before the chemistry classifier. Tamil and Sinhala place and budget
words are mapped to English search terms, because the documents are in English. A question that matches neither
goes on to the chemistry classifier and then the normal answer path.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher

# Eastern Province places and attractions (English spellings as used in the brochures, plus common variants).
PLACES = {
    "trincomalee": "Trincomalee", "trinco": "Trincomalee", "batticaloa": "Batticaloa", "ampara": "Ampara",
    "pasikudah": "Pasikudah", "passikudah": "Pasikudah", "pasikuda": "Pasikudah", "kalkudah": "Kalkudah",
    "nilaveli": "Nilaveli", "uppuveli": "Uppuveli", "arugam bay": "Arugam Bay", "arugam": "Arugam Bay",
    "pigeon island": "Pigeon Island", "koneswaram": "Koneswaram Temple", "fort frederick": "Fort Frederick",
    "kumana": "Kumana National Park", "gal oya": "Gal Oya National Park", "lahugala": "Lahugala National Park",
    "kokkilai": "Kokkilai Bird Sanctuary", "pottuvil": "Pottuvil", "kanniya": "Kanniya hot springs",
    "kinniya": "Kinniya", "eastern province": "Eastern Province", "east coast": "East Coast", "eastern coast": "East Coast",
    "marble beach": "Marble Beach", "velgam": "Velgam Vehera", "seruwila": "Seruwila", "dighavapi": "Dighavapi",
    "muttur": "Muttur", "kallady": "Kallady", "panama": "Panama", "okanda": "Okanda", "thirukkovil": "Thirukkovil",
    "kattankudy": "Kattankudy", "valaichchenai": "Valaichchenai", "akkaraipattu": "Akkaraipattu",
    # Tamil
    "திருகோணமலை": "Trincomalee", "மட்டக்களப்பு": "Batticaloa", "அம்பாறை": "Ampara", "பாசிக்குடா": "Pasikudah",
    "கல்குடா": "Kalkudah", "நிலாவெளி": "Nilaveli", "அறுகம்": "Arugam Bay", "கோணேஸ்வரம்": "Koneswaram Temple",
    "கிழக்கு மாகாண": "Eastern Province", "கன்னியா": "Kanniya hot springs", "குமண": "Kumana National Park",
    # Sinhala
    "ත්‍රිකුණාමල": "Trincomalee", "ත්රිකුණාමල": "Trincomalee", "මඩකලපු": "Batticaloa", "අම්පාර": "Ampara",
    "පාසිකුඩා": "Pasikudah", "නිලාවේලි": "Nilaveli", "ආරුගම්": "Arugam Bay", "කුමන": "Kumana National Park",
    "නැගෙනහිර පළාත": "Eastern Province",
}
TOURISM_WORDS = re.compile(
    r"\b(touris[mt]s?|tourist|visit(?:ors?|ing)?|travel(?:l?ers?|ling)?|holiday|vacation|sightseeing|beach(?:es)?|surf(?:ing)?|"
    r"snorkel(?:l?ing)?|diving|whale|dolphin|safari|national park|wildlife|bird ?watching|lagoon|attractions?|places? to (?:see|go|visit)|"
    r"heritage|temples?|kovil|church(?:es)?|mosques?|vihara|historical|historic|hot springs?|resorts?|hotels?|best time)\b"
    r"|சுற்றுலா|கடற்கரை|பார்க்க வேண்டிய|සංචාරක|වෙරළ|නැරඹිය",
    re.I,
)

BUDGET_STRONG = re.compile(
    r"\b(budget|appropriation|treasury|fiscal|citizens'? budget|budget speech|allocat(?:ed|ion|ions)|deficit|public debt|government debt)\b"
    r"|வரவு\s*செலவு|வரவுசெலவு|பாதீடு|ஒதுக்கீ|ஒதுக்கப்ப|ஒதுக்கிடு|உதுக்கீ|உதுக்கி|உதுக்கப்|பற்றாக்குறை|பட்ராக்குறை|திறைசேரி|அரச(?:ாங்க)?க்? கடன்|பொதுக் கடன்"
    r"|අයවැය|අය වැය",
    re.I,
)
BUDGET_TOPIC = re.compile(
    r"\b(allocat(?:ed|ion|ions)|deficit|expenditure|revenue|public debt|government debt|debt|borrowing|tax(?:es|ation)?|vat|"
    r"income tax|ministr(?:y|ies)|rs\.? ?(?:billion|million|bn|mn)|rupees|salar(?:y|ies)|pensions?|subsid(?:y|ies)|"
    r"welfare|aswesuma|public investment|development projects?|gdp|primary surplus)\b"
    r"|ஒதுக்கீடு|வரி|பற்றாக்குறை|கடன்|செலவின|வருமான|வருவாய்|சம்பள|ஓய்வூதிய|நலன்புரி|அமைச்ச|ප්‍රතිපාදන|බදු|හිඟය",
    re.I,
)
NATIONAL = re.compile(r"\b(sri lanka(?:'s|n)?|government|national|country|2027|parliament)\b|இலங்கை|ශ්‍රී ලංකා|ශ්රී ලංකා|රජය|அரசு|அரசாங்க|தேசிய", re.I)

BUDGET_TERMS = {
    "education": "Ministry of Education allocation", "school": "education", "universit": "higher education", "health": "Ministry of Health allocation",
    "hospital": "health", "agricultur": "Ministry of Agriculture allocation", "farmer": "agriculture", "fertili": "fertiliser subsidy",
    "road": "roads highways", "highway": "highways", "railway": "railways", "transport": "Ministry of Transport Highways allocation",
    "electric": "electricity energy", "energy": "Ministry of Energy allocation", "power": "electricity", "welfare": "social welfare Aswesuma",
    "aswesuma": "Aswesuma welfare", "salar": "public sector salaries", "pension": "pensions", "tax": "tax proposals",
    "vat": "VAT", "deficit": "budget deficit", "debt": "public debt", "revenue": "government revenue",
    "expenditure": "total expenditure", "provinc": "provincial councils allocation", "local government": "local government",
    "defence": "Ministry of Defence allocation", "defense": "Ministry of Defence allocation", "police": "public security", "tourism": "tourism",
    "infrastructure": "infrastructure", "appropriation": "Appropriation Bill", "borrow": "borrowing loans raised in or outside Sri Lanka", "ministr": "ministry allocation",
    "கல்வி": "Ministry of Education allocation", "சுகாதார": "Ministry of Health allocation", "விவசாய": "Ministry of Agriculture allocation", "கமத்தொழில்": "Ministry of Agriculture allocation", "கடன் பெறு": "borrowing loans raised in or outside Sri Lanka", "கடன் பெரு": "borrowing loans raised in or outside Sri Lanka", "வரி": "tax",
    "சம்பள": "salaries", "பற்றாக்குறை": "budget deficit", "கடன்": "public debt", "வருமான": "government revenue",
    "வருவாய்": "government revenue", "மொத்த செலவ": "total expenditure", "போக்குவரத்து": "transport",
    "நெடுஞ்சாலை": "highways", "வீதி": "roads highways", "மின்": "electricity energy", "வலுசக்தி": "energy",
    "எரிசக்தி": "energy", "நலன்புரி": "social welfare Aswesuma", "அஸ்வெசும": "Aswesuma welfare", "ஓய்வூதிய": "pensions",
    "பாதுகாப்பு அமைச்ச": "Ministry of Defence allocation", "உட்கட்டமைப்பு": "infrastructure", "அபிவிருத்தி கருத்திட்ட": "development projects",
    "ஒதுக்கீட்டுச் சட்டமூல": "Appropriation Bill", "அமைச்ச": "ministry allocation",
    "අධ්‍යාපන": "education", "සෞඛ්‍ය": "health", "කෘෂි": "agriculture", "බදු": "tax", "වැටුප්": "salaries",
}


@dataclass
class DomainMatch:
    route: str  # "tourism" | "budget"
    english_terms: list[str] = field(default_factory=list)


_FUZZY_KEYS = [k for k in PLACES if len(k.replace(" ", "")) >= 8]
_TA = str.maketrans({"ன": "ண", "ந": "ண", "ள": "ல", "ழ": "ல", "ற": "ர", "\u0BCD": None})


def _fold(s: str) -> str:
    """Tamil spellings that speech recognition confuses (ன/ண/ந, ள/ல/ழ, ற/ர, doubled consonants) made equal."""
    if s.isascii():
        return s
    s = s.translate(_TA)
    return re.sub(r"(.)\1", r"\1", s)


def _is_english_word(w: str) -> bool:
    from knowledge.textfix import _rank  # the word-frequency list used for OCR repair

    return _rank(w) < 10**9  # any word in the list


def _fuzzy_places(q: str) -> list[str]:
    """Place names as speech recognition tends to mishear them: "Batakaloa", "Trincon Malie", "திருக்கோனமலையில்".
    Only long names are matched this way (short ones like Kumana would match ordinary words and names)."""
    words = re.findall(r"[\w\u0B80-\u0BFF\u0D80-\u0DFF\u200d]+", q)
    # Two-word mishearings ("Trincon Malie") are joined only when neither part is an English word.
    # ("Ergim Bay": the second word may be a place word.)
    cands = words + [a + b for a, b in zip(words, words[1:])
                     if not (a.isascii() and _is_english_word(a)) and (b in ("bay", "beach", "island") or not (b.isascii() and _is_english_word(b)))]
    found = []
    for w in cands:
        if len(w) < 6 or (w.isascii() and _is_english_word(w)):
            continue  # a real English word ("incomplete", "battalion") is not a misheard place name
        for k in _FUZZY_KEYS:
            key = k.replace(" ", "")
            # Tamil/Sinhala words carry case endings ("-யில்"): compare the start of the word.
            fk, fw = _fold(key), _fold(w)
            word = fw[: len(fk) + 1] if not w.isascii() else fw
            if SequenceMatcher(None, word, fk).ratio() >= 0.70 and PLACES[k] not in found:
                found.append(PLACES[k])
    return found


def classify_domain(question: str) -> DomainMatch | None:
    q = question.lower()
    places = []
    for k, v in PLACES.items():
        if k in q and v not in places:
            places.append(v)
    if not places:
        places = _fuzzy_places(q)
    budget_strong = bool(BUDGET_STRONG.search(q))
    budget_topic = bool(BUDGET_TOPIC.search(q))
    # Budget: "budget"/"treasury"/… or a budget topic together with a national/2027 word. "Hotel budget" style
    # questions about one place stay tourism.
    if (budget_strong or (budget_topic and NATIONAL.search(q))) and not (places and not re.search(r"2027|national|government|allocat|deficit|treasury", q)):
        terms = []
        for k, v in BUDGET_TERMS.items():
            if k in q and v not in terms:
                terms.append(v)
        return DomainMatch("budget", terms)
    if places and (TOURISM_WORDS.search(q) or len(q.split()) <= 12):
        return DomainMatch("tourism", places)
    if TOURISM_WORDS.search(q) and re.search(r"\b(east|eastern)\b|கிழக்கு|නැගෙනහිර", q):
        return DomainMatch("tourism", places or ["Eastern Province"])
    return None


def search_text(question: str, language: str, m: DomainMatch) -> str:
    if m.route == "budget" and language == "ta":
        # Budget passages carry Tamil names too (the Appropriation Bill's bilingual passages): keep the Tamil
        # question for the meaning search; English terms (or the headline figures) feed the keyword search.
        terms = m.english_terms or ["summary of the budget estimates", "total revenue", "total expenditure", "budget deficit"]
        return f"{question} ({', '.join(terms)})"
    if m.route == "budget" and not m.english_terms:
        # An overview question ("What is the 2027 budget?"): look for the headline figures.
        m = DomainMatch("budget", ["summary of the budget estimates", "total revenue", "total expenditure", "budget deficit", "key proposals"])
    if not m.english_terms:
        return question
    if language == "en":
        return f"{question} ({', '.join(m.english_terms)})"
    return ", ".join(m.english_terms) + (" budget 2027" if m.route == "budget" else " tourism")
