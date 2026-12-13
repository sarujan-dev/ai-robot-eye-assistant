"""Chemical formulas and molar masses.

Atomic weights: IUPAC abridged standard atomic weights (conventional values for elements with an interval,
e.g. H 1.008, C 12.011). Elements without a standard atomic weight (no stable isotope) use the mass number of a
long-lived isotope and are flagged, because their molar mass depends on the isotope.
"""

from __future__ import annotations

import re
from collections import Counter

# symbol: (name, atomic number, atomic weight, has standard atomic weight)
_DATA = """
H hydrogen 1 1.008|He helium 2 4.0026|Li lithium 3 6.94|Be beryllium 4 9.0122|B boron 5 10.81|C carbon 6 12.011
N nitrogen 7 14.007|O oxygen 8 15.999|F fluorine 9 18.998|Ne neon 10 20.180|Na sodium 11 22.990|Mg magnesium 12 24.305
Al aluminium 13 26.982|Si silicon 14 28.085|P phosphorus 15 30.974|S sulfur 16 32.06|Cl chlorine 17 35.45|Ar argon 18 39.95
K potassium 19 39.098|Ca calcium 20 40.078|Sc scandium 21 44.956|Ti titanium 22 47.867|V vanadium 23 50.942
Cr chromium 24 51.996|Mn manganese 25 54.938|Fe iron 26 55.845|Co cobalt 27 58.933|Ni nickel 28 58.693|Cu copper 29 63.546
Zn zinc 30 65.38|Ga gallium 31 69.723|Ge germanium 32 72.630|As arsenic 33 74.922|Se selenium 34 78.971|Br bromine 35 79.904
Kr krypton 36 83.798|Rb rubidium 37 85.468|Sr strontium 38 87.62|Y yttrium 39 88.906|Zr zirconium 40 91.224|Nb niobium 41 92.906
Mo molybdenum 42 95.95|Tc technetium 43 *97|Ru ruthenium 44 101.07|Rh rhodium 45 102.91|Pd palladium 46 106.42|Ag silver 47 107.87
Cd cadmium 48 112.41|In indium 49 114.82|Sn tin 50 118.71|Sb antimony 51 121.76|Te tellurium 52 127.60|I iodine 53 126.90
Xe xenon 54 131.29|Cs caesium 55 132.91|Ba barium 56 137.33|La lanthanum 57 138.91|Ce cerium 58 140.12|Pr praseodymium 59 140.91
Nd neodymium 60 144.24|Pm promethium 61 *145|Sm samarium 62 150.36|Eu europium 63 151.96|Gd gadolinium 64 157.25|Tb terbium 65 158.93
Dy dysprosium 66 162.50|Ho holmium 67 164.93|Er erbium 68 167.26|Tm thulium 69 168.93|Yb ytterbium 70 173.05|Lu lutetium 71 174.97
Hf hafnium 72 178.49|Ta tantalum 73 180.95|W tungsten 74 183.84|Re rhenium 75 186.21|Os osmium 76 190.23|Ir iridium 77 192.22
Pt platinum 78 195.08|Au gold 79 196.97|Hg mercury 80 200.59|Tl thallium 81 204.38|Pb lead 82 207.2|Bi bismuth 83 208.98
Po polonium 84 *209|At astatine 85 *210|Rn radon 86 *222|Fr francium 87 *223|Ra radium 88 *226|Ac actinium 89 *227
Th thorium 90 232.04|Pa protactinium 91 231.04|U uranium 92 238.03|Np neptunium 93 *237|Pu plutonium 94 *244|Am americium 95 *243
Cm curium 96 *247|Bk berkelium 97 *247|Cf californium 98 *251|Es einsteinium 99 *252|Fm fermium 100 *257|Md mendelevium 101 *258
No nobelium 102 *259|Lr lawrencium 103 *262|Rf rutherfordium 104 *267|Db dubnium 105 *268|Sg seaborgium 106 *269|Bh bohrium 107 *270
Hs hassium 108 *269|Mt meitnerium 109 *278|Ds darmstadtium 110 *281|Rg roentgenium 111 *282|Cn copernicium 112 *285
Nh nihonium 113 *286|Fl flerovium 114 *289|Mc moscovium 115 *290|Lv livermorium 116 *293|Ts tennessine 117 *294|Og oganesson 118 *294
"""

