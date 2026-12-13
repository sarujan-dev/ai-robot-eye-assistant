"""Visual learning as used by the chemistry service: choose a visual for a question, check the lesson Claude
wrote, find a reusable video, and queue a background render when none exists."""

from __future__ import annotations

import logging
import time

from chemistry.config import ChemSettings
from chemistry.visual_learning import lesson as lesson_mod
from chemistry.visual_learning.concepts import ConceptMatcher
from chemistry.visual_learning.library import VideoLibrary
from chemistry.visual_learning.manim_jobs import ManimRenderer
from chemistry.visual_learning.templates import BY_CONCEPT, TEMPLATES

log = logging.getLogger("chemistry.visual")


class VisualLearning:
    def __init__(self, settings: ChemSettings, embedder=None) -> None:
        self.s = settings
        self.matcher = ConceptMatcher(embedder, settings.concept_min_score)
        self.library = VideoLibrary(settings.videos_path, settings.video_metadata_path)
        self.renderer = ManimRenderer(settings, self.library)

    def health(self) -> dict:
        try:
            videos = self.library.all()
        except Exception as exc:
            videos, err = [], str(exc)
        else:
            err = None
        return {
            "enabled": self.s.visual_enabled,
            "templates": sorted(TEMPLATES),
            "videoCache": self.s.video_cache_enabled,
            "videos": {"total": len(videos), "verified": sum(1 for v in videos if v.get("verified") and v["status"] == "ready")},
            "libraryError": err,
            "manim": self.renderer.status() if self.s.manim_enabled else {"enabled": False},
            "threeD": False,
        }

    def plan(self, question: str, route: str, level: str | None, english_terms: list[str]) -> dict | None:
        """The visual for this question, or None (no approved template fits, or the module is off)."""
        if not self.s.visual_enabled or route != "chemistry":
            return None
        t0 = time.perf_counter()
        m = self.matcher.match(question, english_terms)
        t1 = time.perf_counter()
        if m is None:
            return None
        t = BY_CONCEPT[m.concept]
        lvl = level if level in t.levels else "school"
        video = None
        render = None
        if self.s.video_cache_enabled:
            v = self.library.lookup(t.concept, lvl, t.version)
            if v:
                video = {"videoId": v["video_id"], "cues": v.get("cues", []), "durationMs": v.get("duration_ms"), "version": v["version"]}
            else:
                queued = self.renderer.request(t, lvl)
                render = queued["video_id"] if queued else None
        t2 = time.perf_counter()
        return {
            "template": t.id,
            "concept": t.concept,
            "level": lvl,
            "match": m.via,
            "matchScore": m.score,
            "video": video,
            "renderQueued": render,
            "instructions": lesson_mod.instructions(t),
            "timings": {"conceptMs": round((t1 - t0) * 1000, 2), "libraryMs": round((t2 - t1) * 1000, 2)},
        }

    def lesson(self, raw: str, template: str, level: str | None, question: str, passages: list, calculation: dict | None, video: dict | None) -> dict:
        t = TEMPLATES.get(template)
        if t is None:
            raise lesson_mod.LessonError(f"unknown template {template!r}")
        out = lesson_mod.build(raw, t, level, question, passages, calculation)
        same_picture = out["lesson"] is not None and out["lesson"]["params"] == {**t.default_params(), **t.manim_params}
        if out["lesson"] is not None and video and self.s.video_cache_enabled and same_picture:
            # Re-checked here: the video must still be ready and verified at the moment the lesson is sent.
            v = self.library.get(str(video.get("videoId", "")))
            if v and v["status"] == "ready" and v.get("verified") and self.library.resolve(v["video_id"], v):
                out["lesson"]["video"] = {"videoId": v["video_id"], "cues": v.get("cues", []), "durationMs": v.get("duration_ms")}
                out["lesson"]["animationType"] = "video"
        return out
