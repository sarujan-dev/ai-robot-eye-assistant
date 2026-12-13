"""Calculation tools against known textbook values."""

import math

import pytest

from chemistry.calculations import tools
from chemistry.calculations.equation_balancer import BalanceError, balance, is_balanced
from chemistry.calculations.molar_mass import FormulaError, molar_mass, parse_formula
from chemistry.calculations.question_parser import solve
from chemistry.calculations.units import convert, round_sig, sig_figs


@pytest.mark.parametrize("formula,expected", [("H2O", 18.015), ("CO2", 44.009), ("NaCl", 58.44), ("C6H12O6", 180.156), ("H2SO4", 98.072), ("Ca(OH)2", 74.092), ("CuSO4·5H2O", 249.677), ("[Cu(NH3)4]SO4", 227.726)])
def test_molar_mass(formula, expected):
    assert molar_mass(formula)["result"]["value"] == pytest.approx(expected, abs=0.002)


@pytest.mark.parametrize("bad", ["Xy", "H2O)", "(H2O", "h2o", "", "2"])
def test_invalid_formulas(bad):
    with pytest.raises(FormulaError):
        parse_formula(bad)


def test_moles_mass_particles():
    r = tools.run("moles_from_mass", {"formula": "water", "mass": 36}, sig_figs=2)
    assert r["result"]["value"] == pytest.approx(1.9983, abs=1e-4) and r["result"]["rounded"] == 2.0
    assert tools.run("mass_from_moles", {"formula": "CO2", "moles": 2})["result"]["value"] == pytest.approx(88.018, abs=0.01)
    assert tools.run("particles", {"moles": 1})["result"]["value"] == pytest.approx(6.02214076e23)
    assert tools.run("moles_from_mass", {"formula": "H2O", "mass": 1, "unit": "kg"})["result"]["value"] == pytest.approx(55.51, abs=0.01)


def test_stoichiometry_and_limiting_reagent():
    r = tools.run("stoichiometry", {"equation": "CH4 + O2 -> CO2 + H2O", "given": "CH4", "amount": 16.04, "unit": "g", "target": "H2O"})
    assert r["result"]["value"] == pytest.approx(36.03, abs=0.05)  # 1 mol CH4 → 2 mol H2O
    from chemistry.calculations.stoichiometry import limiting_reagent

    assert limiting_reagent("H2 + O2 -> H2O", {"H2": (2, "mol"), "O2": (2, "mol")})["result"]["value"] == "H2"


@pytest.mark.parametrize("eq,expected", [("H2 + O2 -> H2O", "2H2 + O2 → 2H2O"), ("Fe + O2 -> Fe2O3", "4Fe + 3O2 → 2Fe2O3"), ("C3H8 + O2 -> CO2 + H2O", "C3H8 + 5O2 → 3CO2 + 4H2O"), ("KMnO4 + HCl -> KCl + MnCl2 + H2O + Cl2", "2KMnO4 + 16HCl → 2KCl + 2MnCl2 + 8H2O + 5Cl2"), ("Al + HCl = AlCl3 + H2", "2Al + 6HCl → 2AlCl3 + 3H2")])
def test_balancing(eq, expected):
    assert balance(eq)["result"]["value"] == expected


def test_unbalanceable_and_checks():
    with pytest.raises(BalanceError):
        balance("H2 + O2 -> NaCl")
    with pytest.raises(BalanceError):
        balance("H2O")
    assert is_balanced("2H2 + O2 -> 2H2O") and not is_balanced("H2 + O2 -> H2O")


def test_ph():
    assert tools.run("ph_strong_acid", {"concentration": 0.01, "formula": "HCl"})["result"]["value"] == pytest.approx(2.0)
    assert tools.run("ph_strong_base", {"concentration": 0.001, "formula": "NaOH"})["result"]["value"] == pytest.approx(11.0)
    assert tools.run("ph_weak_acid", {"concentration": 0.1, "ka": 1.8e-5})["result"]["value"] == pytest.approx(2.88, abs=0.01)
    assert tools.run("ph_from_h", {"h": 1e-7})["result"]["value"] == pytest.approx(7.0)
    assert tools.run("ph_strong_base", {"concentration": 0.05, "formula": "NaOH"}, sig_figs=1)["result"]["rounded"] == 12.7


def test_concentration_and_units():
    assert tools.run("molarity", {"mass": 5.844, "formula": "NaCl", "volume": 500, "volume_unit": "mL"})["result"]["value"] == pytest.approx(0.2, abs=1e-3)
    assert tools.run("dilution", {"c1": 2.0, "v1": 50, "c2": 0.5})["result"]["value"] == pytest.approx(200)
    assert convert(250, "mL", "L")["result"]["value"] == pytest.approx(0.25)
    assert sig_figs("36") == 2 and sig_figs("0.050") == 2 and sig_figs("2.50") == 3 and round_sig(1.99833, 2) == 2.0


@pytest.mark.parametrize("args", [{"tool": "molar_mass", "args": {"formula": "Qq"}}, {"tool": "moles_from_mass", "args": {"formula": "H2O", "mass": -1}}, {"tool": "moles_from_mass", "args": {"formula": "H2O"}}, {"tool": "rm -rf", "args": {}}, {"tool": "convert", "args": {"value": 1, "from": "g", "to": "L"}}, {"tool": "ph_from_h", "args": {"h": "abc"}}])
def test_invalid_inputs_return_errors_not_numbers(args):
    r = tools.run(args["tool"], args["args"])
    assert "error" in r and "result" not in r


@pytest.mark.parametrize("q,tool,value", [("What is the molar mass of water?", "molar_mass", 18.015), ("Calculate the number of moles in 36 grams of water.", "moles_from_mass", 1.998), ("how many moles are in thirty six grams of water", "moles_from_mass", 1.998), ("What is the mass of 2 moles of carbon dioxide?", "mass_from_moles", 88.018), ("What is the pH of 0.01 M HCl?", "ph_strong_acid", 2.0)])
def test_spoken_questions_are_calculated(q, tool, value):
    r = solve(q)
    assert r and r["tool"] == tool and r["result"]["value"] == pytest.approx(value, abs=0.01)


def test_unclear_questions_are_not_guessed():
    assert solve("What is pH?") is None
    assert solve("How many moles are in 36 grams of unobtainium?") is None
    assert math.isfinite(tools.run("molar_mass", {"formula": "U"})["result"]["value"])
