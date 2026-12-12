# Wake word ("Hey Robot") — setup and evaluation

Status: **Phase W2 (technology evaluation) complete.** Not yet integrated into the tablet app.

## Engine

| | |
|---|---|
| Library | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) v2.0.4, keyword spotting, official WebAssembly build (`wasm/kws`), Apache-2.0 |
| Model | `sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01` (Apache-2.0 per its model card; trained on GigaSpeech XL English) — int8 encoder, fp32 decoder, int8 joiner |
| Keyword | `▁HE Y ▁RO B O T @HEY_ROBOT` (made with the model's own `bpe.model`; open vocabulary, **no training**) |
| Runs | entirely in the tablet browser; no audio leaves the tablet while waiting for the wake word |
| Size per tablet | engine 13.2 MB + model 6.0 MB, downloaded once, then cached |

Note: the archive's `-mobile` variant crashes the WebAssembly engine at the first decode step; the files from the full
archive work (verified).

## Building the browser engine (done once, on the laptop)

Tools live in `~/build-tools` (user-local, no root): sherpa-onnx source (67 MB), Emscripten **4.0.23** (1.7 GB;
7.0.5 fails to compile a dependency), cmake + ninja in a private Python venv (90 MB).

```bash
cd ~/build-tools/sherpa-onnx
cp <model>/encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx wasm/kws/assets/encoder-epoch-12-avg-2-chunk-16-left-64.onnx
cp <model>/decoder-epoch-12-avg-2-chunk-16-left-64.onnx      wasm/kws/assets/
cp <model>/joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx  wasm/kws/assets/joiner-epoch-12-avg-2-chunk-16-left-64.onnx
cp <model>/tokens.txt wasm/kws/assets/
source ~/build-tools/emsdk/emsdk_env.sh; export PATH=~/build-tools/cmake-venv/bin:$PATH
# same cmake flags as build-wasm-simd-kws.sh, with -G Ninja; then cmake --build . && cmake --install .
```

Output: `build-wasm-simd-kws/install/bin/wasm/sherpa-onnx-wasm-kws-main.{js,wasm,data}` + `sherpa-onnx-kws.js`.

## Evaluation (measured 2026-12-11, laptop on battery)

Tools: `scripts/wakeword/` (`make_kws_data.py` builds the test set; `kws-sweep.cjs` runs the engine in Node;
`browser-test.html` + `run-browser-kws.mjs` run the official browser build in headless Firefox).

Test set — all positives are **synthetic** (Piper voices), so these are not real-user accuracy figures:
- 504 positive clips: "Hey Robot" by the English voice (Latin text) and the Tamil / Sinhala voices (native script,
  ஹே ரோபோ / හේ රොබෝ), 4 speeds × 3 voice-variation settings × pitch shifts × {clean, white noise 15 dB SNR,
  background speech 10 dB SNR}; half are followed by a question.
- 13.6 minutes of non-wake audio: 46 sound-alike phrases ("Hey Robert", "Hey Rob", "A robot", "Rowboat", …),
  continuous speech in en/ta/si that mentions robots, and the 36 real human recordings from `storage/eval`.

Results (threshold 0.20, boost 1.5 — chosen setting). **Firefox (official browser build) and Node gave identical
results on all 593 files.**

| | Result |
|---|---|
| Detection, English voice | **86.1 %** (clean 93 %, white noise 89 %, background speech 76 %) |
| Detection, Tamil voice / Sinhala voice (native-script approximation) | **1.4 % / 2.8 %** |
| False activations | **0** in 13.6 min (0 sound-alikes triggered). Too little audio for a per-hour rate: the 95 % upper bound is ~13 per hour. |
| Latency (end of "robot" → detected) | p50 0.45 s, p95 0.62 s |
| CPU (laptop i7-1355U, Firefox) | 6.6 % of one core. **Tablet CPU not yet measured.** |

Sensitivity sweep (Node engine): lowering the threshold to 0.05–0.15 and raising the boost to 2–2.5, with or
without an extra "hey robo" variant, raised English to at most 88 % and Tamil/Sinhala to at most 4–8 %, while
causing false activations on "Hey Rob", "Hey Robert", "Hey Rebecca" and "Okay, Rob, bye".

### What this does and does not show

- ✅ Custom keyword spotting for "Hey Robot" works in the actual browser WebAssembly build.
- ✅ No false wakes on sound-alikes or speech at the chosen setting (small sample).
- ❌ Not shown: accuracy for **real people**, especially Tamil- and Sinhala-accented English. The Tamil/Sinhala
  synthetic voices pronounce the phrase as native words ("hē rōpō"), which the English model does not accept;
  whether real speakers are affected must be measured with real recordings.
- ❌ Not shown: tablet CPU/battery use, and false activations over hours of real room audio.

## Configuration (planned)

`threshold` (default 0.20; lower = more sensitive, more false wakes) and `boost` (default 1.5) will be settings,
as will the phrase itself (any English words in the model's vocabulary; changing it needs no training).

## Configuration (rebuild the app after changing: `./start.sh --rebuild`)

Set in `frontend/.env.local` (or the environment of the build):

| Variable | Default | Meaning |
|---|---|---|
| `NEXT_PUBLIC_WAKE_PHRASE` | `Hey Robot` | Phrase shown on screen |
| `NEXT_PUBLIC_WAKE_KEYWORDS` | `▁HE Y ▁RO B O T @HEY_ROBOT` | Tokens the detector listens for (see above to make new ones) |
| `NEXT_PUBLIC_WAKE_THRESHOLD` | `0.2` | Lower = more sensitive (more false wakes), higher = stricter |
| `NEXT_PUBLIC_WAKE_BOOST` | `1.5` | Keyword boosting score |
| `NEXT_PUBLIC_BARGE_IN_LEVEL` / `_MS` | `0.03` / `250` | Talking over the greeting: level and duration that stop it |
| `NEXT_PUBLIC_ERROR_HOLD_MS` | `6000` | How long errors and notices stay before waiting again |

Silence detection (end of question) uses the settings in docs/VOICE_STATE_MACHINE.md ("Automatic stop").
`QUEUE_CONCURRENCY` (root `.env`) is `1`: one question at a time across all tablets.

The engine files are not in the repository: after a fresh checkout run `scripts/wakeword/install-kws-assets.sh`
(`./start.sh` refuses to start without them).

## Testing

`scripts/wake-e2e.mjs` (see `docs/FOUR_TABLET_TEST_PLAN.md`) runs the whole hands-free loop in real browsers.
