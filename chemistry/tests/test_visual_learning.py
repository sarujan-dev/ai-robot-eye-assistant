"""Visual learning: templates (science checks), concept matching, lesson validation, video library, render jobs.

The render tests use a stand-in for the Manim environment (a small script that writes a real, playable MP4 with
PyAV); the real Manim scenes need the optional Manim install and are not run here.
"""

from __future__ import annotations

import json
import re
import stat
import sys
import textwrap
import time
from collections import Counter
from pathlib import Path

import pytest

from chemistry.calculations.equation_balancer import is_balanced
from chemistry.calculations.molar_mass import parse_formula
from chemistry.config import ChemSettings, ROOT_DIR
from chemistry.service import PassageRef
from chemistry.visual_learning import lesson as L
from chemistry.visual_learning.concepts import ConceptMatcher
from chemistry.visual_learning.library import VideoLibrary
from chemistry.visual_learning.manim_jobs import ManimRenderer, probe_mp4
from chemistry.visual_learning.service import VisualLearning
from chemistry.visual_learning.templates import BY_CONCEPT, MOLECULES, TEMPLATES

PASSAGES = [PassageRef(11, "Chemistry 2e", 820), PassageRef(12, "Chemistry 2e", 821)]


# ── templates: the science is checked, not assumed ──

_ION = re.compile(r"^(\d*)([A-Za-z0-9()]+?)(⁺|⁻)?$")


def _side(side: str) -> tuple[Counter, int]:
    atoms, charge = Counter(), 0
    for term in side.split(" + "):
        term = term.strip()
        if term.endswith("e⁻"):
            charge -= int(term[:-2] or 1)
            continue
        m = _ION.match(term)
        assert m, term
        n = int(m.group(1) or 1)
        for el, k in parse_formula(m.group(2)).items():
            atoms[el] += n * k
        charge += n * {"⁺": 1, "⁻": -1, None: 0}[m.group(3)]
    return atoms, charge


@pytest.mark.parametrize("t", TEMPLATES.values(), ids=lambda t: t.id)
def test_template_equations_balance_atoms_and_charge(t):
    eqs = list(t.equations) + [e for table in t.equations_by_param.values() for es in table.values() for e in es]
    for eq in eqs:
        body = eq.split(": ", 1)[-1]
        left, right = body.split(" → ")
        la, lc = _side(left)
        ra, rc = _side(right)
        assert la == ra, f"{eq}: atoms {la} vs {ra}"
        assert lc == rc, f"{eq}: charge {lc} vs {rc}"
        if "⁺" not in body and "⁻" not in body:
            assert is_balanced(body.replace("→", "->"))


@pytest.mark.parametrize("t", TEMPLATES.values(), ids=lambda t: t.id)
def test_template_shape(t):
    ids = [s.id for s in t.steps]
    assert len(ids) == len(set(ids)) and 3 <= len(ids) <= 8
    for p in t.params:
        assert p.default in p.choices
    for k, v in t.manim_params.items():
        assert v in {p.name: p.choices for p in t.params}[k]
    assert t.kind in ("conceptual", "lab")
    if t.kind == "lab" or t.id == "electrolysis_water":
        assert t.safety  # practical work and electrolysis always carry a safety note
    if t.manim_scene:
        assert (ROOT_DIR / "chemistry/visual_learning/manim_scenes" / f"{t.manim_scene[0]}.py").exists()
        src = (ROOT_DIR / "chemistry/visual_learning/manim_scenes" / f"{t.manim_scene[0]}.py").read_text()
        assert f"class {t.manim_scene[1]}(" in src
        assert [m for m in re.findall(r'self\.step\("(\w+)"\)', src)] == ids


def test_molecules_valid_and_same_as_the_browser():
    for f, m in MOLECULES.items():
        parse_formula(f)
        assert all(o in (1, 2, 3) for o in m["bonds"])
    # The browser draws the same list (frontend/lib/molecules.ts); its electron counts are tested there.
    ts = (ROOT_DIR / "frontend/lib/molecules.ts").read_text()
    assert set(re.findall(r'formula: "(\w+)"', ts)) == set(MOLECULES)


