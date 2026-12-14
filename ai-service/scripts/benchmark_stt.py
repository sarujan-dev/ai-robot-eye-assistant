"""Speech-to-text benchmark on storage/eval (see fetch_eval_samples.py). Prints a summary and writes JSON.

    .venv/bin/python scripts/benchmark_stt.py [--model small] [--beam 1] [--threads 4] [--out results.json]

Two passes per clip:
  auto   : no language given; Whisper detection restricted to ta/en/si (what tablets on "Auto" get)
  hinted : the correct language is given (what tablets with a manual language selection get)
Timing excludes model loading and one warm-up run. All numbers are measured, not estimated.
"""

import argparse
import json
import re
import statistics
import sys
import time
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.audio.processor import AudioProcessor  # noqa: E402
from app.config.settings import get_settings  # noqa: E402
from app.stt.faster_whisper_stt import FasterWhisperSTT  # noqa: E402
from app.stt.hotwords import HOTWORDS  # noqa: E402

EVAL = Path(__file__).resolve().parents[2] / "storage" / "eval"


def normalise(text: str) -> str:
    text = unicodedata.normalize("NFC", text).lower()
    text = "".join(" " if unicodedata.category(c).startswith("P") else c for c in text)
    return re.sub(r"\s+", " ", text).strip()


def edit_distance(a: list[str] | str, b: list[str] | str) -> int:
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def rates(ref: str, hyp: str) -> tuple[float, float]:
    r, h = normalise(ref), normalise(hyp)
    cer = edit_distance(r.replace(" ", ""), h.replace(" ", "")) / max(1, len(r.replace(" ", "")))
    wer = edit_distance(r.split(), h.split()) / max(1, len(r.split()))
    return cer, wer


