"""Balances chemical equations with linear algebra (SymPy nullspace → smallest whole-number coefficients)."""

from __future__ import annotations

import re
from functools import reduce
from math import gcd

import sympy

from chemistry.calculations.molar_mass import FormulaError, parse_formula

ARROW = re.compile(r"\s*(?:->|→|=>|⟶|=|⇌|<=>)\s*")


class BalanceError(ValueError):
    pass


def split_equation(equation: str) -> tuple[list[str], list[str]]:
    sides = ARROW.split(equation.strip())
    if len(sides) != 2:
        raise BalanceError("an equation needs exactly one arrow (->) between reactants and products")

    def species(side: str) -> list[str]:
        out = []
        for s in re.split(r"\s+\+\s+|\s*\+\s*(?=[A-Z(\[\d])", side.strip()):
            s = re.sub(r"\((s|l|g|aq)\)$", "", s.strip())
            s = re.sub(r"^\d+\s*(?=[A-Z(\[])", "", s)  # given coefficients are recalculated
            if s:
                out.append(s)
        if not out:
            raise BalanceError("each side needs at least one substance")
        return out

    return species(sides[0]), species(sides[1])


def balance(equation: str) -> dict:
    reactants, products = split_equation(equation)
    try:
        comps = [parse_formula(s) for s in reactants + products]
    except FormulaError as exc:
        raise BalanceError(str(exc)) from exc
    elements = sorted({e for c in comps for e in c})
    n_r = len(reactants)
    matrix = sympy.Matrix([[c.get(e, 0) * (1 if i < n_r else -1) for i, c in enumerate(comps)] for e in elements])
    space = matrix.nullspace()
    if len(space) != 1:
        raise BalanceError("this equation cannot be balanced uniquely (check the substances)" if space else "this equation cannot be balanced (an element appears on only one side?)")
    vec = space[0]
    lcm = reduce(sympy.ilcm, [term.q for term in vec], 1)
    coeffs = [int(term * lcm) for term in vec]
    if any(c == 0 for c in coeffs) or not (all(c > 0 for c in coeffs) or all(c < 0 for c in coeffs)):
        raise BalanceError("no valid balancing: a substance would need a zero or negative coefficient")
    coeffs = [abs(c) for c in coeffs]
    g = reduce(gcd, coeffs)
    coeffs = [c // g for c in coeffs]

    def fmt(names: list[str], cs: list[int]) -> str:
        return " + ".join(f"{c if c != 1 else ''}{n}" for n, c in zip(names, cs))

    balanced = f"{fmt(reactants, coeffs[:n_r])} → {fmt(products, coeffs[n_r:])}"
    return {
        "tool": "balance",
        "inputs": {"equation": equation},
        "result": {"value": balanced, "unit": None},
        "coefficients": dict(zip(reactants + products, coeffs)),
        "reactants": reactants,
        "products": products,
        "steps": [f"Atoms checked for {', '.join(elements)}: equal on both sides"],
        "assumptions": [],
    }


def is_balanced(equation: str) -> bool:
    """True when the coefficients as written conserve every element."""
    sides = ARROW.split(equation.strip())
    if len(sides) != 2:
        raise BalanceError("an equation needs exactly one arrow")
    totals = []
    for side in sides:
        t: dict[str, int] = {}
        for s in re.split(r"\s+\+\s+|\s*\+\s*(?=[A-Z(\[\d])", side.strip()):
            s = re.sub(r"\((s|l|g|aq)\)$", "", s.strip())
            m = re.match(r"^(\d+)\s*(.+)$", s)
            k, f = (int(m.group(1)), m.group(2)) if m else (1, s)
            for e, n in parse_formula(f).items():
                t[e] = t.get(e, 0) + k * n
        totals.append(t)
    return totals[0] == totals[1]