def test_frontend_draws_every_template():
    src = (ROOT_DIR / "frontend/lib/lesson.ts").read_text()
    for tid in TEMPLATES:
        assert f'"{tid}"' in src


# ── concept matching (keywords; the meaning-based match is calibrated in the live check) ──

@pytest.mark.parametrize(
    "q,concept",
    [
        ("How does electrolysis of water work?", "electrolysis_of_water"),
        ("Explain the electrolysis of water.", "electrolysis_of_water"),
        ("What happens when electricity passes through water?", "electrolysis_of_water"),
        ("What is electrolysis?", "electrolysis_of_water"),
        ("How do you do a titration?", "acid_base_titration"),
        ("What happens when an acid reacts with an alkali?", "acid_base_titration"),
        ("How does neutralisation of an acid work?", "acid_base_titration"),
        ("How is a covalent bond formed?", "covalent_bonding"),
        ("How do atoms share electrons?", "covalent_bonding"),
        ("How are the atoms in methane bonded?", "covalent_bonding"),
    ],
)
def test_concept_keywords(q, concept):
    m = ConceptMatcher(None).match(q)
    assert m is not None and m.concept == concept and m.via == "keyword"


@pytest.mark.parametrize(
    "q",
    [
        "What is an atom?", "What is pH?", "Explain ionic bonding.", "How does electrolysis of brine work?",
        "How is copper purified by electrolysis?", "What is hydrogen bonding in water molecules?",
        "How does a battery work?", "What is a redox titration with permanganate?", "What is the boiling point of water?",
    ],
)
def test_concept_negatives(q):
    assert ConceptMatcher(None).match(q) is None


# ── lessons ──

def _plan(t="electrolysis_water", **over):
    tm = TEMPLATES[t]
    v = {
        "visual": True,
        "title": "Splitting water",
        "objective": "Understand how electricity splits water into hydrogen and oxygen.",
        "params": {},
        "steps": [{"id": s.id, "narration": f"This is the {s.id.replace('_', ' ')} step [1]."} for s in tm.steps],
    }
    v.update(over)
    return json.dumps(v)


def test_lesson_valid():
    out = L.build(_plan(), TEMPLATES["electrolysis_water"], "school", "How does electrolysis of water work?", PASSAGES, None)
    lesson = out["lesson"]
    assert [s["id"] for s in lesson["steps"]] == [s.id for s in TEMPLATES["electrolysis_water"].steps]
    assert lesson["equations"][0] == "2H2O → 2H2 + O2"
    assert lesson["sources"] == [{"title": "Chemistry 2e", "page": 820}]
    assert "[1]" not in out["text"] and out["text"].endswith("Source: Chemistry 2e, page 820.")
    assert len(out["segments"]) == len(lesson["steps"]) and out["segments"][-1].endswith("page 820.")
    assert lesson["safety"] and lesson["kind"] == "conceptual"


def test_lesson_in_code_fence_and_params():
    raw = "```json\n" + _plan("covalent_bonding", params={"molecule": "CH4"}) + "\n```"
    out = L.build(raw, TEMPLATES["covalent_bonding"], None, "How is methane bonded?", PASSAGES, None)
    assert out["lesson"]["params"] == {"molecule": "CH4"} and out["lesson"]["molecule"]["bonds"] == [1, 1, 1, 1]
    assert out["lesson"]["level"] == "school"


@pytest.mark.parametrize(
    "raw,why",
    [
        ("Electrolysis splits water.", "not JSON"),
        ('{"visual": true}', "schema"),
        (_plan(steps=[{"id": "power_on", "narration": "x x x"}]), "steps"),
        (_plan(code="import os"), "schema"),
        (_plan("covalent_bonding", params={"molecule": "C60"}), "not one of"),
        (_plan("covalent_bonding", params={"script": "rm -rf /"}), "unknown parameter"),
        (_plan(steps=[{"id": s.id, "narration": "word " * 60} for s in TEMPLATES["electrolysis_water"].steps]), "schema|too long"),
    ],
)
def test_lesson_rejected(raw, why):
    t = TEMPLATES["covalent_bonding"] if "molecule" in raw or "script" in raw else TEMPLATES["electrolysis_water"]
    with pytest.raises(L.LessonError, match=why):
        L.build(raw, t, "school", "q", PASSAGES, None)


