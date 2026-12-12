# Troubleshooting

## Setup

| Symptom | Fix |
|---|---|
| `npm ERR! Invalid Version:` | The system npm 9.2.0 is too old. Use `~/.local/bin/npm` (npm 11): `export PATH="$HOME/.local/bin:$PATH"`. |
| `ERR_SOCKET_TIMEOUT` from npm | Slow network and no IPv6. Run `export NODE_OPTIONS=--dns-result-order=ipv4first` and add `--fetch-timeout=600000 --fetch-retries=5`. |
| `npm warn install-scripts ... not yet covered by allowScripts` | Review the package, then run `npm install-scripts approve <pkg>` and `npm rebuild <pkg>`. Approved so far: esbuild, prisma, @prisma/engines. |
| `prisma init` says it is a Prisma 8 flag | Prisma must stay pinned at 7: `npm i -D prisma@7 @prisma/client@7`. |
| `uv` / `npm` not found | Run `export PATH="$HOME/.local/bin:$PATH"`, or add that line to `~/.bashrc`. |
| `ffmpeg: command not found` | Run `sudo apt install ffmpeg`. |

## Runtime

| Symptom | Fix |
|---|---|
| "The microphone needs a secure (HTTPS) connection" | Browsers only allow the microphone on HTTPS or `localhost`. LAN HTTPS is set up in Phase 10. |
| "Microphone permission was denied" | Allow the microphone for the site in the tablet browser's settings, then reload. |
| The answer doesn't play automatically and "Try again" appears | Autoplay was blocked. Tapping "Try again" plays it, since a tap counts as a user gesture. |
| The tablet shows "Offline" | Check that the backend is running (`curl localhost:4000/api/health`) and that the page's origin is in `CORS_ORIGINS`. |
| The tablet shows "Not paired" | Run `npm run tablet -- add <label>` (or `rotate`) and open the printed link on the tablet. |
| Every question says "isn't fully set up yet" | Expected until the speech/AI pipeline is installed (Phases 4–7). |
| `Property 'x' does not exist` on a Prisma model after a schema change | Prisma 7 does not regenerate automatically. Use `npm run db:dev`, which migrates and generates. |
| `better-sqlite3` fails to load | It uses a prebuilt binary for this Node version. After changing Node, run `npm rebuild better-sqlite3`. |
| The eye doesn't react while speaking | The response audio must be served with CORS headers for the frontend origin. |
| `ui-screenshots.mjs`: "Could not connect to Firefox" or "Firefox is already running" | Snap Firefox can't use hidden folders under `$HOME`. The script uses `~/re-shots-profile-*`; delete stale ones. |
| `npm i` ERESOLVE involving `@types/node` | The frontend uses `@types/node@22`, which matches Node 22. |

## Assistant pipeline (speech → answer → voice)

Check what is working first: `curl -s http://localhost:4000/api/system/status` (laptop only) shows the AI
service's components (`stt`, and `tts` per language) and active sessions.

| Tablet shows | Likely cause | Fix |
|---|---|---|
| "Speech recognition is not available right now." | AI service not running, or Whisper model missing | Start `ai-service` (`.venv/bin/python main.py`); check `models/whisper-small` exists (`scripts/download_models.py whisper small`). |
| "I didn't catch that." / "That was too short." | Silence, or speech under 0.3 s | Speak closer to the tablet; the recording stops 2 s after you stop talking. |
| Wrong words in Sinhala | Whisper `small` cannot transcribe Sinhala reliably | Known limitation (see `docs/HARDWARE.md`). Select සිංහල on the tablet to skip language detection. |
| "The assistant is not available right now." | `claude` CLI not found on PATH for the backend | Check `CLAUDE_CLI_PATH`; run `claude --version` as the same user. |
| "I couldn't come up with an answer." | CLI login expired, usage limit reached, or network down | Run `claude` once in a terminal and check it answers; the backend log line "pipeline stage failed" has the CLI's own error. |
| "Thinking took too long." | CLI slower than `CLAUDE_TIMEOUT_MS` (60 s) | Check the network; retry. |
| Answer shown but not spoken | Piper voice missing or failed (answer falls back to text, logged as a warning) | `curl -s http://127.0.0.1:8001/health` → `tts.<lang>.ready`; download with `scripts/download_models.py piper <voice>`. |
| "Tap 'Try again' to play the answer." | Browser blocked autoplay | Tap once; on iPad/Android the first tap on the microphone normally unlocks audio. |
| Eye keeps listening in a noisy room | Speech threshold adapts to noise, but very loud rooms (speech under ~6 dB above noise) can still confuse it | Tap the microphone to stop recording manually. |

