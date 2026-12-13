"""Molarity, mass concentration and dilution."""

from __future__ import annotations

from chemistry.calculations.molar_mass import molar_mass
from chemistry.calculations.units import to_base


def molarity(volume: float, volume_unit: str = "L", moles: float | None = None, mass: float | None = None, mass_unit: str = "g", formula: str | None = None) -> dict:
    V = to_base(volume, volume_unit, "volume")
    if V <= 0:
        raise ValueError("volume must be positive")
    steps = []
    if moles is None:
        if mass is None or not formula:
            raise ValueError("give the amount in moles, or a mass and the formula")
        M = molar_mass(formula)["result"]["value"]
        moles = to_base(mass, mass_unit, "mass") / M
        steps.append(f"n = {mass:g} {mass_unit} / {M} g/mol = {moles:.4g} mol")
    if moles <= 0:
        raise ValueError("amount must be positive")
    c = moles / V
    steps.append(f"c = n / V = {moles:.4g} mol / {V:g} L = {c:.4g} mol/L")
    return {"tool": "molarity", "inputs": {"volume": volume, "volume_unit": volume_unit, "moles": moles, "formula": formula}, "result": {"value": c, "unit": "mol/L"}, "steps": steps, "assumptions": []}


def dilution(c1: float | None = None, v1: float | None = None, c2: float | None = None, v2: float | None = None) -> dict:
    """c1·V1 = c2·V2; give exactly three values (same units for both volumes and both concentrations)."""
    vals = {"c1": c1, "v1": v1, "c2": c2, "v2": v2}
    missing = [k for k, v in vals.items() if v is None]
    if len(missing) != 1:
        raise ValueError("give exactly three of c1, v1, c2, v2")
    if any(v is not None and v <= 0 for v in vals.values()):
        raise ValueError("values must be positive")
    k = missing[0]
    if k == "c1":
        out = c2 * v2 / v1  # type: ignore[operator]
    elif k == "v1":
        out = c2 * v2 / c1  # type: ignore[operator]
    elif k == "c2":
        out = c1 * v1 / v2  # type: ignore[operator]
    else:
        out = c1 * v1 / c2  # type: ignore[operator]
    return {"tool": "dilution", "inputs": vals, "result": {"value": out, "unit": "same unit as the other " + ("concentration" if k[0] == "c" else "volume"), "solves": k}, "steps": [f"c1·V1 = c2·V2 → {k} = {out:.4g}"], "assumptions": []}