def p95(values: list[float]) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, int(round(0.95 * (len(s) - 1))))]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="small")
    ap.add_argument("--beam", type=int, default=1)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--out", default=None)
    ap.add_argument("--hotwords", action="store_true", help="give Whisper the suggested names (app/stt/hotwords.py)")
    ap.add_argument("--eval", default=str(EVAL), help="folder with manifest.json (default storage/eval)")
    ap.add_argument("--hinted-only", action="store_true", help="skip the auto-language pass (faster)")
    args = ap.parse_args()

    s = get_settings()
    model_dir = s.resolve(s.models_dir) / f"whisper-{args.model}"
    stt = FasterWhisperSTT(
        model_dir, device="cpu", compute_type="int8", cpu_threads=args.threads, beam_size=args.beam,
        confidence_threshold=s.language_confidence_threshold, fallback_language=s.fallback_language,
        hotwords=HOTWORDS if args.hotwords else None,
    )
    eval_dir = Path(args.eval)
    t0 = time.perf_counter()
    stt.load()
    if not stt.is_ready():
        sys.exit(f"model not ready: {stt.load_error}")
    load_ms = int((time.perf_counter() - t0) * 1000)

    proc = AudioProcessor(s.resolve(s.work_dir), s.max_audio_seconds)
    manifest = json.loads((eval_dir / "manifest.json").read_text(encoding="utf-8"))

    warm = proc.prepare((eval_dir / manifest[0]["file"]).read_bytes())
    stt.transcribe(warm.wav_path, None)
    warm.cleanup()

    rows = []
    for i, item in enumerate(manifest, 1):
        data = (eval_dir / item["file"]).read_bytes()
        row: dict[str, object] = {"lang": item["lang"], "file": item["file"], "reference": item["reference"]}
        for mode, hint in ((("hinted", item["lang"]),) if args.hinted_only else (("auto", None), ("hinted", item["lang"]))):
            prepared = proc.prepare(data)
            try:
                r = stt.transcribe(prepared.wav_path, hint)
                cer, wer = rates(item["reference"], r.text)
                row[mode] = {
                    "text": r.text, "language": r.language, "confidence": r.language_confidence, "source": r.language_source,
                    "candidates": r.language_candidates, "cer": round(cer, 4), "wer": round(wer, 4),
                    "preprocessMs": prepared.preprocess_ms, "detectMs": r.detect_ms, "transcribeMs": r.transcribe_ms,
                    "totalMs": prepared.preprocess_ms + r.detect_ms + r.transcribe_ms,
                }
                row["durationS"] = r.duration_s
            except Exception as exc:  # noqa: BLE001 - record failures as results
                row[mode] = {"error": f"{type(exc).__name__}: {exc}", "cer": 1.0, "wer": 1.0, "totalMs": 0}
            finally:
                prepared.cleanup()
        if args.hinted_only:
            row["auto"] = row["hinted"]  # one pass: the "auto" columns repeat the hinted result
        rows.append(row)
        a = row["auto"]
        print(f"[{i:2}/{len(manifest)}] {item['lang']} {row.get('durationS', 0):5.1f}s  auto={a.get('language', '?')}"  # type: ignore[union-attr]
              f"({a.get('confidence', 0):.2f}) cer={a['cer']:.2f}  {a['totalMs']} ms", flush=True)  # type: ignore[index]

    summary: dict[str, object] = {"hotwords": args.hotwords, "eval": str(eval_dir), "model": args.model, "beam": args.beam, "threads": args.threads, "loadMs": load_ms, "languages": {}}
    print(f"\nwhisper-{args.model} int8 CPU, beam={args.beam}, threads={args.threads}, hotwords={args.hotwords}, load {load_ms} ms\n")
    print(f"{'lang':4} {'n':>2} {'audio s':>8} {'lang ok':>8} {'fallback':>8} {'CER auto':>8} {'CER hint':>8} {'WER hint':>8} "
          f"{'mean ms':>8} {'p95 ms':>7} {'RTF':>5}")
    for lang in ("ta", "en", "si"):
        rs = [r for r in rows if r["lang"] == lang]
        if not rs:
            continue
        auto = [r["auto"] for r in rs]
        hint = [r["hinted"] for r in rs]
        times = [a["totalMs"] for a in auto]  # type: ignore[index]
        durations = [float(r.get("durationS", 0)) for r in rs]  # type: ignore[arg-type]
        stats = {
            "n": len(rs),
            "meanAudioS": round(statistics.mean(durations), 2),
            "languageAccuracy": round(sum(a.get("language") == lang for a in auto) / len(rs), 3),  # type: ignore[union-attr]
            "fallbackRate": round(sum(a.get("source") == "fallback" for a in auto) / len(rs), 3),  # type: ignore[union-attr]
            "cerAuto": round(statistics.mean(a["cer"] for a in auto), 3),  # type: ignore[index]
            "cerHinted": round(statistics.mean(h["cer"] for h in hint), 3),  # type: ignore[index]
            "werAuto": round(statistics.mean(a["wer"] for a in auto), 3),  # type: ignore[index]
            "werHinted": round(statistics.mean(h["wer"] for h in hint), 3),  # type: ignore[index]
            "meanMsAuto": round(statistics.mean(times)),
            "p95MsAuto": round(p95(times)),
            "rtfAuto": round(sum(times) / 1000 / max(0.001, sum(durations)), 3),
        }
        summary["languages"][lang] = stats  # type: ignore[index]
        print(f"{lang:4} {stats['n']:>2} {stats['meanAudioS']:>8} {stats['languageAccuracy']:>8.0%} {stats['fallbackRate']:>8.0%} "
              f"{stats['cerAuto']:>8.1%} {stats['cerHinted']:>8.1%} {stats['werHinted']:>8.1%} {stats['meanMsAuto']:>8} "
              f"{stats['p95MsAuto']:>7} {stats['rtfAuto']:>5}")
    all_times = [r["auto"]["totalMs"] for r in rows]  # type: ignore[index]
    summary["overall"] = {"meanMs": round(statistics.mean(all_times)), "p95Ms": round(p95(all_times))}
    print(f"\nall: mean {summary['overall']['meanMs']} ms, p95 {summary['overall']['p95Ms']} ms (auto mode)")  # type: ignore[index]

    if args.out:
        Path(args.out).write_text(json.dumps({"summary": summary, "rows": rows}, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"results: {args.out}")


if __name__ == "__main__":
    main()
