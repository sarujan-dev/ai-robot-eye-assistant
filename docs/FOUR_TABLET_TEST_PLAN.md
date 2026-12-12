# Four-tablet test plan (hands-free)

## Automated (run on 2026-12-11, laptop i7-1355U on battery, CPU only)

`scripts/wake-e2e.mjs` drives real headless Firefox instances against the running HTTPS stack (`./start.sh`).
Only the microphone is simulated: each browser's `getUserMedia` returns a stream into which the script plays WAV
clips. Everything after the microphone is real (on-device wake-word WebAssembly, greeting, silence detection,
upload, Whisper, Claude Code CLI, Piper, playback). Wake-word clips are Piper English voices ("Hey Robot."),
questions are Piper English/Tamil plus one real human Tamil recording. Timings are measured by the page itself
(`window.__robotDiag`).

```
node scripts/wake-e2e.mjs single     <clipsDir> out.json   # 7 conversations on one tablet
node scripts/wake-e2e.mjs falsewake  <clipsDir> out.json   # speech without the wake word
node scripts/wake-e2e.mjs multi      <clipsDir> out.json 4 # 4 tablets say "Hey Robot" at once, 2 rounds
node scripts/wake-e2e.mjs disconnect <clipsDir> out.json   # needs a controller that stops/starts the stack
```

| Test | Result |
|---|---|
| Single tablet, 7 conversations (en, ta, real Tamil voice, talk-over-greeting, no question) | 6/6 answered, no-question case returned to waiting, all back to `waiting_wake` |
| Talking over the greeting (barge-in) | greeting stopped after 1.3 s, question recorded and answered |
| False activations, 5.5 min of en/ta/si speech (TTS + real people) through the live app | **0** |
| Four tablets at once, 2 rounds (ta, en, en, ta) | 8/8 answered, each tablet showed only its own conversation, all back to waiting |
| Server stopped while waiting | "Offline" shown; "Hey Robot" → "The assistant server is not reachable." immediately, back to waiting |
| Server restarted | tablet reconnected by itself, next question answered |
| Wake word detection on Piper English clips | 18/19 attempts (1 miss, detected on retry) |

### Measured times (16 answered conversations)

| Metric | Median | Range |
|---|---|---|
| Wake latency (end of "Hey Robot" → detection) | 0.56 s | 0.34–0.73 s |
| Speech-end latency (end of question → recording stops) | 1.31 s | 0.95–1.38 s (measured with the earlier 1.8 s silence window; now 2.0 s, measured 2.02–2.04 s in the browser test) |
| Speech recognition (Whisper) | 7.0 s | 5.6–8.4 s |
| Claude answer | 3.3 s | 2.7–5.5 s |
| Voice generation (Piper) | 2.6 s | 1.1–7.2 s |
| Total, one tablet (question end → robot speaks) | 11.8 s | 9.4–12.5 s |
| Total, four tablets at once | 39.6 s | 13.7–66.3 s |
| Queue wait, four tablets at once (one question at a time) | 22.4 s | 0.05–50.0 s |
| Wake-word engine load (cached) | 1.3–2.5 s | |
| Wake-word CPU, laptop Firefox | ≈10 % of one core | not yet measured on a tablet |

With one question at a time, the 4th tablet waits about 50 s. This is the owner's decision; `QUEUE_CONCURRENCY=4`
was measured earlier to work, at the cost of each answer being slower.

## Manual test with the real tablets (to do on site)

1. `./start.sh`; on each tablet open its pairing link from `./tablet.sh add tablet-N` and install the CA
   (docs/HTTPS / README). Select the language on each tablet.
2. Tap **Enable Voice Assistant** on each tablet. Check: microphone permission prompt, face changes from dim to
   blinking, "Say “Hey Robot”" shown, the cyan microphone indicator.
3. For each tablet, with real people: say "Hey Robot" 10 times from 1 m and 3 m, in quiet and with background
   talk. Record detections and misses. Then 30 minutes of normal conversation nearby without the wake word: count
   false activations (the wake time is in `window.__robotDiag` if a laptop browser is used for debugging).
4. Ask a question after the greeting on each tablet; ask while another tablet is answering; ask at the same time on
   all four. Check every tablet shows only its own question and answer and returns to waiting.
5. Lock one tablet's screen while waiting; unlock: it must say it paused and resume (or show Resume).
6. Stop the laptop's backend for 30 s: tablets show Offline; restart: they reconnect without a tap.
7. Note tablet CPU/battery after 1 hour of waiting (Android: battery settings; iPad: Settings → Battery).
8. Adjust `NEXT_PUBLIC_WAKE_THRESHOLD` (see WAKE_WORD_SETUP.md) if there are misses or false activations; rebuild.
