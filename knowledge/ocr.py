"""OCR for scanned PDFs (phone photos of printed pages): page images → text, cached next to the PDF.

RapidOCR (PaddleOCR models on ONNX Runtime, local, no network). Photos may be turned sideways, so each page is
tried at 0°, 90° and 270° on a small preview and read in full at the best angle. Text boxes are put back in reading
order (top to bottom; left column before right where the page has columns). The result is cached in
`<pdf>.pages.json` with the PDF's SHA-256, so a document is read once, not on every indexing run.
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np

_engine = None


def engine():
    global _engine
    if _engine is None:
        from rapidocr_onnxruntime import RapidOCR

        _engine = RapidOCR()
    return _engine


def _render(page, dpi: int) -> np.ndarray:
    pix = page.get_pixmap(dpi=dpi)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
    return np.ascontiguousarray(img[:, :, :3][:, :, ::-1])  # RGB → BGR (OpenCV order)


def _score(result) -> float:
    return sum(len(text) * conf for _box, text, conf in result or [])


def _ordered_lines(result, width: int) -> list[str]:
    """Boxes → lines in reading order. Two-column pages: everything in the left half first."""
    items = []
    for box, text, conf in result or []:
        if conf < 0.5 or not text.strip():
            continue
        xs = [p[0] for p in box]
        ys = [p[1] for p in box]
        items.append((min(xs), max(xs), min(ys), max(ys), text.strip()))
    if not items:
        return []
    mid = width / 2
    spans_both = sum(1 for x0, x1, *_ in items if x0 < mid * 0.9 and x1 > mid * 1.1)
    two_cols = spans_both < len(items) * 0.15 and any(x1 < mid for _, x1, *_ in items) and any(x0 > mid for x0, *_ in items)
    def key(it):
        col = 0 if not two_cols or (it[0] + it[1]) / 2 < mid else 1
        return (col, round(it[2] / 12), it[0])
    items.sort(key=key)
    lines, cur, cur_y = [], [], None
    for it in items:
        if cur and cur_y is not None and abs(it[2] - cur_y) > 12:
            lines.append(" ".join(cur))
            cur = []
        cur.append(it[4])
        cur_y = it[2]
    if cur:
        lines.append(" ".join(cur))
    return lines


def ocr_pdf(pdf: Path, sha256: str, log=print) -> dict:
    import pymupdf

    cache = pdf.with_name(pdf.name + ".pages.json")
    if cache.exists():
        data = json.loads(cache.read_text(encoding="utf-8"))
        if data.get("sha256") == sha256:
            return data
    from knowledge.textfix import fix_spacing

    doc = pymupdf.open(pdf)
    ocr = engine()
    pages = []
    t0 = time.perf_counter()
    last_rot: int | None = None
    for i, page in enumerate(doc, start=1):
        base = _render(page, 110)
        tried: dict[int, tuple] = {}

        def read(rot: int):
            if rot not in tried:
                img = np.ascontiguousarray(np.rot90(base, k=rot // 90)) if rot else base
                res, _ = ocr(img)
                confs = [c for _b, _t, c in res or []]
                tried[rot] = (res, img.shape[1], float(np.mean(confs)) if confs else 0.0, _score(res))
            return tried[rot]

        # Pages of one scan are usually turned the same way: try the previous page's angle first and accept it
        # when the text reads confidently; otherwise read the page at every angle and keep the best.
        rot = last_rot if last_rot is not None else 90
        res, width, conf, score = read(rot)
        if conf < 0.88 or score < 40:
            rot = max((0, 90, 270), key=lambda r: read(r)[3])
            res, width, conf, score = read(rot)
        last_rot = rot
        raw = "\n".join(_ordered_lines(res, width))
        pages.append({"page": i, "rotation": rot, "text": fix_spacing(raw), "raw": raw, "boxes": len(res or []), "meanConfidence": round(conf, 3)})
        log(f"  OCR {pdf.name} page {i}/{len(doc)}: rotated {rot}°, confidence {conf:.2f}, {len(raw)} characters")
    data = {"sha256": sha256, "engine": "rapidocr_onnxruntime", "seconds": round(time.perf_counter() - t0, 1), "pages": pages}
    tmp = cache.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(cache)
    return data
