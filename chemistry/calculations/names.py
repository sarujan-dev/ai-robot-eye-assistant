"""Common substance names → formulas, so spoken questions ("36 grams of water") can be calculated."""

from __future__ import annotations

import re

from chemistry.calculations.molar_mass import NAME_TO_SYMBOL

COMPOUNDS = {
    "water": "H2O", "carbon dioxide": "CO2", "carbon monoxide": "CO", "sodium chloride": "NaCl", "table salt": "NaCl",
    "salt": "NaCl", "glucose": "C6H12O6", "sucrose": "C12H22O11", "methane": "CH4", "ethane": "C2H6", "propane": "C3H8",
    "butane": "C4H10", "ethanol": "C2H5OH", "methanol": "CH3OH", "ammonia": "NH3", "sulfuric acid": "H2SO4",
    "sulphuric acid": "H2SO4", "hydrochloric acid": "HCl", "nitric acid": "HNO3", "acetic acid": "CH3COOH",
    "ethanoic acid": "CH3COOH", "phosphoric acid": "H3PO4", "carbonic acid": "H2CO3", "sodium hydroxide": "NaOH",
    "potassium hydroxide": "KOH", "calcium hydroxide": "Ca(OH)2", "calcium carbonate": "CaCO3", "calcium oxide": "CaO",
    "sodium carbonate": "Na2CO3", "sodium bicarbonate": "NaHCO3", "sodium hydrogen carbonate": "NaHCO3",
    "baking soda": "NaHCO3", "magnesium oxide": "MgO", "sulfur dioxide": "SO2", "sulphur dioxide": "SO2",
    "sulfur trioxide": "SO3", "nitrogen dioxide": "NO2", "hydrogen peroxide": "H2O2", "copper sulfate": "CuSO4",
    "copper sulphate": "CuSO4", "copper(ii) sulfate": "CuSO4", "potassium permanganate": "KMnO4", "benzene": "C6H6",
    "ozone": "O3", "oxygen gas": "O2", "hydrogen gas": "H2", "nitrogen gas": "N2", "chlorine gas": "Cl2",
    "silver nitrate": "AgNO3", "potassium chloride": "KCl", "magnesium chloride": "MgCl2", "calcium chloride": "CaCl2",
    "iron(iii) oxide": "Fe2O3", "aluminium oxide": "Al2O3", "aluminum oxide": "Al2O3", "urea": "CO(NH2)2",
}
#: Elements that exist as diatomic molecules; "oxygen" alone is ambiguous (atom O or gas O₂).
DIATOMIC = {"hydrogen": "H2", "nitrogen": "N2", "oxygen": "O2", "fluorine": "F2", "chlorine": "Cl2", "bromine": "Br2", "iodine": "I2"}

_FORMULA = re.compile(r"^(?:[A-Z][a-z]?\d*|\(|\)\d*|\[|\]\d*|·\d*)+$")


def resolve(substance: str) -> tuple[str, str | None] | None:
    """(formula, note) for a name or formula, or None. The note explains an assumption."""
    s = re.sub(r"\s+", " ", substance.strip().strip(".?,!")).removeprefix("the ")
    if not s:
        return None
    low = s.lower()
    if low in COMPOUNDS:
        return COMPOUNDS[low], None
    if low in DIATOMIC:
        return DIATOMIC[low], f"{low} taken as the gas {DIATOMIC[low]}; one {low} atom is {NAME_TO_SYMBOL[low]}"
    if low.endswith(" atom") or low.endswith(" atoms"):
        name = low.rsplit(" ", 1)[0]
        if name in NAME_TO_SYMBOL:
            return NAME_TO_SYMBOL[name], None
    if low in NAME_TO_SYMBOL:
        return NAME_TO_SYMBOL[low], None
    compact = s.replace(" ", "")
    if _FORMULA.match(compact) and any(c.isupper() for c in compact):
        return compact, None
    return None
