"""Fetches a small speech evaluation set with reference transcripts.

- Tamil, English: Google FLEURS (CC-BY 4.0), read Wikipedia sentences.
- Sinhala: OpenSLR 52 (Google, CC-BY-SA 4.0), crowd-sourced phone recordings of short phrases.
  FLEURS has no Sinhala.

Archives are streamed and reading stops after N clips, so only a few MB are downloaded.
Downloaded files are untrusted: only plain basenames with an audio extension are written,
into storage/eval/<lang>/.

    .venv/bin/python -I scripts/fetch_eval_samples.py [clips_per_language]
"""

import csv
import io
import json
import struct
import sys
import tarfile
import urllib.request
from pathlib import Path

BASE = "https://huggingface.co/datasets/google/fleurs/resolve/main/data"
CONFIGS = {"ta": "ta_in", "en": "en_us"}
SLR52 = "https://www.openslr.org/resources/52"
OUT = Path(__file__).resolve().parents[2] / "storage" / "eval"
UA = {"User-Agent": "robot-eye-eval/1.0"}


def fetch(url: str, timeout: int = 120):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout)


def transcripts(cfg: str) -> dict[str, str]:
    """file name -> raw transcription"""
    with fetch(f"{BASE}/{cfg}/test.tsv") as r:
        text = r.read().decode("utf-8")
    out: dict[str, str] = {}
    for row in csv.reader(io.StringIO(text), delimiter="\t", quoting=csv.QUOTE_NONE):
        if len(row) >= 3:
            out[row[1]] = row[2]
    return out


def sinhala_slr52(n: int, dest: Path) -> list[dict[str, str]]:
    """Reads OpenSLR 52 zip entries sequentially (stored, sizes in local headers) and stops after n clips."""
    with fetch(f"{SLR52}/utt_spk_text.tsv") as r:
        refs = {}
        for line in r.read().decode("utf-8").splitlines():
            parts = line.split("\t")
            if len(parts) == 3:
                refs[parts[0]] = parts[2]
    dest.mkdir(parents=True, exist_ok=True)
    out: list[dict[str, str]] = []
    with fetch(f"{SLR52}/asr_sinhala_0.zip", timeout=300) as resp:
        while len(out) < n:
            header = resp.read(30)
            if len(header) < 30 or struct.unpack("<I", header[:4])[0] != 0x04034B50:
                break  # end of local entries
            _, _, flag, method, _, _, _, csize, _, name_len, extra_len = struct.unpack("<IHHHHHIIIHH", header)
            name = resp.read(name_len).decode("utf-8", "replace")
            resp.read(extra_len)
            if flag & 0x08:
                raise RuntimeError("zip uses data descriptors; cannot stream")
            data = resp.read(csize)
            base = Path(name).name
            utt = base.rsplit(".", 1)[0]
            if method != 0 or not base.endswith(".flac") or base.startswith(".") or utt not in refs:
                continue
            if len(refs[utt].split()) < 3:
                continue  # prefer phrases of 3+ words: single words make error rates meaningless
            (dest / base).write_bytes(data)
            out.append({"lang": "si", "file": f"si/{base}", "reference": refs[utt]})
    return out


def main() -> None:
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 12
    manifest = []
    for lang, cfg in CONFIGS.items():
        refs = transcripts(cfg)
        dest = OUT / lang
        dest.mkdir(parents=True, exist_ok=True)
        got = 0
        with fetch(f"{BASE}/{cfg}/audio/test.tar.gz", timeout=300) as resp:
            with tarfile.open(fileobj=resp, mode="r|gz") as tar:
                for member in tar:
                    name = Path(member.name).name
                    if not member.isfile() or not name.endswith(".wav") or "/" in name or name.startswith("."):
                        continue
                    if name not in refs or member.size > 5 * 1024 * 1024:
                        continue
                    data = tar.extractfile(member).read()  # type: ignore[union-attr]
                    (dest / name).write_bytes(data)
                    manifest.append({"lang": lang, "file": f"{lang}/{name}", "reference": refs[name]})
                    got += 1
                    if got >= n:
                        break
        print(f"{lang}: {got} clips")
    si = sinhala_slr52(n, OUT / "si")
    manifest.extend(si)
    print(f"si: {len(si)} clips")
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"manifest: {OUT / 'manifest.json'} ({len(manifest)} clips)")


if __name__ == "__main__":
    main()
