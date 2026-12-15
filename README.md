# Robot Eye Assistant

A multilingual (Tamil · English · Sinhala) voice assistant with a robotic-eye interface.
Four tablets on the local network talk to one laptop, which handles speech recognition (faster-whisper),
answers (the locked-down Claude Code CLI) and speech (Piper), and serves the tablet app over HTTPS.

> **Status: all 10 phases complete.** A tablet records a question, Whisper transcribes it, Claude answers in the
> same language using that tablet's own conversation history, and Piper speaks the answer. Four tablets asking at
> once all get answers (measured). Tapping the microphone while it speaks interrupts it.
> **Current mode: speak button (wake word turned off, 2026-12-11).** "Hey Robot" did not recognise the owner's voice
> reliably (see `docs/KNOWN_LIMITATIONS.md`), so tablets use one tap per question. To turn hands-free back on, build
> with `NEXT_PUBLIC_WAKE_WORD=on` (e.g. in `frontend/.env.local`) and run `./start.sh --rebuild`.
> **Hands-free (phases W1–W10):** tap **Enable Voice Assistant** once, then say **"Hey Robot"**: the robot face
> greets you in the tablet's language, listens to the question, stops by itself when you stop talking, answers and
> goes back to waiting. The wake word is detected on the tablet (sherpa-onnx WebAssembly); no audio leaves the
> tablet until a question is recorded. See `docs/WAKE_WORD_WORKFLOW.md`, `docs/KNOWN_LIMITATIONS.md`.
> **Known limitation:** English and Tamil speech recognition work; **Sinhala speech recognition is not yet
> usable** with Whisper small (Sinhala answers and voice work). Measured timings: `docs/HARDWARE.md`.

## Run it (on the laptop)

```bash
./start.sh              # builds if needed, starts everything, prints the tablet addresses
./tablet.sh add tablet-1
```

Then on each tablet (same Wi-Fi): open the **setup page** `http://<laptop-ip>:4080` once to install the
laptop's certificate, then open the **pairing link** printed by `./tablet.sh`. Full guide, including first-time
installation, certificates and running at boot: **`docs/DEPLOYMENT.md`**.

## Layout

```
frontend/     Next.js + React + Tailwind — robot-eye UI (tablets)
backend/      Node.js + Express + Socket.IO + Prisma/SQLite — sessions, queue, Claude adapter
ai-service/   Python 3.12 + FastAPI — FFmpeg, faster-whisper, TTS (localhost only)
storage/      temporary audio (git-ignored)
scripts/      make-certs.sh, check-prereqs.sh, dev.sh, test and demo scripts
certs/        local CA + HTTPS certificate (git-ignored; made by make-certs.sh)
start.sh      one-command start (production, HTTPS)
tablet.sh     add / list / rotate / disable tablets
docs/         DEPLOYMENT, ARCHITECTURE, PIPELINE, API, HARDWARE, TROUBLESHOOTING, WEB_SEARCH, ANDROID_KIOSK
chemistry/    chemistry knowledge base: documents, index, calculation tools, scripts (chemistry/README.md)
```

## Development

```bash
export PATH="$HOME/.local/bin:$PATH"      # npm 11 and uv live here
scripts/check-prereqs.sh                   # verify the machine
cp .env.example .env                       # then edit as needed
(cd frontend && npm install)
(cd backend && npm install && npm run db:migrate)
(cd ai-service && uv venv --python 3.12 .venv && uv pip install --python .venv -r requirements.txt)
scripts/dev.sh                             # starts all three services
```

## Pairing tablets

```bash
./tablet.sh add tablet-1      # prints a one-time pairing link
./tablet.sh list
./tablet.sh rotate tablet-1   # new secret; old one and its session stop working
./tablet.sh disable tablet-1  # lost or stolen tablet
```

Open the printed link once on the tablet. The secret travels in the `#fragment`, which is never sent to a
server, and is then stored on the tablet. Links point at `https://<laptop-ip>:4443`; set `FRONTEND_URL` to override (e.g. `http://localhost:3000` in development).

Tests: `(cd frontend && npm test)` · `(cd backend && npm test)` · `(cd ai-service && .venv/bin/python -m pytest)`