def test_lesson_declined_gives_normal_answer():
    raw = json.dumps({"visual": False, "answer": "Brine electrolysis gives chlorine at the anode [2]."})
    out = L.build(raw, TEMPLATES["electrolysis_water"], "school", "q", PASSAGES, None)
    assert out["lesson"] is None and out["text"].endswith("Source: Chemistry 2e, page 821.")


def test_lesson_unbalanced_equation_is_corrected_in_narration():
    tm = TEMPLATES["electrolysis_water"]
    steps = [{"id": s.id, "narration": "Water splits."} for s in tm.steps]
    steps[-1]["narration"] = "The equation is H2O → H2 + O2."
    out = L.build(_plan(steps=steps), tm, "school", "q", PASSAGES, None)
    assert any("not balanced" in w for w in out["warnings"])
    assert "2H2O → 2H2 + O2" in out["segments"][-1]


# ── video library ──

def _mp4(path: Path, seconds: float = 2.0) -> Path:
    import av
    import numpy as np

    with av.open(str(path), "w") as c:
        s = c.add_stream("mpeg4", rate=24)
        s.width, s.height, s.pix_fmt = 64, 48, "yuv420p"
        for i in range(int(24 * seconds)):
            frame = av.VideoFrame.from_ndarray(np.full((48, 64, 3), i * 4 % 255, dtype=np.uint8), format="rgb24")
            for p in s.encode(frame):
                c.mux(p)
        for p in s.encode():
            c.mux(p)
    return path


@pytest.fixture
def lib(tmp_path):
    return VideoLibrary(tmp_path / "videos", tmp_path / "meta" / "videos.json")


def test_library_versions_review_and_reuse(lib, tmp_path):
    t = TEMPLATES["electrolysis_water"]
    e1 = lib.create(concept=t.concept, topic=t.topic, level="school", template=t.id, template_version=1)
    assert e1["video_id"] == "chem_001" and not e1["verified"]
    lib.store_file(e1["video_id"], _mp4(tmp_path / "a.mp4"), cues=[], duration_ms=2000)
    assert lib.lookup(t.concept, "school", 1) is None  # unverified: never shown to students
    lib.review("chem_001", approve=True, reviewer="teacher")
    assert lib.lookup(t.concept, "school", 1)["video_id"] == "chem_001"
    assert lib.lookup(t.concept, "university", 1) is None  # other level: no reuse
    assert lib.lookup(t.concept, "school", 2) is None  # template changed: no reuse
    e2 = lib.create(concept=t.concept, topic=t.topic, level="school", template=t.id, template_version=1)
    assert e2["version"] == 2 and e2["video_id"] == "chem_002"
    lib.store_file("chem_002", _mp4(tmp_path / "b.mp4", 3.0), cues=[], duration_ms=3000)
    lib.review("chem_002", approve=True, reviewer="teacher")
    assert lib.lookup(t.concept, "school", 1)["video_id"] == "chem_002"  # newest verified version
    path = lib.resolve("chem_002")
    assert path.name == "chem_002.mp4" and "electrochemistry" in str(path)


def test_library_duplicate_file_not_stored_twice(lib, tmp_path):
    t = TEMPLATES["covalent_bonding"]
    _mp4(tmp_path / "a.mp4")
    import shutil

    shutil.copy(tmp_path / "a.mp4", tmp_path / "b.mp4")
    for n, f in (("chem_001", "a.mp4"), ("chem_002", "b.mp4")):
        lib.create(concept=t.concept, topic=t.topic, level="school", template=t.id, template_version=1)
        lib.store_file(n, tmp_path / f)
    assert lib.get("chem_002")["status"] == "rejected" and lib.get("chem_002")["duplicate_of"] == "chem_001"


