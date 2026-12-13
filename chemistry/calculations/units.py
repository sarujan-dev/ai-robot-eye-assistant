"""Unit conversions (mass, volume, amount, concentration) and significant figures."""

from __future__ import annotations

import math
import re

MASS = {"kg": 1000.0, "g": 1.0, "mg": 1e-3, "ug": 1e-6, "µg": 1e-6, "t": 1e6}
VOLUME = {"m3": 1000.0, "l": 1.0, "dm3": 1.0, "dl": 0.1, "cl": 0.01, "ml": 1e-3, "cm3": 1e-3, "ul": 1e-6, "µl": 1e-6}
AMOUNT = {"kmol": 1000.0, "mol": 1.0, "mmol": 1e-3, "umol": 1e-6, "µmol": 1e-6}
CONC = {"mol/l": 1.0, "m": 1.0, "mol/dm3": 1.0, "mmol/l": 1e-3, "mm": 1e-3}
ALIASES = {
    "gram": "g", "grams": "g", "gm": "g", "kilogram": "kg", "kilograms": "kg", "milligram": "mg", "milligrams": "mg",
    "litre": "l", "liter": "l", "litres": "l", "liters": "l", "millilitre": "ml", "milliliter": "ml", "millilitres": "ml",
    "milliliters": "ml", "cc": "cm3", "dm³": "dm3", "cm³": "cm3", "m³": "m3", "mole": "mol", "moles": "mol",
    "millimole": "mmol", "millimoles": "mmol", "molar": "m", "mol l-1": "mol/l", "mol dm-3": "mol/dm3", "mol/litre": "mol/l",
    "mol/liter": "mol/l", "mol/dm³": "mol/dm3",
}
TABLES = {"mass": (MASS, "g"), "volume": (VOLUME, "l"), "amount": (AMOUNT, "mol"), "concentration": (CONC, "mol/l")}


class UnitError(ValueError):
    pass


def norm_unit(unit: str) -> str:
    u = unit.strip().lower().replace("−", "-")
    return ALIASES.get(u, u)


def kind_of(unit: str) -> str:
    u = norm_unit(unit)
    for kind, (table, _) in TABLES.items():
        if u in table:
            return kind
    raise UnitError(f"unknown unit '{unit}'")


def to_base(value: float, unit: str, kind: str) -> float:
    table, _ = TABLES[kind]
    u = norm_unit(unit)
    if u not in table:
        raise UnitError(f"'{unit}' is not a {kind} unit")
    return value * table[u]


def convert(value: float, from_unit: str, to_unit: str) -> dict:
    kind = kind_of(from_unit)
    if kind_of(to_unit) != kind:
        raise UnitError(f"cannot convert {from_unit} to {to_unit}")
    table, _ = TABLES[kind]
    out = value * table[norm_unit(from_unit)] / table[norm_unit(to_unit)]
    return {
        "tool": "convert",
        "inputs": {"value": value, "from": from_unit, "to": to_unit},
        "result": {"value": out, "unit": to_unit},
        "steps": [f"{value} {from_unit} = {out:g} {to_unit}"],
        "assumptions": [],
    }


def sig_figs(text: str | float | int) -> int | None:
    """Significant figures of a measured value written as text ('36' → 2, '0.050' → 2, '2.50' → 3)."""
    s = str(text).strip().lower().lstrip("+-")
    m = re.fullmatch(r"(\d*\.?\d*)(e[+-]?\d+)?", s)
    if not m or not any(c.isdigit() for c in m.group(1)):
        return None
    digits = m.group(1)
    if "." in digits:
        d = digits.replace(".", "").lstrip("0")
        return len(d) or 1
    d = digits.lstrip("0").rstrip("0")
    return len(d) or 1


def round_sig(x: float, n: int) -> float:
    if x == 0 or not math.isfinite(x):
        return x
    return round(x, n - 1 - math.floor(math.log10(abs(x))))
