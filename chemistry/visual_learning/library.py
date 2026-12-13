"""Local library of lesson videos (MP4) on this laptop, with metadata in video_metadata/videos.json.

- Files live under videos/<level>/<topic>/<concept>/<video_id>.mp4; tablets never see these paths, only a signed
  URL for a video ID that the backend resolves through this library.
- Each render is a new version with a new ID. Identical files (same SHA-256) are not stored twice.
- New videos start unverified. Only ready + verified videos are reused for students; a person approves them with
  scripts/review_video.py after checking the science.
- Writes are atomic (temporary file, then rename) and locked, so the AI service and the admin scripts can share it.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

VIDEO_ID = re.compile(r"^chem_\d{3,6}$")
STATUSES = ("queued", "rendering", "ready", "failed", "rejected")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


class VideoLibrary:
    def __init__(self, videos_dir: Path, metadata_path: Path) -> None:
        self.root = videos_dir
        self.meta = metadata_path
        self._lock = threading.RLock()

    # ── storage ──
    @contextmanager
    def _locked(self):
        self.meta.parent.mkdir(parents=True, exist_ok=True)
        with self._lock, open(self.meta.with_suffix(".lock"), "a+") as lf:
            fcntl.flock(lf, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lf, fcntl.LOCK_UN)

    def _read(self) -> dict:
        try:
            data = json.loads(self.meta.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("videos"), list):
                return data
        except FileNotFoundError:
            pass
        except (OSError, json.JSONDecodeError):
            raise
        return {"version": 1, "videos": []}

    def _write(self, data: dict) -> None:
        tmp = self.meta.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self.meta)

    def all(self) -> list[dict]:
        with self._locked():
            return self._read()["videos"]

    def get(self, video_id: str) -> dict | None:
        if not VIDEO_ID.match(video_id or ""):
            return None
        return next((v for v in self.all() if v["video_id"] == video_id), None)

    # ── lookup ──
    def lookup(self, concept: str, level: str, template_version: int) -> dict | None:
        """The newest ready, verified video of this concept, level and template version whose file is present."""
        best = None
        for v in self.all():
            if (v["concept"], v["level"], v.get("template_version")) != (concept, level, template_version):
                continue
            if v["status"] != "ready" or not v.get("verified"):
                continue
            p = self.resolve(v["video_id"], v)
            if p is None or p.stat().st_size != v.get("size_bytes"):
                continue
            if best is None or v["version"] > best["version"]:
                best = v
        return best

    def pending(self, concept: str, level: str, template_version: int) -> dict | None:
        """Any video already made or attempted for this key (queued, rendering, awaiting review, failed or rejected):
        the background renderer does not start another one. scripts/render_video.py can force a new render."""
        for v in reversed(self.all()):
            if (v["concept"], v["level"], v.get("template_version")) == (concept, level, template_version):
                return v
        return None

    def resolve(self, video_id: str, entry: dict | None = None) -> Path | None:
        """Absolute path of a video's file, only if it is a regular file inside the videos folder."""
        v = entry or self.get(video_id)
        if not v or not v.get("path"):
            return None
        root = self.root.resolve()
        p = (root / v["path"]).resolve()
        if root not in p.parents or p.suffix != ".mp4" or not p.is_file():
            return None
        return p

    # ── changes ──
    def create(self, *, concept: str, topic: str, level: str, template: str, template_version: int, status: str = "queued") -> dict:
        with self._locked():
            data = self._read()
            n = max((int(v["video_id"].split("_")[1]) for v in data["videos"]), default=0) + 1
            version = max((v["version"] for v in data["videos"] if (v["concept"], v["level"]) == (concept, level)), default=0) + 1
            entry = {
                "video_id": f"chem_{n:03d}",
                "topic": topic,
                "concept": concept,
                "level": level,
                "template": template,
                "template_version": template_version,
                "version": version,
                "format": "mp4",
                "verified": False,
                "status": status,
                "path": None,
                "created_at": _now(),
            }
            data["videos"].append(entry)
            self._write(data)
            return dict(entry)

    def update(self, video_id: str, **changes) -> dict:
        with self._locked():
            data = self._read()
            for v in data["videos"]:
                if v["video_id"] == video_id:
                    if "status" in changes and changes["status"] not in STATUSES:
                        raise ValueError(f"unknown status {changes['status']}")
                    v.update(changes)
                    self._write(data)
                    return dict(v)
        raise KeyError(video_id)

    def store_file(self, video_id: str, src: Path, **details) -> dict:
        """Moves a finished MP4 into the library (or reuses an identical stored file) and marks it ready."""
        digest = sha256(src)
        entry = self.get(video_id)
        if entry is None:
            raise KeyError(video_id)
        same = next((v for v in self.all() if v.get("sha256") == digest and v["video_id"] != video_id and v["status"] == "ready"), None)
        if same:
            src.unlink(missing_ok=True)
            return self.update(video_id, status="rejected", error=f"identical to {same['video_id']}", duplicate_of=same["video_id"])
        rel = Path(entry["level"]) / _slug(entry["topic"]) / entry["concept"] / f"{video_id}.mp4"
        dest = self.root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        os.replace(src, dest) if src.stat().st_dev == dest.parent.stat().st_dev else _copy(src, dest)
        return self.update(video_id, status="ready", path=str(rel), sha256=digest, size_bytes=dest.stat().st_size, finished_at=_now(), **details)

    def review(self, video_id: str, approve: bool, reviewer: str = "", note: str = "") -> dict:
        v = self.get(video_id)
        if v is None:
            raise KeyError(video_id)
        if approve and v["status"] != "ready":
            raise ValueError(f"{video_id} is {v['status']}, only ready videos can be approved")
        return self.update(video_id, verified=approve, status="ready" if approve else "rejected", reviewed_at=_now(), reviewer=reviewer[:80], review_note=note[:300])


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "other"


def _copy(src: Path, dest: Path) -> None:
    import shutil

    tmp = dest.with_suffix(".part")
    shutil.copyfile(src, tmp)
    os.replace(tmp, dest)
    src.unlink(missing_ok=True)
