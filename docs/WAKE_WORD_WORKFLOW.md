# Hands-free workflow ("Hey Robot")

What happens on one tablet, end to end. All of it is per tablet: four tablets run four independent copies.

1. **Enable (once per page load).** Browsers only start a microphone and sound after a tap, so the first screen
   shows **Enable Voice Assistant**. The tap opens the microphone (echo cancellation, noise suppression and automatic
   gain on), unlocks audio playback, keeps the screen on (Screen Wake Lock, where supported) and loads the wake-word
   engine (`/kws/`, ≈19 MB the first time, then from the browser cache).
2. **Waiting for "Hey Robot".** An AudioWorklet taps the microphone and passes 100 ms blocks straight to a Web Worker
   running the sherpa-onnx keyword spotter (WebAssembly). **No audio leaves the tablet in this state.** The screen
   shows "Say “Hey Robot”" and a cyan microphone indicator saying the listening happens on this tablet.
3. **Wake word detected.** The detector switches off, a short chime plays, and the greeting is spoken in the tablet's
   selected language (Tamil "வணக்கம்! நான் உங்களுக்கு எப்படி உதவலாம்?", English "Hello! How can I help you?",
   Sinhala "ආයුබෝවන්! මම ඔබට උදව් කරන්නේ කෙසේද?"; with language *Auto*, the language of the last answer, else
   English). Greeting audio is made by Piper on the laptop once per language and cached. If voice output is down,
   the greeting is shown as text and the robot listens anyway. If the server is offline, the robot says so at once.
4. **Question.** Recording starts when the greeting ends (or as soon as the user talks over the greeting). The
   adaptive silence detector ends it 1.8 s after the user stops speaking (pauses shorter than that are kept),
   ignores sounds shorter than 0.3 s, gives up after 8 s with no speech ("I didn't hear a question"), and stops at
   30 s at most. The microphone indicator turns red: "Recording your question".
5. **Answer.** The recording is uploaded (the only audio that leaves the tablet), then the existing pipeline runs
   on the laptop: Whisper → Claude Code CLI (locked down) → Piper, one question at a time across all tablets.
   The robot shows each real stage. The answer is played automatically; the mouth follows its loudness; a Stop
   button interrupts it.
6. **Back to waiting.** When the answer ends (or after a text-only answer, an error, or no question), the robot
   returns to step 2 by itself. Errors and notices are shown for 6 s.

If the tab is hidden or the screen locks, the robot pauses (browsers may stop the microphone) and resumes by
itself when visible again if the microphone still works; otherwise it shows **Tap to resume**. If the wake-word
engine cannot run on a device, the app says so and falls back to a tap-to-ask microphone button.

Configuration: see `docs/WAKE_WORD_SETUP.md` (wake phrase, sensitivity, silence timeout, HTTPS).

**Tap to ask (backup).** While waiting, the screen also shows a **Tap to ask** button. It starts the same flow as
"Hey Robot" (step 3 onwards), for when the wake word is not recognised (noisy room, accent).