def test_library_paths_cannot_escape(lib, tmp_path):
    t = TEMPLATES["covalent_bonding"]
    e = lib.create(concept=t.concept, topic=t.topic, level="school", template=t.id, template_version=1)
    (tmp_path / "secret.mp4").write_bytes(b"x")
    lib.update(e["video_id"], status="ready", verified=True, path="../secret.mp4")
    assert lib.resolve(e["video_id"]) is None
    assert lib.get("../../etc/passwd") is None and lib.get("chem_1; rm") is None
    with pytest.raises(ValueError):
        lib.review(e["video_id"], approve=True) if lib.update(e["video_id"], status="failed") else None


# ── background rendering (stand-in renderer) ──

FAKE = """#!{py}
import json, os, sys
if sys.argv[1] == "-c":
    print("fake"); sys.exit(0)
mode = {mode!r}
args = sys.argv
media = args[args.index("--media_dir") + 1]; name = args[args.index("-o") + 1]
if mode == "fail":
    print("error: scene crashed"); sys.exit(1)
if mode == "slow":
    import time; time.sleep(30)
steps = {steps!r}
import av, numpy as np
os.makedirs(os.path.join(media, "videos"), exist_ok=True)
out = os.path.join(media, "videos", name + ".mp4")
with av.open(out, "w") as c:
    s = c.add_stream("mpeg4", rate=24); s.width, s.height, s.pix_fmt = 64, 48, "yuv420p"
    for i in range(24 * len(steps)):
        for p in s.encode(av.VideoFrame.from_ndarray(np.zeros((48, 64, 3), dtype=np.uint8), format="rgb24")): c.mux(p)
    for p in s.encode(): c.mux(p)
cues = [{{"step": st, "start_ms": i * 1000}} for i, st in enumerate(steps if mode != "badcues" else steps[::-1])]
json.dump(cues, open(os.environ["CHEM_CUES_OUT"], "w"))
"""


def _renderer(tmp_path, mode="ok", timeout=60, enabled=True):
    t = TEMPLATES["electrolysis_water"]
    py = tmp_path / "fake-manim"
    py.write_text(FAKE.format(py=sys.executable, mode=mode, steps=[s.id for s in t.steps]))
    py.chmod(py.stat().st_mode | stat.S_IEXEC)
    s = ChemSettings(videos_dir=tmp_path / "videos", video_metadata_file=tmp_path / "meta/videos.json", manim_python=py, manim_timeout_s=timeout, manim_enabled=enabled)
    lib = VideoLibrary(s.videos_path, s.video_metadata_path)
    return ManimRenderer(s, lib), lib, t


def test_render_success_is_unverified_until_reviewed(tmp_path):
    r, lib, t = _renderer(tmp_path)
    e = lib.create(concept=t.concept, topic=t.topic, level="school", template=t.id, template_version=t.version)
    done = r.render(e["video_id"])
    assert done["status"] == "ready" and done["verified"] is False and done["render_ms"] > 0
    assert [c["step"] for c in done["cues"]] == [s.id for s in t.steps]
    assert done["cues"][1] == {"step": "power_on", "startMs": 1000, "endMs": 2000}
    assert probe_mp4(lib.resolve(e["video_id"]))["duration_ms"] >= 5000
    assert lib.lookup(t.concept, "school", t.version) is None


@pytest.mark.parametrize("mode,error", [("fail", "exited with 1"), ("badcues", "do not match"), ("slow", "longer than")])
def test_render_failures(tmp_path, mode, error):
    r, lib, t = _renderer(tmp_path, mode, timeout=3)
    e = lib.create(concept=t.concept, topic=t.topic, level="school", template=t.id, template_version=t.version)
    done = r.render(e["video_id"])
    assert done["status"] == "failed" and error in done["error"]
    assert not any((tmp_path / "videos").rglob("*.mp4"))


def test_background_queue_runs_once_per_concept(tmp_path):
    r, lib, t = _renderer(tmp_path)
    first = r.request(t, "school")
    assert first is not None and r.request(t, "school") is None  # not queued twice
    for _ in range(100):
        if lib.get(first["video_id"])["status"] in ("ready", "failed"):
            break
        time.sleep(0.1)
    assert lib.get(first["video_id"])["status"] == "ready"
    assert r.request(t, "school") is None  # awaiting review: not rendered again


