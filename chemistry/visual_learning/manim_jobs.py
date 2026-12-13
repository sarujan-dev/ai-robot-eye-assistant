"""Optional background rendering of lesson videos with Manim Community Edition.

Never runs AI-written code: it renders only the approved scenes in visual_learning/manim_scenes, chosen by the
template, in a separate Python environment (CHEM_MANIM_PYTHON), one video at a time, at low CPU priority, with a
time limit. Students never wait for it: the browser animation is shown while a video renders. Finished videos are
stored unverified; they are reused only after a person approves them (scripts/review_video.py).
"""

from __future__ import annotations

import json
import logging
import os
import queue
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from chemistry.config import ChemSettings
from chemistry.visual_learning.library import VideoLibrary
from chemistry.visual_learning.templates import TEMPLATES, Template

log = logging.getLogger("chemistry.manim")
SCENES_DIR = Path(__file__).resolve().parent / "manim_scenes"


class RenderError(Exception):
    pass


def probe_mp4(path: Path) -> dict:
    """Opens the file with PyAV and decodes its first frame: proof that it is a playable H.264 MP4."""
    import av  # bundled with faster-whisper's dependencies

    try:
        with av.open(str(path)) as c:
            if c.format.name.split(",")[0] not in ("mov", "mp4"):
                raise RenderError(f"not an MP4 container ({c.format.name})")
            vs = c.streams.video
            if not vs:
                raise RenderError("no video stream")
            s = vs[0]
            next(c.decode(s))
            duration = float(c.duration / 1_000_000) if c.duration else float(s.duration * s.time_base) if s.duration else 0.0
            return {"codec": s.codec_context.name, "width": s.codec_context.width, "height": s.codec_context.height, "fps": float(s.average_rate or 0), "duration_ms": int(duration * 1000)}
    except RenderError:
        raise
    except Exception as exc:  # corrupt or unreadable output
        raise RenderError(f"video is not playable: {type(exc).__name__}") from exc


