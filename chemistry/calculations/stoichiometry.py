"""Reacting amounts from a balanced equation, including the limiting reagent."""

from __future__ import annotations

from chemistry.calculations.equation_balancer import BalanceError, balance
from chemistry.calculations.molar_mass import molar_mass
from chemistry.calculations.units import kind_of, to_base


def _find(name: str, species: list[str]) -> str:
    for s in species:
        if s.replace(" ", "") == name.replace(" ", ""):
            return s
    raise BalanceError(f"{name} is not in the equation")


def reacting_amount(equation: str, given: str, amount: float, unit: str, target: str) -> dict:
    """How much `target` reacts or forms from `amount` (g or mol) of `given`."""
    if amount <= 0:
        raise ValueError("amount must be positive")
    b = balance(equation)
    species = b["reactants"] + b["products"]
    g, t = _find(given, species), _find(target, species)
    kind = kind_of(unit)
    steps = [f"Balanced equation: {b['result']['value']}"]
    if kind == "mass":
        Mg = molar_mass(g)["result"]["value"]
        n_g = to_base(amount, unit, "mass") / Mg
        steps.append(f"n({g}) = {amount:g} {unit} / {Mg} g/mol = {n_g:.4g} mol")
    elif kind == "amount":
        n_g = to_base(amount, unit, "amount")
    else:
        raise ValueError("give the amount in grams or moles")
    ratio = b["coefficients"][t] / b["coefficients"][g]
    n_t = n_g * ratio
    steps.append(f"Mole ratio {t} : {g} = {b['coefficients'][t]} : {b['coefficients'][g]} → n({t}) = {n_t:.4g} mol")
    Mt = molar_mass(t)["result"]["value"]
    m_t = n_t * Mt
    steps.append(f"m({t}) = {n_t:.4g} mol × {Mt} g/mol = {m_t:.4g} g")
    return {
        "tool": "stoichiometry",
        "inputs": {"equation": equation, "given": g, "amount": amount, "unit": unit, "target": t},
        "result": {"value": m_t, "unit": "g", "moles": n_t},
        "balanced": b["result"]["value"],
        "steps": steps,
        "assumptions": ["complete reaction (100% yield)", f"{g} is the limiting reagent"],
    }


def limiting_reagent(equation: str, amounts: dict[str, tuple[float, str]]) -> dict:
    """amounts: {formula: (value, 'g' | 'mol')} for at least two reactants."""
    b = balance(equation)
    if len(amounts) < 2:
        raise ValueError("give amounts for at least two reactants")
    steps = [f"Balanced equation: {b['result']['value']}"]
    best = None
    for name, (value, unit) in amounts.items():
        r = _find(name, b["reactants"])
        n = to_base(value, unit, "amount") if kind_of(unit) == "amount" else to_base(value, unit, "mass") / molar_mass(r)["result"]["value"]
        per = n / b["coefficients"][r]
        steps.append(f"{r}: {n:.4g} mol ÷ {b['coefficients'][r]} = {per:.4g}")
        if best is None or per < best[1]:
            best = (r, per)
    assert best is not None
    steps.append(f"Smallest value → {best[0]} is the limiting reagent")
    return {"tool": "limiting_reagent", "inputs": {"equation": equation}, "result": {"value": best[0], "unit": None}, "balanced": b["result"]["value"], "steps": steps, "assumptions": []}
