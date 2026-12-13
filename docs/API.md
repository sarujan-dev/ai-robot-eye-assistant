# API

Implemented in Phase 3. The voice pipeline behind `/api/voice/submit` currently fails honestly with
`not_ready` until speech-to-text, Claude and text-to-speech are added (Phases 4–7).

## Authentication model

| Credential | Where it lives | Stored on the server as |
|---|---|---|
| Tablet pairing secret (256-bit) | Tablet `localStorage`, delivered via a `#pair=` link fragment | SHA-256 hash |
| Session token (256-bit) | Tablet `sessionStorage`; sent as `Authorization: Bearer` | SHA-256 hash |
| Audio URL signature | Inside `audioUrl` (HMAC, bound to audio ID + session + expiry) | not stored |

- A tablet has **one active session**. A new login ends the previous one and disconnects its sockets.
- Unknown tablet, wrong secret and disabled tablet all return the same `401 invalid_credentials`.
- Tablets are managed only from the laptop: `npm run tablet -- add|rotate|disable|enable|list`.

## REST (backend)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | none | Liveness. Returns `{status, time}` only. |
| POST | `/api/session/create` | body `{tabletId, secret}` | `201 {sessionId, tabletId, token, expiresAt}`. Rate limit: 20/min per IP. |
| POST | `/api/session/end` | Bearer | `204`. Ends the session (new conversation). |
| POST | `/api/voice/submit` | Bearer + `Idempotency-Key` | Multipart: `audio` (file), `language` (`auto`/`ta`/`en`/`si`). `202 {requestId, status, position, duplicate:false}`; repeating the same key returns `200` with the same `requestId`. |
| GET | `/api/voice/status/:requestId` | Bearer (owner only) | Current status, transcript, answer, `audioUrl` when completed. Another session's ID returns `404`. |
| GET | `/api/audio/:audioId?exp&sig` | signed URL | Response audio (supports Range). `404` if the URL is tampered with, expired or for another session. |
| GET | `/api/chem/video/:videoId?sid&exp&sig` | signed URL | Verified chemistry lesson video (MP4, supports Range). Signed for one session; `404` if tampered with, expired, the session ended, or the video is not ready and verified. |
| GET | `/api/system/status` | loopback only | Queue, active sessions, AI-service health, CPU and memory. `404` from the LAN. |

### Upload rules

- `Idempotency-Key`: 8–128 chars `[A-Za-z0-9_-]`. The tablet sends a UUID per recording.
- Max size: `MAX_UPLOAD_BYTES` (default 5 MiB) → `413 audio_too_large`.
- The format is detected from **magic bytes** (WebM, Ogg, MP4/AAC, WAV), not from the declared type → otherwise `415 unsupported_audio`.
- Rate limit: `RATE_LIMIT_PER_MINUTE` per session → `429 rate_limited` with `Retry-After`.
- Queue full (`QUEUE_MAX_SIZE`) → `503 busy` (retryable).
- Raw recordings are deleted as soon as the request finishes. Response audio expires after `AUDIO_RETENTION_MINUTES`.

### Errors

Always `{ "error": "<code>", "message": "<safe text>", "retryable"?: boolean }`, never stack traces or paths.

## Socket.IO

The client connects with `auth: { token }`. Invalid, ended or expired tokens are refused with `connect_error: unauthorized`.
Each socket joins room `session:<sessionId>`. Events are emitted only to that room. Tablets send nothing.

| Event | Payload (always includes `requestId`, `clientKey`, `tabletId`, `sessionId`) |
|---|---|
| `voice:accepted` | — |
| `voice:queued` | `position` (requests ahead) |
| `voice:transcribing` | — |
| `voice:thinking` | `transcript`, `language` |
| `voice:generating-audio` | — |
| `voice:completed` | `audioUrl` (relative signed URL to a WAV file, or `null` when the answer is text only: voice output disabled or failed), `answerText`, `language`, and for practical chemistry questions an optional `lesson` (visual lesson: approved `template`, `title`, `steps` with captions and narration, `equations`, `safety`, `sources`, `narrationStartsMs` = where each step starts in the audio, and optionally `video` = `{ url, cues }` with a signed `/api/chem/video/:videoId` URL; see chemistry/visual_learning/README.md) |
| `voice:error` | `code`, `message`, `retryable` |

`clientKey` echoes the upload's `Idempotency-Key`. The tablet matches events by `clientKey`
until the HTTP response gives it the `requestId`, because socket events can arrive first.
After a reconnect, the tablet calls the status endpoint for in-flight requests to catch up on missed events.

## AI service (internal, 127.0.0.1:8001)

| Method | Path | Phase |
|---|---|---|
| GET | `/health` | 1 (implemented) |
| POST | `/stt/transcribe` | 4 |
| POST | `/tts/synthesize` | 6 |

## `GET /api/greeting/:language` (wake-word greeting)

Session required (`Authorization: Bearer <token>`). `language` is `ta`, `en` or `si`. Returns `audio/wav`: the
greeting spoken by Piper, made once per language (pre-made in the background at startup) and kept in memory.
`X-Greeting-Text` carries the URL-encoded text. Errors: `400 invalid_language`, `401`, `503 tts_unavailable`
(voice output down; the tablet then shows the greeting as text and listens anyway).