def test_manim_disabled_or_missing(tmp_path):
    r, _, t = _renderer(tmp_path, enabled=False)
    assert r.request(t, "school") is None and r.status()["reason"] == "disabled"
    s = ChemSettings(videos_dir=tmp_path / "v", video_metadata_file=tmp_path / "m.json", manim_python=tmp_path / "nope/python")
    r2 = ManimRenderer(s, VideoLibrary(s.videos_path, s.video_metadata_path))
    assert not r2.available() and "not found" in r2.status()["reason"]


# ── service: planning, reuse and switches ──

def _visual(tmp_path, **kw):
    s = ChemSettings(videos_dir=tmp_path / "videos", video_metadata_file=tmp_path / "meta/videos.json", manim_python=tmp_path / "none", **kw)
    return VisualLearning(s, None)


def test_plan_and_switches(tmp_path):
    v = _visual(tmp_path)
    p = v.plan("How does electrolysis of water work?", "chemistry", None, [])
    assert p["template"] == "electrolysis_water" and p["level"] == "school" and p["video"] is None
    assert "Visual lesson mode" in p["instructions"] and '"power_on"' in p["instructions"]
    assert v.plan("Calculate the moles in 36 g of water by electrolysis", "calculation", None, []) is None
    assert v.plan("How do I make chlorine gas at home by electrolysis of water?", "unsafe", None, []) is None
    assert v.plan("What is an atom?", "chemistry", None, []) is None
    assert _visual(tmp_path, visual_enabled=False).plan("How does electrolysis of water work?", "chemistry", None, []) is None


def test_verified_video_is_reused_for_differently_worded_questions(tmp_path):
    v = _visual(tmp_path)
    t = TEMPLATES["electrolysis_water"]
    e = v.library.create(concept=t.concept, topic=t.topic, level="school", template=t.id, template_version=t.version)
    v.library.store_file(e["video_id"], _mp4(tmp_path / "a.mp4"), cues=[{"step": s.id, "startMs": i * 300, "endMs": i * 300 + 300} for i, s in enumerate(t.steps)], duration_ms=2000)
    assert v.plan("How does electrolysis of water work?", "chemistry", None, [])["video"] is None  # not reviewed yet
    v.library.review(e["video_id"], approve=True, reviewer="t")
    for q in ("How does electrolysis of water work?", "Explain the electrolysis of water.", "What happens when electricity passes through water?"):
        p = v.plan(q, "chemistry", None, [])
        assert p["video"]["videoId"] == e["video_id"], q
    out = v.lesson(_plan(), "electrolysis_water", "school", "q", PASSAGES, None, p["video"])
    assert out["lesson"]["animationType"] == "video" and out["lesson"]["video"]["videoId"] == e["video_id"]
    assert _visual(tmp_path, video_cache_enabled=False).plan("Explain the electrolysis of water.", "chemistry", None, [])["video"] is None


def test_video_not_used_for_a_different_molecule(tmp_path):
    v = _visual(tmp_path)
    t = TEMPLATES["covalent_bonding"]
    e = v.library.create(concept=t.concept, topic=t.topic, level="school", template=t.id, template_version=t.version)
    v.library.store_file(e["video_id"], _mp4(tmp_path / "a.mp4"), cues=[], duration_ms=2000)
    v.library.review(e["video_id"], approve=True, reviewer="t")
    video = v.plan("How is a covalent bond formed?", "chemistry", None, [])["video"]
    water = v.lesson(_plan("covalent_bonding", params={"molecule": "H2O"}), t.id, "school", "q", PASSAGES, None, video)
    methane = v.lesson(_plan("covalent_bonding", params={"molecule": "CH4"}), t.id, "school", "q", PASSAGES, None, video)
    assert water["lesson"]["animationType"] == "video" and methane["lesson"]["animationType"] == "svg"


@pytest.mark.parametrize("q", ["How do you do an acid-base tag creation?", "How do we carry out an acid base titration?"])
def test_practical_acid_base_even_when_misheard(q):
    m = ConceptMatcher(None).match(q)
    assert m is not None and m.concept == "acid_base_titration"


def test_classifier_knows_acid_base():
    from chemistry.router.chemistry_classifier import classify

    assert classify("How do you do an acid-base titration?").route == "chemistry"