## HTTPS / tablets (Phase 10)

| Symptom | Cause and fix |
|---|---|
| Tablet shows "Your connection is not private" | The CA is not installed (or, on iPad, not trusted in Certificate Trust Settings). Redo step 3 of `docs/DEPLOYMENT.md`. |
| Warning appears after the laptop moved networks | The laptop's IP changed. Restart `./start.sh` (it re-issues the certificate) and open the new address. |
| Microphone button does nothing / permission never asked | The page was opened over `http://`. Use the `https://…:4443` address. |
| Tablet cannot reach the laptop at all | Different Wi-Fi, "client isolation" on the router (guest networks), or the laptop firewall: allow ports 4443 and 4080. |
| `start.sh`: "Port … is already in use" | The assistant (or `scripts/dev.sh`) is already running: `ss -ltnp | grep :4443`. |

## Hands-free / wake word

| Symptom | Fix |
|---|---|
| "Voice wake-up isn't available on this device" and a microphone button | The engine could not load (old browser, no WebAssembly, files missing). Run `scripts/wakeword/install-kws-assets.sh`, `./start.sh --rebuild`. The tap-to-ask mode still works. |
| `./start.sh` says the wake-word engine is missing | `scripts/wakeword/install-kws-assets.sh` (needs the build described in docs/WAKE_WORD_SETUP.md). |
| "Hey Robot" not detected | Speak towards the tablet, 1–2 m; lower `NEXT_PUBLIC_WAKE_THRESHOLD` (e.g. 0.15) and rebuild. |
| Wakes up by itself | Raise `NEXT_PUBLIC_WAKE_THRESHOLD` (e.g. 0.3) and rebuild. |
| Robot shows Paused | The tab was hidden or the screen locked; tap Resume. Keep tablets on a charger with the app open. |
| Greeting stops immediately | Room too loud for the talk-over detection: raise `NEXT_PUBLIC_BARGE_IN_LEVEL`. |
| Greeting shown only as text | Voice output (Piper) is off or failed: check `logs/ai-service.log`; questions still work. |

## Screen rotation (robot pages)

The rotate button (top right on the Boy and Girl robot pages) switches between landscape and portrait; each tablet
remembers its own choice (browser storage, key `robot-eye.orientation`). Switching never reloads the page and does
not stop recording or the robot's voice.

| What you see | Why / what to do |
|---|---|
| The tablet really turns, and the browser goes fullscreen | Android Chrome lets a page rotate the screen only in fullscreen, so the button enters fullscreen first. Swipe or press Back to leave fullscreen; the layout stays as chosen. |
| The screen does not turn, but the robot layout changes shape (with dark space at the sides or top) | The browser cannot rotate the screen (laptops, iPad/iPhone, some browsers) or auto-rotate/rotation lock settings prevent it. The layout follows the choice anyway. Turn the tablet by hand, or allow auto-rotate. |
| After reopening, the layout is right but the screen did not turn | Rotating the screen needs a tap; tap the rotate button again. |

Tested in Firefox at 1280×800, 1024×600, 600×1024 and 800×1280 (layout fallback, with and without the
Screen Orientation API). Physical rotation on the Android tablets still needs checking on the devices.
