"""Approved visual lesson templates.

Claude never writes animation code. It may only pick one of these templates (the concept matcher offers at most
one) and fill in the narration for the template's fixed steps, plus parameters from the allowed values below.
Equations, labels and safety notes come from here, not from Claude, and are checked by the tests (atoms and
charges balance). The browser draws each template with a matching React + SVG component
(frontend/components/ChemistryLesson/templates); the optional Manim scenes render the same steps as MP4.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Step:
    id: str
    #: What the animation shows during this step (told to Claude so the narration matches the picture).
    shows: str
    #: Short on-screen caption.
    caption: str


@dataclass(frozen=True)
class Param:
    name: str
    choices: tuple[str, ...]
    default: str
    #: What the parameter means, for Claude.
    describe: str


@dataclass(frozen=True)
class Template:
    id: str
    concept: str
    topic: str
    title: str
    #: "conceptual" (a model of what happens) or "lab" (a simplified picture of a real school procedure).
    kind: str
    levels: tuple[str, ...]
    steps: tuple[Step, ...]
    params: tuple[Param, ...] = ()
    #: Fixed, checked equations. "{param}" keys select an entry of `equations_by_param`.
    equations: tuple[str, ...] = ()
    equations_by_param: dict[str, dict[str, tuple[str, ...]]] = field(default_factory=dict)
    safety: str = ""
    #: Manim scene (module file, class) in visual_learning/manim_scenes; None = browser animation only.
    manim_scene: tuple[str, str] | None = None
    #: Parameter values the Manim scene draws; a video is used only for lessons with exactly these values.
    manim_params: dict[str, str] = field(default_factory=dict)
    #: Bump when the template's steps or drawings change: older videos are no longer reused.
    version: int = 1

    def equations_for(self, params: dict[str, str]) -> list[str]:
        out = list(self.equations)
        for name, table in self.equations_by_param.items():
            out += list(table.get(params.get(name, ""), ()))
        return out

    def default_params(self) -> dict[str, str]:
        return {p.name: p.default for p in self.params}


ELECTROLYSIS_WATER = Template(
    id="electrolysis_water",
    concept="electrolysis_of_water",
    topic="electrochemistry",
    title="Electrolysis of water",
    kind="conceptual",
    levels=("school", "university"),
    steps=(
        Step("apparatus", "A container of water with a little electrolyte added, two electrodes dipping into it and a battery that is still switched off.", "Water, electrodes and a battery"),
        Step("power_on", "The battery is switched on: electrons flow through the wire; the cathode is negative and the anode is positive.", "Electricity flows"),
        Step("cathode", "Bubbles of hydrogen gas form at the cathode (negative electrode), where water molecules gain electrons.", "Hydrogen at the cathode (−)"),
        Step("anode", "Bubbles of oxygen gas form at the anode (positive electrode), where water molecules lose electrons.", "Oxygen at the anode (+)"),
        Step("ratio", "The gases are collected in two tubes: the hydrogen tube fills with twice the volume of gas as the oxygen tube.", "2 volumes hydrogen : 1 volume oxygen"),
        Step("equation", "The overall equation 2H2O → 2H2 + O2 is shown.", "2H2O → 2H2 + O2"),
    ),
    equations=(
        "2H2O → 2H2 + O2",
        "Cathode (−): 4H2O + 4e⁻ → 2H2 + 4OH⁻",
        "Anode (+): 2H2O → O2 + 4H⁺ + 4e⁻",
    ),
    safety="This is a model of what happens, not instructions. Electrolysis should only be demonstrated by a teacher: hydrogen is flammable and electrolytes can be corrosive.",
    manim_scene=("electrolysis_water", "ElectrolysisOfWater"),
)

TITRATION = Template(
    id="acid_base_titration",
    concept="acid_base_titration",
    topic="acids and bases",
    title="Acid–base titration",
    kind="lab",
    levels=("school", "university"),
    steps=(
        Step("setup", "A burette filled with sodium hydroxide solution above a conical flask that holds the acid and a few drops of indicator.", "Burette (alkali) and flask (acid + indicator)"),
        Step("add_base", "Alkali is added from the burette a little at a time while the flask is swirled; the burette reading goes down.", "Adding alkali, swirling"),
        Step("neutralise", "Inside the flask, hydrogen ions from the acid and hydroxide ions from the alkali join to make water molecules (H⁺ + OH⁻ → H2O); the pH rises.", "H⁺ + OH⁻ → H2O"),
        Step("endpoint", "At the end point one drop makes the indicator change colour for good; the acid is exactly neutralised.", "End point: the colour changes"),
        Step("result", "The volume of alkali used is read from the burette and the equation for the reaction is shown.", "Read the volume used"),
    ),
    params=(
        Param("acid", ("HCl", "H2SO4"), "HCl", "the acid in the flask: HCl (hydrochloric acid) or H2SO4 (sulfuric acid)"),
        Param("indicator", ("phenolphthalein", "methyl_orange"), "phenolphthalein", "the indicator: phenolphthalein (colourless in acid, pink in alkali) or methyl_orange (red in acid, yellow in alkali)"),
    ),
    equations=("H⁺ + OH⁻ → H2O",),
    equations_by_param={"acid": {"HCl": ("HCl + NaOH → NaCl + H2O",), "H2SO4": ("H2SO4 + 2NaOH → Na2SO4 + 2H2O",)}},
    safety="Simplified picture of a school practical. Acids and alkalis are corrosive: wear eye protection and work only with a teacher's supervision.",
    manim_scene=("acid_base_titration", "AcidBaseTitration"),
    manim_params={"acid": "HCl", "indicator": "phenolphthalein"},
)

COVALENT = Template(
    id="covalent_bonding",
    concept="covalent_bonding",
    topic="chemical bonding",
    title="Covalent bonding",
    kind="conceptual",
    levels=("school", "university"),
    steps=(
        Step("atoms", "The separate atoms are shown with their outer (valence) electrons as dots.", "Separate atoms and their outer electrons"),
        Step("approach", "The atoms move towards each other until their outer shells overlap.", "Outer shells overlap"),
        Step("share", "Pairs of electrons, one from each atom, are shared in the overlap; each atom now has a full outer shell.", "Shared pairs of electrons"),
        Step("bonds", "Each shared pair is redrawn as a line: one line is a single covalent bond, two lines a double bond.", "Each shared pair = one covalent bond"),
        Step("molecule", "The finished molecule is shown with its name and formula.", "The molecule"),
    ),
    params=(
        Param("molecule", ("H2", "Cl2", "HCl", "H2O", "NH3", "CH4", "O2", "CO2"), "H2O", "the molecule to draw: H2, Cl2, HCl, H2O, NH3, CH4, O2 (double bond) or CO2 (two double bonds)"),
    ),
    safety="",
    manim_scene=("covalent_bonding", "CovalentBonding"),
    manim_params={"molecule": "H2O"},
)

TEMPLATES: dict[str, Template] = {t.id: t for t in (ELECTROLYSIS_WATER, TITRATION, COVALENT)}
BY_CONCEPT: dict[str, Template] = {t.concept: t for t in TEMPLATES.values()}

#: Covalent molecules the browser and Manim can draw (name and bond orders), shared with the lesson.
MOLECULES: dict[str, dict] = {
    "H2": {"name": "hydrogen", "bonds": [1]},
    "Cl2": {"name": "chlorine", "bonds": [1]},
    "HCl": {"name": "hydrogen chloride", "bonds": [1]},
    "H2O": {"name": "water", "bonds": [1, 1]},
    "NH3": {"name": "ammonia", "bonds": [1, 1, 1]},
    "CH4": {"name": "methane", "bonds": [1, 1, 1, 1]},
    "O2": {"name": "oxygen", "bonds": [2]},
    "CO2": {"name": "carbon dioxide", "bonds": [2, 2]},
}
