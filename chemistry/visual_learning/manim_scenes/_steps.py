"""Shared helper for the approved Manim scenes: records when each template step starts (written to
$CHEM_CUES_OUT as JSON) so the tablet can play each step's part of the video with its narration."""

import json
import os

from manim import Scene


class StepScene(Scene):
    def setup(self):
        self._cues = []

    def step(self, name: str) -> None:
        self._cues.append({"step": name, "start_ms": int(round(self.renderer.time * 1000))})

    def tear_down(self):
        out = os.environ.get("CHEM_CUES_OUT")
        if out:
            with open(out, "w", encoding="utf-8") as f:
                json.dump(self._cues, f)