Browser end-to-end smoke test (backend and frontend running): `node scripts/e2e-smoke.mjs "<pairing link>"`.
It uses Firefox's fake microphone, so recording and upload are real.

## UI development tools (development only)

- `http://localhost:3000/?sim` runs a **simulator** instead of the backend. It emits the real event
  sequence, labels its text `[SIMULATED]`, and plays your own recording back as the "answer".
  A **DEV SIMULATION** panel chooses success, queued or error, and can force any eye state.
- `?sim&state=thinking` forces a state on load.
- `node scripts/ui-screenshots.mjs [outDir]` screenshots every state in landscape and portrait, in all
  three languages, using the installed Firefox (the dev server must be running).
- Production builds contain none of this code. The build is checked for simulator strings.

## Phases

| Phase | Scope | Status |
|---|---|---|
| 0 | Environment inspection | ✅ done (docs/HARDWARE.md) |
| 1 | Architecture and project setup | ✅ done |
| 2 | Robot-eye frontend | ✅ done |
| 3 | Backend, tablet sessions, SQLite | ✅ done |
| 4 | Speech-to-text (faster-whisper) | ✅ done for English and Tamil; ⚠️ Sinhala not usable yet |
| 5 | Claude Code CLI integration | ✅ done |
| 6 | Text-to-speech (Piper, all three languages) | ✅ done |
| 7 | Full integration | ✅ done |
| 8 | Four-tablet support and queue | ✅ done (load-tested, see docs/HARDWARE.md) |
| 9 | Testing and optimization | ✅ done |
| 10 | Deployment (HTTPS on the LAN) and documentation | ✅ done |
| W1 | Hands-free design | ✅ done |
| W2 | Wake-word engine verified in the browser (sherpa-onnx WASM, custom "Hey Robot") | ✅ done (docs/WAKE_WORD_SETUP.md) |
| W3 | Greeting in the tablet's language (backend, cached) | ✅ done |
| W4 | Hands-free state machine and controller | ✅ done (docs/VOICE_STATE_MACHINE.md) |
| W5 | Robot face: two eyes, one mouth | ✅ done |
| W6 | Hands-free controls, pause/resume, fallback | ✅ done |
| W7 | Single-tablet end-to-end test | ✅ done (real browser, simulated mic) |
| W8 | False-wake test | ✅ 0 in 5.5 min live + 13.6 min offline |
| W9 | Four tablets, disconnect/reconnect | ✅ done (docs/FOUR_TABLET_TEST_PLAN.md) |
| W10 | Documentation | ✅ done; ⚠️ real-voice and on-tablet measurements still to do on site |
| UI | Stitch redesign: login, robot selection, two robots | ✅ done (`scripts/ui-e2e.mjs`) |
| P | Robots Cara and Mira: names, female voices, Chemistry / Budget 2027 / Eastern Province tourism only, no system details | ✅ done (docs/ROBOTS.md) |
| S | Web search for current / specific factual questions | ✅ done (docs/WEB_SEARCH.md) |
| R | Orientation: tablets follow the way they are held (auto-rotate); laptops get a portrait / landscape button | ✅ done (docs/TROUBLESHOOTING.md) |
| K | Android robot-device (kiosk) mode: installable fullscreen app, screen kept on, pinning / Lock Task guide | ✅ done (docs/ANDROID_KIOSK.md); ⚠️ install and pinning still to check on the tablets |
| C | Chemistry knowledge base (local RAG): books on the laptop, FAISS search, Python calculation tools, Claude explains with sources | ✅ done (chemistry/README.md) |
| V | Chemistry visual lessons: animations in place of the eyes for practical questions, synced to the spoken explanation; optional Manim videos | ✅ animations; Manim optional, not installed (chemistry/visual_learning/README.md) |

## Important notes

- **Claude CLI use:** the owner must confirm that subscription-based multi-user use is permitted by
  Anthropic's current terms (see `docs/ARCHITECTURE.md`).
- **Licences:** Piper engine GPL-3.0; English voice LJ Speech (public domain; joe, CC0, is installed but no longer used); Tamil and Sinhala voices CC BY-SA 4.0.
  Model files are downloaded locally and never committed.
- **Not yet reviewed by native speakers:** the Tamil and Sinhala interface text and voices.
- **`certs/ca.key` must never leave the laptop.** Tablets get only `ca.crt`.
