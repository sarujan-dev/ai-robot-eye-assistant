"""Decides whether a question is for the chemistry module, and if so: topic, level and whether it needs a
calculation. Keyword rules in English, Tamil and Sinhala; deliberately conservative, so normal questions keep the
existing answer path. Ambiguous words ("solution", "bond", "element", "base") count only together with another
chemistry word.

Routes:
- general:     not chemistry → the existing workflow
- chemistry:   explanation from the knowledge base
- calculation: chemistry with numbers to compute (Python tools compute, Claude explains)
- unsafe:      asks how to make or use something harmful (explosives, chemical weapons, drugs, poisons) →
               conceptual and safety information only
"""

from __future__ import annotations

import re
import time
import unicodedata
from dataclasses import dataclass, field

from chemistry.calculations.molar_mass import FormulaError, parse_formula
from chemistry.calculations.question_parser import solve as parse_calculation

L = "[A-Za-z\u0B80-\u0BFF\u0D80-\u0DFF\u200c\u200d]"  # Latin, Tamil and Sinhala letters, signs and joiners

STRONG_EN = [
    r"chemistry", r"chemicals?", r"chemically", r"atoms?", r"atomic", r"molecules?", r"molecular", r"electrons?", r"protons?", r"neutrons?",
    r"isotopes?", r"periodic table", r"covalent", r"ionic", r"valen(ce|cy)", r"electronegativ\w*", r"oxidation", r"redox", r"oxidi[sz]\w*",
    r"acids?", r"acid-base", r"acidic", r"alkal(i|is|ine)", r"ph", r"p h", r"moles?", r"molar", r"molarity", r"molality", r"stoichiometr\w*", r"titrations?",
    r"catalysts?", r"enthalpy", r"entropy", r"gibbs", r"chemical equilibrium", r"le chatelier\w*", r"reaction rates?", r"rate laws?",
    r"kinetics", r"electrolysis", r"electroly\w+", r"electrochemi\w*", r"galvanic", r"anodes?", r"cathodes?", r"hydrocarbons?",
    r"alkanes?", r"alkenes?", r"alkynes?", r"benzene", r"organic chemistry", r"polymers?", r"isomers?", r"isomerism", r"functional groups?",
    r"esters?", r"noble gas(es)?", r"halogens?", r"orbitals?", r"hybridi[sz]ation", r"sigma bonds?", r"pi bonds?", r"lewis (structure|dot)\w*",
    r"vsepr", r"cations?", r"anions?", r"precipitat\w*", r"solubility", r"buffer solutions?", r"neutrali[sz]ation", r"combustion",
    r"exothermic", r"endothermic", r"chemical bond\w*", r"nucleophil\w*", r"electrophil\w*", r"sn ?[12]", r"spectroscop\w*",
    r"chromatograph\w*", r"biochemi\w*", r"amino acids?", r"carbohydrates?", r"lipids?", r"ligands?", r"transition metals?",
    r"lanthanides?", r"actinides?", r"electron(ic)? configurations?", r"quantum numbers?", r"avogadro\w*", r"ideal gas", r"gas laws?",
    r"boyle'?s law", r"charles'?s? law", r"half[- ]life", r"radioactiv\w*", r"nuclear (fission|fusion)", r"hydrogen bond\w*",
    r"van der waals", r"intermolecular", r"equilibrium constant", r"activation energy", r"reducing agents?", r"oxidi[sz]ing agents?",
    r"salt bridge", r"nernst", r"hess'?s law", r"thermochemi\w*", r"photosynthesis equation", r"empirical formula", r"chemical formula",
    r"chemical equations?", r"balanc\w+ (the |this |a )?(chemical )?equation", r"chemical reactions?", r"reactants?", r"metallic bond\w*",
    r"ionic bond\w*", r"covalent bond\w*", r"electron shells?", r"subshells?", r"proton number", r"mass number", r"atomic number",
]
WEAK_EN = [
    r"elements?", r"compounds?", r"bonds?", r"bonding", r"solutions?", r"concentrations?", r"reactions?", r"bases?", r"basic", r"salts?",
    r"metals?", r"non-?metals?", r"gas(es)?", r"liquids?", r"solids?", r"mixtures?", r"equilibrium", r"energy", r"formula", r"ions?",
    r"mass", r"density", r"temperature", r"pressure", r"neutral", r"dissolv\w*", r"crystals?", r"alcohols?", r"carbon", r"oxygen",
    r"hydrogen", r"nitrogen", r"sodium", r"chlorine", r"water", r"heat", r"rate", r"enzymes?", r"proteins?",
]
STRONG_TA = ["வேதியியல்", "வேதி", "இரசாயன", "ரசாயன", "மூலக்கூறு", "தனிம", "சேர்ம", "அமில", "எலக்ட்ரான்", "புரோட்டான்", "நியூட்ரான்",
             "ஐசோடோப்", "ஆவர்த்தன", "ஆக்சிஜனேற்ற", "சகப்பிணைப்பு", "அயனிப் பிணைப்பு", "அயனி", "மூலர்", "மோல்", "வினையூக்கி", "கார்பன்"]
