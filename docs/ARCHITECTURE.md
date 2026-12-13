# Architecture

## Components (all on the laptop server)

```
 Tablets (x4, browser, HTTPS)
        │  REST (audio upload) + Socket.IO (status events)
        ▼
 ┌─────────────────────────┐        ┌─────────────────────────────┐
 │ Next.js frontend :3000  │        │ Node.js backend :4000       │
 │ robot-eye UI, recorder, │◀──────▶│ Express + Socket.IO         │
 │ playback                │        │ sessions, auth, queue,      │
 └─────────────────────────┘        │ SQLite (Prisma), audio store│
                                    └──────┬───────────────┬──────┘
                       HTTP, 127.0.0.1 only│               │ subprocess (no shell)
                                           ▼               ▼
                          ┌──────────────────────┐   ┌──────────────────────┐
                          │ Python AI service    │   │ Claude Code CLI      │
                          │ :8001 (localhost)    │   │ → Anthropic cloud    │
                          │ FFmpeg, faster-      │   └──────────────────────┘
                          │ whisper, TTS         │
                          └──────────────────────┘
```

| Component | Responsibility | Never does |
|---|---|---|
| Frontend | Eye UI, mic capture, playback, state display driven by backend events | Talk to the AI service or the CLI directly; hold secrets |
| Backend | Auth, sessions, validation, queue, routing events to the right tablet, persistence, the Claude adapter | Speech processing |
| AI service | Audio preprocessing, STT, language detection, TTS | Accept connections from anything other than localhost |
| Claude CLI | Generate the answer text | Run tools, read or write files, use MCP servers |
| Web search (backend) | Search the web for current / specific facts; give Claude the results as untrusted data (docs/WEB_SEARCH.md) | Send keys to tablets; let the answering CLI use tools (only the separate search step may use WebSearch) |
| Chemistry knowledge base (AI service + backend) | Classify chemistry questions, retrieve book passages (local FAISS), compute numbers (SymPy), check Claude's answer (chemistry/README.md) | Store anything on tablets; let Claude compute numbers itself; use cloud vector databases or paid embedding APIs |
| Chemistry visual lessons (AI service + backend + tablet) | Match practical questions to approved animation templates, check Claude's JSON lesson plan, time each step to the narration, stream verified videos, render optional Manim videos in the background (chemistry/visual_learning/README.md) | Run code written by Claude; show unverified videos to students; make students wait for a render |

## Key decisions

| Decision | Reason |
|---|---|
| Linux (Ubuntu 26.04), not Windows | That is what the laptop runs (Phase 0). |
| CPU inference, int8 | No NVIDIA GPU / CUDA; Intel Iris Xe only. |
| faster-whisper `small` (fallback `base`) | Best multilingual accuracy that fits a 15 W CPU; confirmed by benchmark in Phase 4. |
| TTS adapter: Piper (en) + MMS-TTS (ta, si) | Piper lacks Tamil/Sinhala voices; MMS covers both. **MMS is CC-BY-NC: non-commercial use only.** |
| Claude Code CLI as the LLM runtime | Owner's decision. See "Claude CLI constraints" below. |
| Sequential queue (concurrency 1) | Shared CPU; raise only after load tests. |
| Python 3.12 venv via `uv` | System Python 3.14 has no pip/venv and is too new for some ML wheels. |
| Prisma 7 (pinned) | `npm` "latest" resolved to a Prisma 8 release candidate without a SQLite setup path. |

## Claude CLI constraints (owner decision recorded)

The owner chose to keep the Claude Code CLI, logged in with a claude.ai subscription.
Known constraints:

- **Terms:** subscription use for a multi-user service must be verified by the owner against
  Anthropic's current terms. Usage limits are shared with the owner's own Claude usage.
- **Latency (measured Phase 5, 30 questions, 10 per language, including process start-up):**
  Sonnet mean 2.6 s / p95 3.0 s; Haiku mean 3.5 s / p95 5.0 s. Sonnet is the default (`CLAUDE_MODEL`).
