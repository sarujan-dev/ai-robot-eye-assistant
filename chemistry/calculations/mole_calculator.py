"""Mass ↔ moles ↔ particles ↔ gas volume."""

from __future__ import annotations

from chemistry.calculations.molar_mass import molar_mass
from chemistry.calculations.units import to_base

AVOGADRO = 6.02214076e23  # exact (SI 2019)
MOLAR_VOLUME_STP = 22.414  # L/mol, ideal gas at 0 °C and 1 atm
MOLAR_VOLUME_SATP = 24.79  # L/mol, ideal gas at 25 °C and 1 bar


def moles_from_mass(formula: str, mass: float, unit: str = "g") -> dict:
    if mass <= 0:
        raise ValueError("mass must be positive")
    m = to_base(mass, unit, "mass")
    M = molar_mass(formula)["result"]["value"]
    n = m / M
    return {
        "tool": "moles_from_mass",
        "inputs": {"formula": formula, "mass": mass, "unit": unit},
        "result": {"value": n, "unit": "mol"},
        "steps": [f"Molar mass of {formula} = {M} g/mol", f"n = m / M = {m:g} g / {M} g/mol = {n:.4g} mol"],
        "assumptions": ["IUPAC standard atomic weights"],
    }


def mass_from_moles(formula: str, moles: float) -> dict:
    if moles <= 0:
        raise ValueError("amount must be positive")
    M = molar_mass(formula)["result"]["value"]
    m = moles * M
    return {
        "tool": "mass_from_moles",
        "inputs": {"formula": formula, "moles": moles},
        "result": {"value": m, "unit": "g"},
        "steps": [f"Molar mass of {formula} = {M} g/mol", f"m = n × M = {moles:g} mol × {M} g/mol = {m:.4g} g"],
        "assumptions": ["IUPAC standard atomic weights"],
    }


def particles(moles: float, what: str = "particles") -> dict:
    if moles <= 0:
        raise ValueError("amount must be positive")
    N = moles * AVOGADRO
    return {
        "tool": "particles",
        "inputs": {"moles": moles},
        "result": {"value": N, "unit": what},
        "steps": [f"N = n × Nₐ = {moles:g} mol × 6.02214076 × 10²³ /mol = {N:.4g} {what}"],
        "assumptions": [],
    }


def gas_volume(moles: float, conditions: str = "STP") -> dict:
    if moles <= 0:
        raise ValueError("amount must be positive")
    vm, note = (MOLAR_VOLUME_STP, "ideal gas at 0 °C and 1 atm (22.414 L/mol)") if conditions.upper() == "STP" else (MOLAR_VOLUME_SATP, "ideal gas at 25 °C and 1 bar (24.79 L/mol)")
    V = moles * vm
    return {
        "tool": "gas_volume",
        "inputs": {"moles": moles, "conditions": conditions},
        "result": {"value": V, "unit": "L"},
        "steps": [f"V = n × Vm = {moles:g} mol × {vm} L/mol = {V:.4g} L"],
        "assumptions": [note],
    }
