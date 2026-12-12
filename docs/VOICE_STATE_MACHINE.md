# Voice state machine (hands-free)

One reducer (`frontend/lib/assistantMachine.ts`) holds the tablet's state; `frontend/hooks/useAssistant.ts` drives it
only from real events: the microphone, the on-device wake-word detector, the audio player and the server's
Socket.IO events. No state is shown on a timer except the short "Done" hold and the error/notice display time.
The robot face (`components/RobotFace`) shows the state through `data-state`.

```
                    Enable tap (once per page load)
   inactive ───────────────────────────────▶ starting ──(engine can't run)──▶ idle (tap-to-ask fallback)
                                                │
                                   mic open + engine ready
                                                ▼
 ┌──────────────────────────────────────▶ waiting_wake ◀──────────────┐
 │  (settle 1.2 s / error or notice       │  "Hey Robot" (on device)  │
 │   cleared after 6 s)                   ▼                           │
 │                                  wake_detected  chime + greeting   │ no question within 8 s,
 │                          (talking over it stops the greeting)      │ or too short
 │                                        ▼                           │
 │                                    listening ──────────────────────┘
 │                       silence 1.8 s after speech / 30 s maximum
 │                                        ▼
 │                 uploading → transcribing → thinking → generating_audio
 │                                        ▼                  │ text-only answer
 │                                     speaking ─────────────┼──▶ completed ──┐
 │                                        │ audio ended / Stop               │
 └──────────────────── completed ◀────────┘                                  │
 └───────────────────────────────────────────────────────────────────────────┘

 any state ──(tab hidden, screen locked, microphone lost)──▶ paused ──(Resume tap, or automatic if the
                                                                       microphone survived)──▶ waiting_wake
 in-flight states ──(server error, timeout, upload failure)──▶ error ──(6 s, or Dismiss)──▶ waiting_wake
```

| State | Microphone | Wake-word detector | Robot face |
|---|---|---|---|
| `inactive` | closed | not loaded | dim, eyes half closed |
| `starting` | opening | loading (≈19 MB first time, then cached) | loading arcs around the eyes |
| `waiting_wake` | open, on-device only | **listening** | calm, blinking, neutral mouth; antenna breathes |
| `wake_detected` | open | off | eyes brighten and widen, smile, antenna flashes; mouth follows the greeting |
| `listening` | **recording the question** | off | focused eyes reacting to the voice, open "o" mouth |
| `uploading`, `transcribing` | closed for recording | off | scanning beam across the eyes |
| `thinking` | – | off | eyes look up and pulse, raised brow, "…" mouth |
| `generating_audio` | – | off | blue glow |
| `speaking` | – | off (the robot's own voice cannot wake it) | mouth bars follow the real output level |
| `completed` | – | off | smile (1.2 s), then `waiting_wake` |
| `error` | – | off | red, crossed eyes, frown; message in the tablet's language; back to waiting after 6 s |
| `paused` | stopped by the browser | off | dim; Resume button and the reason |
| `idle` | per tap | – | tap-to-ask fallback (wake word unavailable) and the development simulator |

## Guarantees (tested in `frontend/tests/assistantMachine.test.ts`)

- The wake word is accepted only in `waiting_wake`.
- Every path ends back in `waiting_wake` (hands-free) or `idle` (fallback): no question, too short, server error,
  playback error, timeout (150 s client guard), text-only answer.
- A new wake clears the previous conversation from the screen; the detected language is kept for the greeting.
- Server events only affect the request they belong to (request ID / client key match).
- Each async step of a wake (greeting download, greeting end, question start) carries the wake's sequence number
  and does nothing if a newer wake or a pause happened meanwhile.