- **`--bare` is not available:** it requires `ANTHROPIC_API_KEY` auth.
- **Lockdown used instead** (`backend/src/services/claudeCliAnswerer.ts`): `--tools ""` (no built-in tools),
  `--safe-mode` and `--restricted` (none of the operator's CLAUDE.md, hooks, plugins or settings files load),
  `--strict-mcp-config` with no MCP servers, `--disable-slash-commands`, `--permission-mode dontAsk`,
  `--system-prompt` (a dedicated assistant prompt), `--no-session-persistence`, `--output-format json`,
  an empty working directory, a minimal environment (PATH, HOME, LANG only: no backend secrets), a timeout
  that kills the process, and the question sent on **stdin** through `spawn` with an argument array
  (no shell, no user text in argv). The visitor's words are wrapped in `<visitor>` tags that the visitor
  cannot close. History comes only from the asking session.
- **Verified:** 8 attempts (4 per model) to make it list files, read `~/.bashrc`, print `/etc/passwd`
  or create a file were all refused in text, and the working directory stayed empty. Tests check the
  flags, the environment and that user text never reaches argv.
- The adapter interface lets the Claude API be swapped in later without touching other code.

## Security (implemented in Phase 3)

| Threat | Control |
|---|---|
| A device on the Wi-Fi impersonates a tablet | Per-tablet 256-bit secret, given out by a pairing link. Same 401 for every failure. Login rate limit. |
| Stolen session token | One active session per tablet. TTL (`SESSION_TTL_HOURS`). `rotate`/`disable` end sessions immediately. Only hashes stored. |
| Reading another tablet's data | Every query is scoped to the caller's session. A foreign request ID returns 404, not 403. |
| Malicious uploads | Size limit, magic-byte format check, random file names, `0600` permissions, path-traversal guard. |
| Audio URL guessing or sharing | HMAC-signed URL bound to audio, session and expiry (`AUDIO_URL_TTL_SECONDS`). |
| Flooding | Per-session submit limit, bounded queue (503 when full), request timeout. |
| Admin data exposure | `/api/system/status` only from loopback. The AI service binds to 127.0.0.1. |
| Leaking internals | Central error handler, sanitized messages, no `x-powered-by`, `nosniff`, `no-referrer`. |
| Raw voice retention | Recordings deleted when processing ends. Response audio swept after `AUDIO_RETENTION_MINUTES`. |

Still to do: HTTPS on the LAN (Phase 10), and an operator review of firewall rules.

## Isolation between tablets

Each tablet has its own ID and secret, its own sessions, conversation history, Socket.IO room
(`session:<id>`), and request records. `ConversationService` has no method that reads across sessions.
Verified by `backend/tests/isolation.test.ts`: four tablets submit at once, and each receives only
its own events, in queue order, with its own history. Every event carries `requestId`, `tabletId` and `sessionId`, and is
emitted only to that tablet's room.

## Security checks added in Phase 9

- Production dependencies: `npm audit --omit=dev` reports 0 vulnerabilities in backend and frontend. Two transitive
  advisories were fixed with same-major overrides (`effect` ^3.22.6 via the Prisma CLI; `ws` ^8.23.2 via
  socket.io-client, which browsers do not use).
- `backend/tests/security.test.ts`: malformed Idempotency-Keys (too short/long, spaces, path characters,
  non-ASCII), extra upload files/fields, oversized JSON (413), forged audio IDs (plain 404, no internals),
  login brute force (rate limited after 20/min per address), a tablet trying to join another tablet's Socket.IO
  room (the server accepts no client events), and a trace-level log capture proving that neither tablet secrets
  nor session tokens are ever logged. The live backend log from development testing was also scanned: no
  authorization headers, tokens, secrets or pairing codes.
- Production builds: the frontend bundle contains no simulator or dev-panel code; the backend build excludes tests.

## HTTPS and serving (Phase 10)

- The backend serves the **static export** of the tablet app (`frontend: npm run build:static`) from the same
  HTTPS origin as `/api` and `/socket.io`: one certificate, no cross-origin requests. Static files are mounted
  after `/api`, so they can never shadow an API route; dotfiles are refused.
- App pages carry a Content-Security-Policy restricting scripts, connections, media and fonts to the laptop's own
  origin (`'unsafe-inline'` scripts are needed by Next.js's static bootstrap), `frame-ancestors 'none'`, and a
  Permissions-Policy allowing only the microphone.
- TLS 1.2 minimum (TLS 1.1 verified refused). Certificate: ECDSA P-256 issued by a local, name-constrained CA
  (`scripts/make-certs.sh`, see `docs/DEPLOYMENT.md`).
- Port 4080 is plain HTTP and serves only the setup page and the **public** CA certificate (it refuses to start if
  pointed at a private key); every other path is redirected to HTTPS. No API, session or audio over plain HTTP.
- Tests: `backend/tests/web.test.ts` (8): HTTPS with and without trusting the CA, app headers, path traversal and
  dotfiles, API precedence, setup-port behaviour, configuration errors.

## Hands-free wake word (W1–W10)

Per tablet: microphone (one persistent stream) → AudioWorklet `public/kws/pcm-tap.worklet.js` → Web Worker
`public/kws/wake-worker.js` running sherpa-onnx keyword spotting (WebAssembly, on the tablet). On "Hey Robot" the
tablet fetches the greeting (`GET /api/greeting/:language`, Piper on the laptop, cached), plays it, then records the
question from the same stream and uses the existing upload → Whisper → Claude → Piper pipeline. The laptop never
receives audio except the recorded question; neither Whisper nor Claude is used for the wake word. The queue runs
one question at a time (`QUEUE_CONCURRENCY=1`). State machine: `docs/VOICE_STATE_MACHINE.md`.
