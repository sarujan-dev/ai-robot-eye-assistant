"""Lesson video library: list, render, review.

Run from the project folder with the AI service's Python:
  ai-service/.venv/bin/python chemistry/scripts/videos.py list
  ai-service/.venv/bin/python chemistry/scripts/videos.py render electrolysis_water [--level school]
  ai-service/.venv/bin/python chemistry/scripts/videos.py approve chem_001 --reviewer "Ms Perera" [--note "..."]
  ai-service/.venv/bin/python chemistry/scripts/videos.py reject chem_001 --reviewer "..." --note "label wrong"

Rendering needs the separate Manim environment (see chemistry/visual_learning/README.md). New videos are
unverified: students see them only after someone has watched them and approved the science.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from chemistry.config import get_settings  # noqa: E402
from chemistry.visual_learning.library import VideoLibrary  # noqa: E402
from chemistry.visual_learning.manim_jobs import ManimRenderer  # noqa: E402
from chemistry.visual_learning.templates import TEMPLATES  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    r = sub.add_parser("render")
    r.add_argument("template", choices=sorted(TEMPLATES))
    r.add_argument("--level", default="school", choices=["school", "university"])
    for name in ("approve", "reject"):
        p = sub.add_parser(name)
        p.add_argument("video_id")
        p.add_argument("--reviewer", required=True)
        p.add_argument("--note", default="")
    a = ap.parse_args()

    s = get_settings()
    lib = VideoLibrary(s.videos_path, s.video_metadata_path)
    if a.cmd == "list":
        videos = lib.all()
        if not videos:
            print("No videos yet.")
        for v in videos:
            state = "VERIFIED" if v.get("verified") else "unverified"
            print(f"{v['video_id']}  {v['status']:9s} {state:10s} {v['template']} v{v['version']} ({v['level']})  "
                  f"{v.get('duration_ms') or 0:>6} ms  render {v.get('render_ms') or 0} ms  {v.get('path') or ''}  {v.get('error') or ''}")
        return 0
    if a.cmd == "render":
        renderer = ManimRenderer(s, lib)
        if not renderer.available():
            print(f"Manim is not available: {renderer.status()['reason']}")
            return 2
        t = TEMPLATES[a.template]
        entry = lib.create(concept=t.concept, topic=t.topic, level=a.level, template=t.id, template_version=t.version)
        print(f"Rendering {entry['video_id']} ({t.id}, {a.level}) ...")
        done = renderer.render(entry["video_id"])
        print(f"{done['video_id']}: {done['status']} in {done.get('render_ms')} ms {done.get('error') or ''}")
        if done["status"] == "ready":
            print("Watch it, then approve it:  videos.py approve", done["video_id"], '--reviewer "<your name>"')
        return 0 if done["status"] == "ready" else 1
    try:
        v = lib.review(a.video_id, approve=a.cmd == "approve", reviewer=a.reviewer, note=a.note)
    except (KeyError, ValueError) as exc:
        print(f"ERROR: {exc}")
        return 1
    print(f"{v['video_id']}: {'approved: students will see it' if v['verified'] else 'rejected'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