ELEMENTS: dict[str, tuple[str, int, float, bool]] = {}
for _item in re.split(r"[|\n]", _DATA):
    if _item.strip():
        _sym, _name, _z, _w = _item.split()
        ELEMENTS[_sym] = (_name, int(_z), float(_w.lstrip("*")), not _w.startswith("*"))
NAME_TO_SYMBOL = {v[0]: k for k, v in ELEMENTS.items()} | {"aluminum": "Al", "cesium": "Cs", "sulphur": "S"}


class FormulaError(ValueError):
    pass


_TOKEN = re.compile(r"([A-Z][a-z]?)|(\d+)|([(\[])|([)\]])|([·.*])")


def parse_formula(formula: str) -> Counter:
    """Element counts of a formula such as H2O, Ca(OH)2, CuSO4·5H2O, [Cu(NH3)4]SO4. Charges (e.g. SO4^2-, Na+) are ignored."""
    f = formula.strip().replace(" ", "")
    f = re.sub(r"(\^?\d*[+-])$", "", f)  # trailing ionic charge
    if not f or len(f) > 100:
        raise FormulaError("empty or too long formula")
    parts = re.split(r"[·.*]", f)
    total: Counter = Counter()
    for part in parts:
        m = re.match(r"^(\d+)(.*)$", part)
        mult, body = (int(m.group(1)), m.group(2)) if m else (1, part)
        for el, n in _parse_group(body, formula).items():
            total[el] += n * mult
    if not total:
        raise FormulaError(f"'{formula}' is not a chemical formula")
    return total


def _parse_group(s: str, original: str) -> Counter:
    stack: list[Counter] = [Counter()]
    pos = 0
    last: Counter | str | None = None
    while pos < len(s):
        m = _TOKEN.match(s, pos)
        if not m:
            raise FormulaError(f"unexpected '{s[pos]}' in '{original}'")
        el, num, opn, cls, _ = m.groups()
        pos = m.end()
        if el:
            if el not in ELEMENTS:
                raise FormulaError(f"'{el}' is not an element symbol")
            stack[-1][el] += 1
            last = el
        elif num:
            n = int(num)
            if n == 0 or last is None:
                raise FormulaError(f"misplaced number in '{original}'")
            if isinstance(last, str):
                stack[-1][last] += n - 1
            else:
                for k, v in last.items():
                    stack[-1][k] += v * (n - 1)
            last = None
        elif opn:
            stack.append(Counter())
            last = None
        elif cls:
            if len(stack) == 1:
                raise FormulaError(f"unbalanced brackets in '{original}'")
            group = stack.pop()
            for k, v in group.items():
                stack[-1][k] += v
            last = group
    if len(stack) != 1:
        raise FormulaError(f"unbalanced brackets in '{original}'")
    return stack[0]


def molar_mass(formula: str) -> dict:
    counts = parse_formula(formula)
    steps = []
    total = 0.0
    flagged = []
    for el, n in counts.items():
        name, _, w, standard = ELEMENTS[el]
        total += n * w
        steps.append(f"{el}: {n} × {w} g/mol = {n * w:.3f} g/mol")
        if not standard:
            flagged.append(el)
    assumptions = ["IUPAC standard atomic weights (abridged)"]
    if flagged:
        assumptions.append(f"{', '.join(flagged)} has no standard atomic weight; the mass number of a long-lived isotope is used")
    return {
        "tool": "molar_mass",
        "inputs": {"formula": formula},
        "result": {"value": round(total, 3), "unit": "g/mol"},
        "composition": dict(counts),
        "steps": steps + [f"Sum: {round(total, 3)} g/mol"],
        "assumptions": assumptions,
    }