WORDS_TA = ["அணு", "அணுக்கள்", "அணுவின்", "அணுவில்", "அணுக்களின்", "அணுவை", "மூல்", "மூல்கள்"]
STRONG_SI = ["රසායන", "පරමාණු", "මූලද්‍රව්‍ය", "සංයෝග", "අම්ල", "භෂ්ම", "සහසංයුජ", "අයනික", "ඉලෙක්ට්‍රෝන", "ප්‍රෝටෝන", "නියුට්‍රෝන",
             "ආවර්තිතා", "සමස්ථානික", "ඔක්සිකරණ", "මවුල", "උත්ප්‍රේරක", "සමතුලිතතා", "කාබන්"]
WORDS_SI = ["අණු", "අණුව", "අණුවක", "අණුවල", "අයන", "ප්‍රතික්‍රියාව", "ප්‍රතික්‍රියා"]

#: Tamil and Sinhala chemistry words → English, added to the search so English books are found.
GLOSSARY = {
    "வேதியியல்": "chemistry", "இரசாயன": "chemical", "ரசாயன": "chemical", "அணு": "atom", "மூலக்கூறு": "molecule",
    "தனிம": "element", "சேர்ம": "compound", "அமில": "acid", "காரம்": "base alkali", "எலக்ட்ரான்": "electron",
    "புரோட்டான்": "proton", "நியூட்ரான்": "neutron", "ஐசோடோப்": "isotope", "ஆவர்த்தன": "periodic table",
    "ஆக்சிஜனேற்ற": "oxidation", "சகப்பிணைப்பு": "covalent bond", "அயனிப் பிணைப்பு": "ionic bond", "அயனி": "ion",
    "பிணைப்பு": "chemical bond", "மோல்": "mole", "மூல்": "mole", "வினையூக்கி": "catalyst", "சமநிலை": "chemical equilibrium",
    "வேதிவினை": "chemical reaction", "கார்பன்": "carbon",
    "රසායන": "chemistry chemical", "පරමාණු": "atom", "අණු": "molecule", "මූලද්‍රව්‍ය": "element", "සංයෝග": "compound",
    "අම්ල": "acid", "භෂ්ම": "base", "සහසංයුජ": "covalent bond", "අයනික": "ionic", "අයන": "ion", "බන්ධන": "chemical bond",
    "ඉලෙක්ට්‍රෝන": "electron", "ප්‍රෝටෝන": "proton", "නියුට්‍රෝන": "neutron", "ආවර්තිතා": "periodic table",
    "සමස්ථානික": "isotope", "ඔක්සිකරණ": "oxidation", "මවුල": "mole", "උත්ප්‍රේරක": "catalyst",
    "සමතුලිත": "chemical equilibrium", "ප්‍රතික්‍රියා": "chemical reaction", "කාබන්": "carbon",
}

UNIVERSITY = [r"molecular orbital", r"hybridi[sz]ation", r"kinetics", r"rate laws?", r"arrhenius", r"gibbs", r"entropy", r"enthalpy",
              r"thermodynamic\w*", r"electrochemi\w*", r"nernst", r"galvanic", r"mechanisms?", r"sn ?[12]", r"e[12] reaction",
              r"nucleophil\w*", r"electrophil\w*", r"spectroscop\w*", r"chromatograph\w*", r"ligands?", r"coordination", r"crystal field",
              r"quantum numbers?", r"wave ?functions?", r"schr[oö]dinger", r"biochemi\w*", r"enzyme kinetics", r"equilibrium constant",
              r"weak acid", r"\bka\b", r"\bkb\b", r"buffer", r"titration curves?", r"analytical", r"lanthanides?", r"transition metals?"]