class ManimRenderer:
    def __init__(self, settings: ChemSettings, library: VideoLibrary) -> None:
        self.s = settings
        self.library = library
        self._queue: queue.Queue[str] = queue.Queue()
        self._worker: threading.Thread | None = None
        self._available: bool | None = None
        self._unavailable_reason: str | None = None
        self._lock = threading.Lock()
        self.last_render_ms: int | None = None

    # ── availability ──
    def available(self) -> bool:
        if not self.s.manim_enabled:
            self._unavailable_reason = "disabled"
            return False
        if self._available is None:
            py = self.s.manim_python_path
            if not py.exists():
                self._available, self._unavailable_reason = False, f"Manim environment not found ({py})"
            else:
                try:
                    r = subprocess.run([str(py), "-c", "import manim; print(manim.__version__)"], capture_output=True, text=True, timeout=60)
                    self._available = r.returncode == 0
                    self._unavailable_reason = None if self._available else "manim is not installed in the Manim environment"
                except (OSError, subprocess.TimeoutExpired) as exc:
                    self._available, self._unavailable_reason = False, f"Manim check failed: {type(exc).__name__}"
            if not self._available:
                log.info("manim rendering unavailable: %s", self._unavailable_reason)
        return bool(self._available)

    def status(self) -> dict:
        return {"enabled": self.s.manim_enabled, "available": self.available(), "reason": self._unavailable_reason, "queued": self._queue.qsize(), "lastRenderMs": self.last_render_ms}

    # ── queueing ──
    def request(self, t: Template, level: str) -> dict | None:
        """Queues a render of template `t` for `level` unless one exists or was attempted. Never blocks."""
        if t.manim_scene is None or not self.available():
            return None
        with self._lock:
            if self.library.pending(t.concept, level, t.version):
                return None
            entry = self.library.create(concept=t.concept, topic=t.topic, level=level, template=t.id, template_version=t.version)
            self._queue.put(entry["video_id"])
            if self._worker is None or not self._worker.is_alive():
                self._worker = threading.Thread(target=self._run, name="manim-renderer", daemon=True)
                self._worker.start()
        log.info("manim render queued: %s (%s, %s)", entry["video_id"], t.id, level)
        return entry

    def _run(self) -> None:
        while True:
            try:
                video_id = self._queue.get(timeout=30)
            except queue.Empty:
                return
            try:
                self.render(video_id)
            except Exception:  # never let one bad render stop the worker
                log.exception("manim render crashed: %s", video_id)

    # ── rendering ──
    def render(self, video_id: str) -> dict:
        entry = self.library.get(video_id)
        if entry is None:
            raise KeyError(video_id)
        t = TEMPLATES[entry["template"]]
        assert t.manim_scene is not None
        module, scene = t.manim_scene
        scene_file = SCENES_DIR / f"{module}.py"
        self.library.update(video_id, status="rendering", started_at=time.strftime("%Y-%m-%dT%H:%M:%S"))
        work = Path(tempfile.mkdtemp(prefix="chem-manim-"))
        cues_file = work / "cues.json"
        cmd = [
            "nice", "-n", "19", str(self.s.manim_python_path), "-m", "manim", "render", "--format", "mp4", "--disable_caching", "--progress_bar", "none",
            "-r", f"{self.s.manim_width},{self.s.manim_height}", "--fps", str(self.s.manim_fps),
            "--media_dir", str(work / "media"), "-o", video_id, str(scene_file), scene,
        ]
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(work), "CHEM_CUES_OUT": str(cues_file), "CHEM_LEVEL": entry["level"]}
        start = time.perf_counter()
        try:
            proc = subprocess.Popen(cmd, cwd=work, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
            try:
                out, _ = proc.communicate(timeout=self.s.manim_timeout_s)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.communicate()
                raise RenderError(f"render took longer than {self.s.manim_timeout_s} s")
            if proc.returncode != 0:
                raise RenderError(f"manim exited with {proc.returncode}: {(out or '').strip()[-300:]}")
            mp4s = sorted((work / "media").rglob(f"{video_id}.mp4"))
            if not mp4s:
                raise RenderError("manim finished without an MP4 file")
            info = probe_mp4(mp4s[0])
            cues = _read_cues(cues_file, t, info["duration_ms"])
            render_ms = int((time.perf_counter() - start) * 1000)
            self.last_render_ms = render_ms
            done = self.library.store_file(video_id, mp4s[0], cues=cues, render_ms=render_ms, **{k: info[k] for k in ("width", "height", "fps", "duration_ms", "codec")})
            log.info("manim render finished: %s in %d ms (%s)", video_id, render_ms, done["status"])
            return done
        except (RenderError, OSError) as exc:
            render_ms = int((time.perf_counter() - start) * 1000)
            log.warning("manim render failed: %s: %s", video_id, exc)
            return self.library.update(video_id, status="failed", error=str(exc)[:400], render_ms=render_ms)
        finally:
            shutil.rmtree(work, ignore_errors=True)


def _read_cues(path: Path, t: Template, duration_ms: int) -> list[dict]:
    """Step start/end times written by the scene; every template step must be present, in order."""
    try:
        raw = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise RenderError("the scene did not record its step times") from exc
    want = [s.id for s in t.steps]
    if [c.get("step") for c in raw] != want:
        raise RenderError(f"scene steps {[c.get('step') for c in raw]} do not match the template {want}")
    cues = []
    for i, c in enumerate(raw):
        start = int(c["start_ms"])
        end = int(raw[i + 1]["start_ms"]) if i + 1 < len(raw) else duration_ms
        if not 0 <= start < end <= duration_ms + 500:
            raise RenderError("scene step times are out of order")
        cues.append({"step": c["step"], "startMs": start, "endMs": min(end, duration_ms)})
    return cues
