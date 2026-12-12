"""TTS benchmark: synthesis time per answer, plus a round-trip intelligibility check.

Each answer is spoken by Piper, then transcribed back by Whisper (language given) and compared with the
original text (CER). This is a proxy, not a listening test: it is limited by Whisper's own accuracy, which
is poor for Sinhala, so Sinhala round-trip numbers mostly measure Whisper.

    .venv/bin/python scripts/benchmark_tts.py <answers.json> [--out results.json]
answers.json: [{"lang": "en", "answer": "..."}, ...]  (e.g. rows from the backend's benchmark-llm output)
"""

import argparse
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config.settings import get_settings  # noqa: E402
from app.stt.faster_whisper_stt import FasterWhisperSTT  # noqa: E402
from app.tts.piper_tts import PiperTTS  # noqa: E402
from scripts.benchmark_stt import rates  # noqa: E402


def pct(xs: list[float], p: float) -> float:
    s = sorted(xs)
    return s[min(len(s) - 1, max(0, int(round(p / 100 * len(s) + 0.5)) - 1))]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("answers")
    ap.add_argument("--out")
    a = ap.parse_args()
    rows = [r for r in json.load(open(a.answers)) if r.get("answer")]
    s = get_settings()
    tts = PiperTTS(s.piper_voices)
    tts.load()
    stt = FasterWhisperSTT(s.whisper_model_dir, device="cpu", compute_type="int8", cpu_threads=4, beam_size=1,
                           confidence_threshold=0.6, fallback_language="en")
    stt.load()
    results = []
    with tempfile.TemporaryDirectory() as tmp:
        for i, r in enumerate(rows):
            speech = tts.synthesize(r["answer"], r["lang"])
            wav = Path(tmp) / "a.wav"
            # Whisper reads 16 kHz mono; let FFmpeg resample via the same processor the service uses.
            from app.audio.processor import AudioProcessor
            prepared = AudioProcessor(Path(tmp), 120).prepare(speech.wav)
            try:
                heard = stt.transcribe(prepared.wav_path, r["lang"]).text
            except Exception as exc:  # no_speech etc.
                heard = f"<{type(exc).__name__}>"
            finally:
                prepared.cleanup()
            wav.unlink(missing_ok=True)
            e = rates(r["answer"], heard)[0]
            results.append({"lang": r["lang"], "synthMs": speech.synth_ms, "audioMs": speech.duration_ms, "roundTripCer": e,
                            "answer": r["answer"], "heard": heard})
            print(f"[{i+1:2}/{len(rows)}] {r['lang']} synth {speech.synth_ms:4} ms for {speech.duration_ms/1000:4.1f} s  round-trip CER {e:.2f}")
    print("\nlang  n  synth mean  synth p95  speech s mean  round-trip CER (median)")
    for lang in ("en", "ta", "si"):
        rs = [x for x in results if x["lang"] == lang]
        if not rs:
            continue
        sm = [x["synthMs"] for x in rs]
        cers = sorted(x["roundTripCer"] for x in rs)
        print(f"{lang}   {len(rs):2}  {sum(sm)/len(sm):7.0f} ms {pct(sm, 95):7.0f} ms  {sum(x['audioMs'] for x in rs)/len(rs)/1000:10.1f}     {cers[len(cers)//2]:.1%}")
    if a.out:
        Path(a.out).write_text(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
