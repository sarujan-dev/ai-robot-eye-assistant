"""pH and pOH at 25 °C (Kw = 1.0 × 10⁻¹⁴)."""

from __future__ import annotations

import math

KW = 1.0e-14
STRONG_ACIDS = {"HCl": 1, "HBr": 1, "HI": 1, "HNO3": 1, "HClO4": 1, "HClO3": 1, "H2SO4": 2}
STRONG_BASES = {"NaOH": 1, "KOH": 1, "LiOH": 1, "RbOH": 1, "CsOH": 1, "Ca(OH)2": 2, "Sr(OH)2": 2, "Ba(OH)2": 2}


def _result(tool, inputs, h, steps, assumptions):
    ph = -math.log10(h)
    return {"tool": tool, "inputs": inputs, "result": {"value": ph, "unit": "pH", "pOH": 14 - ph, "h_concentration": h}, "steps": steps + [f"pH = −log₁₀[H⁺] = −log₁₀({h:.3g}) = {ph:.2f}"], "assumptions": ["25 °C, Kw = 1.0 × 10⁻¹⁴"] + assumptions}


def ph_from_h(h: float) -> dict:
    if not 0 < h <= 20:
        raise ValueError("[H⁺] must be a positive concentration in mol/L")
    return _result("ph_from_h", {"h": h}, h, [], [])


def ph_from_oh(oh: float) -> dict:
    if not 0 < oh <= 20:
        raise ValueError("[OH⁻] must be a positive concentration in mol/L")
    h = KW / oh
    return _result("ph_from_oh", {"oh": oh}, h, [f"[H⁺] = Kw / [OH⁻] = 1.0 × 10⁻¹⁴ / {oh:g} = {h:.3g} mol/L"], [])


def ph_strong_acid(concentration: float, formula: str | None = None, protons: int | None = None) -> dict:
    if concentration <= 0:
        raise ValueError("concentration must be positive")
    n = protons or STRONG_ACIDS.get((formula or "").replace(" ", ""), 1)
    h = concentration * n
    notes = ["complete ionisation (strong acid)"]
    if n == 2:
        notes.append("both protons counted as fully released (a simplification for H₂SO₄)")
    if concentration < 1e-6:
        notes.append("very dilute: water's own ionisation matters; this simple value is approximate")
    return _result("ph_strong_acid", {"concentration": concentration, "formula": formula, "protons": n}, h, [f"[H⁺] = {n} × {concentration:g} mol/L = {h:.3g} mol/L"], notes)


def ph_strong_base(concentration: float, formula: str | None = None, hydroxides: int | None = None) -> dict:
    if concentration <= 0:
        raise ValueError("concentration must be positive")
    n = hydroxides or STRONG_BASES.get((formula or "").replace(" ", ""), 1)
    oh = concentration * n
    h = KW / oh
    return _result("ph_strong_base", {"concentration": concentration, "formula": formula, "hydroxides": n}, h, [f"[OH⁻] = {n} × {concentration:g} = {oh:.3g} mol/L", f"[H⁺] = Kw / [OH⁻] = {h:.3g} mol/L"], ["complete dissociation (strong base)"])


def ph_weak_acid(concentration: float, ka: float) -> dict:
    if concentration <= 0 or ka <= 0:
        raise ValueError("concentration and Ka must be positive")
    # x² / (c − x) = Ka, solved exactly (no "x is small" approximation).
    h = (-ka + math.sqrt(ka * ka + 4 * ka * concentration)) / 2
    return _result("ph_weak_acid", {"concentration": concentration, "ka": ka}, h, [f"Ka = x² / (c − x) with c = {concentration:g}, Ka = {ka:g} → x = [H⁺] = {h:.3g} mol/L (quadratic)"], ["water's ionisation neglected"])
