# Voice pipeline

| # | Stage | Where | Timing field |
|---|---|---|---|
| 1 | Record (MediaRecorder, webm/opus or mp4/aac) | Tablet | — |
| 2 | Upload with `Idempotency-Key` | Tablet → backend | `uploadMs` |
| 3 | Validate session, size, type; create `VoiceRequest`; enqueue | Backend | — |
| 4 | Convert to 16 kHz mono WAV, validate duration | AI service (FFmpeg) | `preprocessMs` |
| 5 | Transcribe and detect language | AI service (faster-whisper) | `sttMs` |
| 6 | Load this session's recent history and build the prompt | Backend | — |
| 7 | Generate the answer | Claude CLI → Anthropic | `llmMs` |
| 8 | Synthesize speech in the answer language | AI service (TTS) | `ttsMs` |
| 9 | Store audio temporarily; emit `voice:completed` to this tablet only | Backend | — |
| 10 | Download and play; animate the eye from audio levels | Tablet | — |

`totalMs` runs from upload received to response ready.

## Status events → eye states

| Event | Eye state |
|---|---|
| (local) recording | LISTENING |
| (local) uploading | UPLOADING |
| `voice:accepted`, `voice:queued` | UPLOADING / waiting indicator |
| `voice:transcribing` | TRANSCRIBING |
| `voice:thinking` | THINKING |
| `voice:generating-audio` | GENERATING_AUDIO |
| `voice:completed` → playback | SPEAKING → COMPLETED → IDLE |
| `voice:error` | ERROR (retry offered) |

## Language rules

1. Whisper detects the language. If it is ta/en/si with probability ≥ the threshold, use it.
2. Otherwise use the tablet's manual selection, if set, or else `AI_FALLBACK_LANGUAGE`.
3. The answer is requested in that language; TTS uses the voice for that language.
4. Questions are not translated to English; history is kept in the original language.
