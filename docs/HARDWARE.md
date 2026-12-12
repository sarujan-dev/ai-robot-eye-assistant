# Hardware and compatibility (Phase 0 — 2026-12-11)

## Detected

| Item | Value |
|---|---|
| OS | Ubuntu 26.04.1 LTS, kernel 7.0.0-30 |
| CPU | Intel Core i7-1355U (2P + 8E cores, 12 threads, AVX2), 15 W class |
| RAM | 14 GiB total, about 9.5 GiB available at inspection |
| GPU | Intel Iris Xe (integrated). **No NVIDIA GPU, no CUDA.** |
| Disk | 430 GB free |
| Network | Wi-Fi `wlp3s0`, 192.168.1.47/24. IPv6 unreachable; internet throughput was slow during setup. |
| Node / npm | v22.22.1 / 11.x (user-installed in `~/.local`; system npm 9.2.0 had lockfile bugs) |
| Python | System 3.14.4 (no pip/venv). Service uses 3.12 via `uv`. |
| FFmpeg | Must be installed: `sudo apt install ffmpeg` |
| Claude Code | 2.1.337, logged in with a claude.ai subscription |

Re-check at any time with `scripts/check-prereqs.sh`.

## Recommendations

- **STT:** faster-whisper `small`, `device=cpu`, `compute_type=int8`, 4 threads; `base` as fallback.
- **TTS:** Piper for English; MMS-TTS (VITS) for Tamil and Sinhala (non-commercial licence).
- **Estimated resident memory:** Whisper small int8 ≈ 0.5–1 GB, Piper ≈ 0.1 GB, each MMS voice ≈ 0.2–0.5 GB
  (plus PyTorch). These are estimates, to be measured in Phases 4 and 6.
- **Operation:** keep the laptop on mains power with the performance power profile. U-series
  CPUs slow down under sustained load and on battery.

## Known limitations

- Whisper's Sinhala accuracy is weak at every model size. This is measured in Phase 4.
- Requests are processed one at a time. With four tablets, later requests wait in the queue.
- No latency figures exist yet. All timings are measured, never estimated, in later phases.

## Measured results (2026-12-11, i7-1355U, CPU only, on mains power)

### Speech to text: Whisper `small`, int8, beam 1, 4 threads

36 evaluation clips (12 per language: FLEURS for ta/en, OpenSLR 52 for si), automatic language detection.
Time is processing time per clip, after the model is loaded.

| Language | Language detected correctly | CER | WER | Mean | p95 |
|---|---|---|---|---|---|
| English | 100% | 4.4% | 9.0% | 5.0 s | 5.2 s |
| Tamil | 100% | 30.2% (24.3% with the language given) | 70.5% | 9.5 s | 16.1 s |
| Sinhala | 92% | 123% (unusable: repetition loops) | 120% | 7.8 s | 8.9 s |

- Whisper's default temperature fallback (up to 6 retries) took some clips to 27–54 s; it is limited to one
  retry plus a token cap proportional to audio length. The worst Tamil clip went from 48 s to 14.6 s.
- 4 CPU threads were faster than 6 or 8 on this CPU.
- Choosing the language on the tablet skips detection (about 1.9 s).
- Tamil WER is inflated by long agglutinative words; CER is the fairer measure.
- **Open:** Sinhala needs a different model (Whisper medium downloaded, not yet measured; MMS-1B-all has no
  Sinhala adapter; Sinhala fine-tuned Whisper models need an evaluation set they were not trained on).

### Answers: Claude Code CLI (locked down), 30 questions, 10 per language

Wall-clock time per answer, including CLI process start-up. All 30 answers per model were in the requested
language and script.

| Model | Mean | p95 | Max | Errors |
|---|---|---|---|---|
| Sonnet (default) | 2.6 s | 3.0 s | 3.3 s | 0 |
| Haiku | 3.5 s | 5.0 s | 5.5 s | 0 |

### End to end in the browser (Phase 5, text-only answers)

From upload to answer on screen: English 7.3 s (STT 4.3 s + answer 2.7 s), Tamil 9.1 s (STT 4.9 s + answer
4.0 s). Recording time (speech plus 1.8 s of silence) comes before this.

### Voice output: Piper (Phase 6)

Voices (in `models/piper`): `en_US-joe-medium` (CC0), `ta_IN-google-medium` and `si_LK-google-medium`
(CC BY-SA 4.0, Google / OpenSLR 65 and 30: attribution required). Engine: `piper-tts` 1.9.0, GPL-3.0
(fine for running locally; distributing the software would carry GPL obligations). MMS-TTS was not needed:
it is CC BY-NC, and no Sinhala MMS-TTS model is published.

The 30 Sonnet answers from the answer benchmark, spoken by Piper after warm-up. "Round trip" = Whisper
transcribes the speech back with the language given; a proxy for intelligibility, bounded by Whisper's own accuracy.

| Language | Synthesis mean | p95 | Speech length mean | Round-trip CER (median) |
|---|---|---|---|---|
| English | 0.39 s | 0.62 s | 10.4 s | 3.7% |
| Tamil | 0.57 s | 0.76 s | 12.5 s | 11.1% |
| Sinhala | 0.46 s | 0.72 s | 10.4 s | 84% (Whisper cannot read Sinhala; not a voice measurement) |