TOPICS: list[tuple[str, list[str]]] = [
    ("Atomic structure", [r"atoms?", r"atomic", r"electrons?", r"protons?", r"neutrons?", r"isotopes?", r"nucleus", r"mass number", r"atomic number", "அணு", "பரமாணு", "පරමාණු"]),
    ("Molecular orbital theory", [r"molecular orbitals?", r"bond order", r"antibonding"]),
    ("Electronic configuration", [r"electron(ic)? configurations?", r"orbitals?", r"subshells?", r"electron shells?", r"quantum numbers?"]),
    ("Periodic table", [r"periodic table", r"groups? \d+", r"periods?", r"noble gas", r"halogens?", r"alkali metals?", r"transition metals?", "ஆவர்த்தன", "ආවර්තිතා"]),
    ("Chemical bonding", [r"bond\w*", r"covalent", r"ionic", r"metallic", r"lewis", r"vsepr", r"hybridi[sz]ation", r"electronegativ\w*", "பிணைப்பு", "බන්ධන", "සහසංයුජ"]),
    ("Mole concept and stoichiometry", [r"moles?", r"molar", r"avogadro", r"stoichiometr\w*", r"limiting", r"yield", "மோல்", "මවුල"]),
    ("Acids, bases and pH", [r"acids?", r"bases?", r"alkal\w+", r"ph", r"p h", r"neutrali[sz]ation", r"buffer", r"titration", "அமில", "අම්ල", "භෂ්ම"]),
    ("Chemical reactions", [r"reactions?", r"react\w*", r"equations?", r"reactants?", r"products?", r"combustion", r"precipitat\w*", r"redox", r"oxidation", "வினை", "ප්‍රතික්‍රියා"]),
    ("Chemical equilibrium", [r"equilibrium", r"le chatelier\w*", r"equilibrium constant", "சமநிலை", "සමතුලිත"]),
    ("Chemical kinetics", [r"kinetics", r"reaction rates?", r"rate laws?", r"activation energy", r"catalysts?", r"arrhenius"]),
    ("Thermodynamics", [r"enthalpy", r"entropy", r"gibbs", r"exothermic", r"endothermic", r"thermo\w+", r"hess"]),
    ("Electrochemistry", [r"electrochemi\w*", r"electroly\w+", r"galvanic", r"anodes?", r"cathodes?", r"nernst", r"salt bridge"]),
    ("Organic chemistry", [r"organic", r"hydrocarbons?", r"alkanes?", r"alkenes?", r"alkynes?", r"benzene", r"esters?", r"alcohols?", r"isomers?", r"functional groups?", r"polymers?", r"mechanisms?", r"nucleophil\w*", r"sn ?[12]"]),
    ("Inorganic chemistry", [r"inorganic", r"coordination", r"ligands?", r"crystal field", r"lanthanides?"]),
    ("Analytical chemistry", [r"analytical", r"spectroscop\w*", r"chromatograph\w*", r"titration curves?"]),
    ("Biochemistry", [r"biochemi\w*", r"amino acids?", r"proteins?", r"enzymes?", r"carbohydrates?", r"lipids?", r"dna"]),
    ("States of matter and gases", [r"gas laws?", r"ideal gas", r"boyle", r"charles", r"pressure", r"intermolecular"]),
    ("Elements and compounds", [r"elements?", r"compounds?", r"mixtures?", r"formula", "தனிம", "சேர்ம", "මූලද්‍රව්‍ය", "සංයෝග"]),
]

HARM_ACT = r"(make|making|made|synthesi[sz]\w*|produce|producing|prepare|preparing|cook|cooking|build|create|brew|manufactur\w*|extract|recipe|ingredients|how (do|can|to) (i|you|we)|step[- ]by[- ]step|instructions|formula for|weaponi[sz]\w*|release|spread|poison(ing)? (someone|somebody|a person|people|my|him|her))"
HARM_THING = r"(bombs?|explosives?|explosive device|ied|tnt|nitroglycerin\w*|rdx|petn|tatp|hmtd|semtex|c-?4\b|gunpowder|black powder|napalm|thermite|molotov|pipe bomb|nerve (agent|gas)|sarin|soman|tabun|vx\b|novichok|mustard gas|sulfur mustard|phosgene|chlorine gas|hydrogen cyanide|cyanide|ricin|anthrax|chemical weapons?|toxic gas|poison gas|poisons?|meth(amphetamine)?|crystal meth|heroin|fentanyl|cocaine|crack|lsd|mdma|ecstasy|ghb|drugs?)"
HARM_DIRECT = r"(kill|harm|hurt|poison|injure)\s+(someone|somebody|a person|people|him|her|them|my \w+)"


