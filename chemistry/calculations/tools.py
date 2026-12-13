"""One entry point for every calculation: validated inputs in, a structured result (with steps) out.

Used by the robot (Claude may ask for a calculation with `CALC: {...}`; Python computes, Claude only explains)
and by the question parser. Errors come back as {"error": ...}, never as an invented number.
"""

from __future__ import annotations

from typing import Any, Callable

from chemistry.calculations import concentration, equation_balancer, mole_calculator, ph_calculator, stoichiometry, units
from chemistry.calculations.molar_mass import FormulaError, molar_mass
from chemistry.calculations.names import resolve


def _formula(v: Any) -> str:
    if not isinstance(v, str) or not v.strip():
        raise ValueError("a formula or substance name is required")
    r = resolve(v)
    if not r:
        raise FormulaError(f"unknown substance '{v}'")
    return r[0]


def _num(v: Any, name: str) -> float:
    if isinstance(v, bool):
        raise ValueError(f"{name} must be a number")
    try:
        x = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a number") from None
    if x != x or x in (float("inf"), float("-inf")):
        raise ValueError(f"{name} must be a finite number")
    return x


def _opt(a: dict, k: str) -> float | None:
    return None if a.get(k) is None else _num(a[k], k)


TOOLS: dict[str, tuple[Callable[[dict], dict], list[str], str]] = {
    "molar_mass": (lambda a: molar_mass(_formula(a["formula"])), ["formula"], "molar mass of a substance"),
    "moles_from_mass": (lambda a: mole_calculator.moles_from_mass(_formula(a["formula"]), _num(a["mass"], "mass"), a.get("unit", "g")), ["formula", "mass"], "moles in a mass (unit g/kg/mg)"),
    "mass_from_moles": (lambda a: mole_calculator.mass_from_moles(_formula(a["formula"]), _num(a["moles"], "moles")), ["formula", "moles"], "mass of an amount in moles"),
    "particles": (lambda a: mole_calculator.particles(_num(a["moles"], "moles"), a.get("what", "particles")), ["moles"], "number of particles in moles"),
    "gas_volume": (lambda a: mole_calculator.gas_volume(_num(a["moles"], "moles"), a.get("conditions", "STP")), ["moles"], "ideal-gas volume at STP or SATP"),
    "stoichiometry": (lambda a: stoichiometry.reacting_amount(a["equation"], _formula(a["given"]), _num(a["amount"], "amount"), a.get("unit", "g"), _formula(a["target"])), ["equation", "given", "amount", "target"], "mass of target reacting/formed from an amount of given"),
    "molarity": (lambda a: concentration.molarity(_num(a["volume"], "volume"), a.get("volume_unit", "L"), _opt(a, "moles"), _opt(a, "mass"), a.get("mass_unit", "g"), _formula(a["formula"]) if a.get("formula") else None), ["volume"], "concentration from moles (or mass + formula) and volume"),
    "dilution": (lambda a: concentration.dilution(_opt(a, "c1"), _opt(a, "v1"), _opt(a, "c2"), _opt(a, "v2")), [], "c1V1 = c2V2 with three of four values"),
    "ph_from_h": (lambda a: ph_calculator.ph_from_h(_num(a["h"], "h")), ["h"], "pH from [H+] in mol/L"),
    "ph_from_oh": (lambda a: ph_calculator.ph_from_oh(_num(a["oh"], "oh")), ["oh"], "pH from [OH-] in mol/L"),
    "ph_strong_acid": (lambda a: ph_calculator.ph_strong_acid(_num(a["concentration"], "concentration"), a.get("formula"), a.get("protons")), ["concentration"], "pH of a strong acid solution"),
    "ph_strong_base": (lambda a: ph_calculator.ph_strong_base(_num(a["concentration"], "concentration"), a.get("formula"), a.get("hydroxides")), ["concentration"], "pH of a strong base solution"),
    "ph_weak_acid": (lambda a: ph_calculator.ph_weak_acid(_num(a["concentration"], "concentration"), _num(a["ka"], "ka")), ["concentration", "ka"], "pH of a weak acid from Ka"),
    "balance": (lambda a: equation_balancer.balance(str(a["equation"])), ["equation"], "balance a chemical equation"),
    "convert": (lambda a: units.convert(_num(a["value"], "value"), str(a["from"]), str(a["to"])), ["value", "from", "to"], "unit conversion"),
}


def describe() -> str:
    """Tool list for Claude's instructions."""
    return "\n".join(f"- {name}: {desc}; required: {', '.join(req) or 'see description'}" for name, (_, req, desc) in TOOLS.items())


def run(tool: str, args: dict | None, sig_figs: int | None = None) -> dict:
    if tool not in TOOLS:
        return {"tool": tool, "error": f"unknown calculation '{tool}'"}
    fn, required, _ = TOOLS[tool]
    args = args or {}
    if not isinstance(args, dict):
        return {"tool": tool, "error": "arguments must be an object"}
    missing = [k for k in required if args.get(k) in (None, "")]
    if missing:
        return {"tool": tool, "error": f"missing {', '.join(missing)}"}
    try:
        out = fn(args)
    except (ValueError, KeyError, TypeError, FormulaError, ZeroDivisionError, OverflowError) as exc:
        return {"tool": tool, "error": str(exc) or exc.__class__.__name__}
    val = out.get("result", {}).get("value")
    if out.get("result", {}).get("unit") == "pH" and isinstance(val, float):
        # pH: as many decimal places as the concentration has significant figures (at least two).
        out["result"]["rounded"] = round(val, max(sig_figs or 2, 2))
    elif sig_figs and isinstance(val, float):
        out["result"]["rounded"] = units.round_sig(val, max(sig_figs, 2))
        out["result"]["sigFigs"] = max(sig_figs, 2)
    elif isinstance(val, float):
        out["result"]["rounded"] = units.round_sig(val, 4)
    return out