- Each voice is warmed up at start-up (about 1 s each); without it the first answer took 2.2 s to synthesize.
- Responses are 16-bit WAV at 22.05 kHz (about 45 KB per second of speech), served through signed URLs.
- If synthesis fails the answer is still delivered as text (logged as a warning).
- **Open:** Tamil and Sinhala voice quality needs a native-speaker listening check.

### End to end in the browser with voice (Phase 6)

Upload to answer audio stored: English 9.2 s (STT 4.2 + answer 2.6 + voice 2.2 before warm-up),
Tamil 11.5 s (STT 6.6 + answer 3.7 + voice 1.0). Speaking then starts about 0.2–1 s later.

### Four tablets at once (Phase 8)

`backend/scripts/load-test.ts` against the running system (real Whisper, Claude, Piper): 4 simulated tablets,
each with its own session and Socket.IO connection, uploading real recordings (17 English/Tamil clips ≤ 12 s,
mean 8.7 s). Burst mode: all 4 ask at the same moment, 8 rounds = 32 questions per configuration.
"Wait" = from upload to answer audio ready (recording time not included).

| Configuration | Mean | p95 | Worst | 1st in burst | 4th in burst |
|---|---|---|---|---|---|
| One request at a time | 21.5 s | 37.8 s | 39.1 s | 8.7 s | 34.6 s |
| 4 in progress, STT one at a time (Claude overlaps) | 18.7 s | 27.7 s | 32.3 s | 9.6 s | 27.3 s |
| **4 in progress, 2 transcriptions in parallel (default)** | **16.4 s** | **22.3 s** | **24.1 s** | 13.0 s | 20.2 s |
| Single tablet alone, default settings | 9.1 s | 13.1 s | 13.1 s | – | – |

All runs: 32/32 answered, 32/32 answer audio playable, no tablet received another tablet's events,
cross-tablet status reads refused (404).

- Why 2 parallel transcriptions: on this CPU, 8 clips took 23.0 s one at a time (4 threads), 18.6 s two at a
  time (4 threads each), 16.2 s four at a time (2 threads each, but 7.7 s per clip even for a lone visitor).
- Settings: `QUEUE_CONCURRENCY=4`, `STT_PARALLEL=2` (backend) = `AI_WHISPER_WORKERS=2` (AI service).
- Four real browsers (headless Firefox, each paired as its own tablet) completed correctly in parallel, each
  showing and speaking only its own answer. Their timings are not representative: the four browsers ran on the
  laptop itself and starved Whisper of CPU (load average 10.9; STT 12–20 s instead of 5 s).
- Not tested yet: real tablets over Wi-Fi (needs HTTPS, Phase 10).

### Speech-recognition optimization: one encoder pass (Phase 9)

Language detection used to encode the audio's first 30-second window, then transcription encoded it again.
`FasterWhisperSTT` now reproduces transcribe()'s first window exactly (same speech filtering, same frame
slicing), encodes it once, detects the language from it, and hands the stored result to the encoder when
transcription asks for that identical window (any other window is encoded normally). A/B on all 36 clips,
same session, run back to back (laptop on battery, so both columns are slower than the mains-power figures above):

| Language | Before | After | Faster |
|---|---|---|---|
| English | 8.9 s | 5.2 s | 42% |
| Tamil | 16.9 s | 13.1 s | 22% |
| Sinhala | 13.9 s | 10.1 s | 27% |
| Median, all clips | 10.7 s | 6.6 s | 39% |

- Stored encoding reused on 36/36 clips; detected language identical on 36/36.
- Transcript identical on 26/36. The 10 differences (8 Sinhala, 2 long Tamil) are clips where Whisper falls
  back to a sampled retry: the OLD method also gives different text when run twice on them (checked on 3).
  All 12 English transcripts were identical.
- Only affects automatic language detection; a language chosen on the tablet skips detection anyway.

### Final end-to-end benchmark (Phase 9, after all optimizations; laptop ON BATTERY)

`backend/scripts/load-test.ts`, real recordings (English/Tamil ≤ 12 s), real Whisper + Claude + Piper.
Time = upload to answer audio ready. Run on battery power (discharging throughout), so the CPU was slower than
on mains; re-run on mains for definitive figures.

| Scenario | Questions | Answered | Mean | p50 | p95 | Max |
|---|---|---|---|---|---|---|
| One tablet | 32 | 32 | 10.2 s | 9.7 s | 13.1 s | 13.4 s |
| Four tablets, all asking at once | 32 | 32 | 17.2 s | 16.6 s | 23.9 s | 26.0 s |

One tablet, by stage: speech-to-text 5.7 s mean (p95 6.8), Claude 3.5 s (p95 5.3), voice 1.0 s (p95 1.6).
All 64 answers' audio played; no tablet received another tablet's events.
Comparison with the Phase 8 run (on mains, before the encoder optimization): four tablets 16.4 / 22.3 / 24.1 s
(mean / p95 / max). The two runs differ in both code and power state, so the optimization's effect on this
scenario cannot be separated from the battery slowdown; the controlled A/B above is the reliable measurement.