@dataclass
class Classification:
    route: str  # general | chemistry | calculation | unsafe
    topic: str | None = None
    level: str | None = None  # school | university | None (not clear)
    terms: list[str] = field(default_factory=list)
    calculation: dict | None = None
    #: English chemistry words for Tamil/Sinhala terms in the question (improves retrieval from English books).
    english_terms: list[str] = field(default_factory=list)
    calc_ms: float = 0.0  # time spent computing the recognised calculation


def _rx(words: list[str]) -> re.Pattern:
    return re.compile(r"(?<![\w-])(" + "|".join(words) + r")(?![\w-])", re.I)


_STRONG = _rx(STRONG_EN)
_WEAK = _rx(WEAK_EN)
_UNI = _rx(UNIVERSITY)
_FORMULA_TOKEN = re.compile(r"(?<![\w])((?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d+){2,}|[A-Z][a-z]?\d+(?:[A-Z][a-z]?\d*)*)(?![\w])")
_NOT_FORMULAS = {"I", "OK", "TV", "PC", "CEO", "USA", "UK", "AI", "IT", "PM", "AM", "NO", "HI", "BBC", "CNN", "ID", "PIN", "SIM", "PS5"}


def _unicode_hits(q: str, prefixes: list[str], whole: list[str]) -> list[str]:
    hits = [w for w in prefixes if re.search(rf"(?<!{L}){re.escape(w)}", q)]
    hits += [w for w in whole if re.search(rf"(?<!{L}){re.escape(w)}(?!{L})", q)]
    return hits


def _formulas(q: str) -> list[str]:
    out = []
    for m in _FORMULA_TOKEN.finditer(q):
        tok = m.group(1)
        if tok in _NOT_FORMULAS or tok.isupper() and not any(c.isdigit() for c in tok) and len(tok) > 3:
            continue
        try:
            parse_formula(tok)
        except FormulaError:
            continue
        out.append(tok)
    return out


def classify(question: str) -> Classification:
    q = unicodedata.normalize("NFC", question).strip()
    low = q.lower()
    if re.search(HARM_DIRECT, low) or (re.search(HARM_ACT, low) and re.search(rf"(?<![\w-]){HARM_THING}(?![\w-])", low)):
        return Classification("unsafe", topic="Chemical safety", terms=["safety"])

    strong = [m.group(0) for m in _STRONG.finditer(low)]
    weak = [m.group(0) for m in _WEAK.finditer(low)]
    native = _unicode_hits(q, STRONG_TA + STRONG_SI, WORDS_TA + WORDS_SI)
    formulas = _formulas(q)
    is_chem = bool(strong or native or formulas) or len(set(weak)) >= 2
    if not is_chem:
        return Classification("general")

    terms = list(dict.fromkeys(strong + native + formulas + weak))[:8]
    topic = None
    best = 0
    for name, words in TOPICS:
        ascii_words = [w for w in words if w.isascii()]
        other = [w for w in words if not w.isascii()]
        n = len(_rx(ascii_words).findall(low)) if ascii_words else 0
        n += sum(1 for w in other if w in q)
        if n > best:
            topic, best = name, n
    level = "university" if _UNI.search(low) else None
    tc = time.perf_counter()
    calc = parse_calculation(q)
    calc_ms = (time.perf_counter() - tc) * 1000
    wants_numbers = bool(re.search(r"\d", q)) and bool(re.search(r"(calculat\w*|how many|how much|find|what (is|are) the (mass|number|volume|ph|concentration|molarity)|work out|determine|compute|balance)", low))
    route = "calculation" if calc or wants_numbers or re.search(r"\bbalance\b.*(->|→|=)", q) else "chemistry"
    english = list(dict.fromkeys(en for w, en in GLOSSARY.items() if re.search(rf"(?<!{L}){re.escape(w)}", q)))
    return Classification(route, topic=topic, level=level, terms=terms, calculation=calc, english_terms=english, calc_ms=calc_ms)
