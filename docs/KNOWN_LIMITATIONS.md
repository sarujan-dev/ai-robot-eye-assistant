# Known limitations (hands-free version)

Measured on 2026-12-11; see `docs/FOUR_TABLET_TEST_PLAN.md` for the numbers.

**Wake word**
- The detector was evaluated with synthetic voices (Piper) and some real recordings, not yet with the owners'
  voices on the real tablets. English-accented synthetic "Hey Robot" was detected well (18/19 live attempts);
  Tamil- and Sinhala-voiced synthetic "Hey Robot" were detected very poorly (1–3 % in offline tests) because the
  English model does not match those voices. Real Tamil/Sinhala speakers saying the English phrase are expected to
  be in between and **must be measured on site** (manual test plan step 3). The threshold can be tuned.
- False activations: 0 in 13.6 min (offline) plus 0 in 5.5 min (live app). That only bounds the rate to roughly
  under 13 per hour with 95 % confidence; a longer real-room test is needed.
- Wake-word CPU was measured on the laptop (≈10 % of one core), **not yet on a tablet**. Older tablets may be slower
  or warmer; battery drain while waiting is unmeasured.
- The engine is ≈19 MB (downloaded once per tablet, then cached). The phrase is fixed at build time.

- **First real-voice test (2026-12-11, owner, laptop microphone, noisy room with other talk and the robot speaking):**
  the wake word was caught 1 time in 8. Whisper heard the phrase as "Hero boat"; the on-device models heard
  different words each time ("head or board", "hatobert", "patrol boat"). Lowering the threshold, adding
  pronunciation variants, a phoneme-based KWS model (zh-en 2025-12-20), a larger English model (20M) and
  MFCC/DTW voice templates were all tested on that recording and none was reliable. A quiet-room retest is pending.
- Because of this, the waiting screen has a **Tap to ask** button (owner decision, 2026-12-11). It runs exactly the
  same flow as the wake word (greeting → question → answer → waiting).

**Browser behaviour**
- Browsers need one tap (Enable) after each page load before using the microphone and sound.
- When the tab is hidden or the screen locks, the browser may stop the microphone. The robot then shows Paused
  and resumes when visible (or asks for one tap). It does **not** listen in the background. Keep the tablets on a
  charger with the app open; Screen Wake Lock keeps the screen on where supported (not on older iOS).
- The robot's own speech cannot wake it (the detector is off while it speaks), and echo cancellation is on, but a
  very loud room or speaker can still cut the question short or add noise.
- Talking over the greeting stops it when the microphone level stays above a threshold for 0.25 s; a loud room can
  stop the greeting early.

**Speech recognition / answers**
- Sinhala speech recognition (Whisper small) is unreliable; Sinhala was not the focus of this phase.
- Tamil recognition of synthetic voices was often inaccurate in tests (answers then ask for clarification);
  real voices did somewhat better. A larger Whisper model would help but is slower on this CPU.
- One question at a time: with four tablets asking at once, the last waits about 50 s (measured).
- Measurements were taken with the laptop on battery; on mains power expect somewhat faster answers.
