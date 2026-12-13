"""Test fixtures. SAMPLE documents below are written for these tests only (short paraphrased definitions, marked
as test data); they are not the knowledge base and are never indexed into chemistry/data/."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from chemistry.config import ChemSettings  # noqa: E402

SAMPLE_DOCS = {
    "school/atoms.md": "# SAMPLE TEST DOCUMENT: Atoms\n\nAn atom is the smallest particle of an element that keeps the chemical identity of that element. "
    "An atom has a small dense nucleus containing protons and neutrons, surrounded by electrons.\n\n"
    "The atomic number is the number of protons in the nucleus.",
    "school/bonding.txt": "SAMPLE TEST DOCUMENT: Chemical bonding\n\nA covalent bond forms when two atoms share one or more pairs of electrons, "
    "as in the water molecule H2O.\n\nAn ionic bond is the electrostatic attraction between oppositely charged ions, "
    "formed when electrons are transferred from a metal to a non-metal, as in sodium chloride NaCl.",
    "school/acids.md": "# SAMPLE TEST DOCUMENT: pH\n\nThe pH of a solution is the negative base-ten logarithm of the hydrogen ion concentration: "
    "pH = -log[H+]. A neutral solution at 25 degrees Celsius has pH 7; acidic solutions have pH below 7.",
    "university/equilibrium.md": "# SAMPLE TEST DOCUMENT: Chemical equilibrium\n\nA reversible reaction reaches chemical equilibrium when the rates of "
    "the forward and reverse reactions are equal, so the concentrations of reactants and products no longer change.",
}


def model_available() -> bool:
    s = ChemSettings()
    return (s.model_path / s.embedding_model_file).exists()


needs_model = pytest.mark.skipif(not model_available(), reason="embedding model not downloaded")


@pytest.fixture
def sample_settings(tmp_path: Path) -> ChemSettings:
    docs = tmp_path / "documents"
    for rel, text in SAMPLE_DOCS.items():
        p = docs / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    real = ChemSettings()
    return ChemSettings(documents_dir=docs, data_dir=tmp_path / "data", embedding_model_dir=real.model_path, min_score=0.80, chunk_chars=400, chunk_overlap=80)


@pytest.fixture(scope="session")
def embedder():
    from chemistry.rag.embedding_service import Embedder

    s = ChemSettings()
    e = Embedder(s.model_path, s.embedding_model_file, 2)
    e.load()
    return e
