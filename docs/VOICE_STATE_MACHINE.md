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
 │                       silence 2 s after speech / 30 s maximum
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

## Automatic stop (end of the question)

One tap starts recording; the tablet stops it by itself when the user has finished speaking
(`frontend/lib/silence.ts`, one detector per tablet, so tablets never affect each other).

- The level that counts as speech follows the room's background noise (2.5× the quietest recent level,
  between 0.003 and 0.03 RMS), so a fan or traffic noise is not taken for speech.
- The silence timer starts only after 0.3 s of speech; a single click or tap is ignored.
- Every new sound as long as a syllable (≥ 80 ms) resets the timer, so pauses between words and sentences
  shorter than the silence time keep recording.
- After **2 s** of silence the recording stops and is sent (Whisper → web search when needed → Claude → TTS).
- No speech within 8 s: recording is cancelled, nothing is uploaded, and the tablet says
  "I didn't hear anything". Recordings stop at 30 s at the latest. The Stop button still works.
- The microphone is closed while the robot speaks; tapping the microphone during an answer stops the answer
  before recording starts, so the robot's own voice is never taken as a question.

Settings (frontend, applied at build time: `./start.sh --rebuild`):

| Variable | Default |
|---|---|
| `NEXT_PUBLIC_SILENCE_DURATION_MS` (old name `NEXT_PUBLIC_SILENCE_MS` still works) | 2000 |
| `NEXT_PUBLIC_RESUME_SPEECH_MS` (sound needed to count as speaking again) | 80 |
| `NEXT_PUBLIC_MIN_SPEECH_MS` | 300 |
| `NEXT_PUBLIC_NO_SPEECH_TIMEOUT_MS` | 8000 |
| `NEXT_PUBLIC_MAX_RECORDING_SECONDS` | 30 |
| `NEXT_PUBLIC_SILENCE_NOISE_RATIO` / `_MIN_THRESHOLD` / `_MAX_THRESHOLD` | 2.5 / 0.003 / 0.03 |

Measured in Firefox with real speech clips (December 2026): stop 2.02–2.04 s after speech ended; 1 s and 1.5 s
pauses and three sentences kept whole; silence and steady background noise ended after 8.0 s with no upload.
