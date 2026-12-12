/**
 * Client-side tuning. NEXT_PUBLIC_* values are inlined at build time, so they must be referenced literally.
 * Nothing secret belongs here.
 */
function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const clientConfig = {
  /** Speech must be this many times louder than the room's background noise. */
  silenceNoiseRatio: num(process.env.NEXT_PUBLIC_SILENCE_NOISE_RATIO, 2.5),
  /** Lowest and highest RMS level (0–1) that may count as speech. */
  silenceMinThreshold: num(process.env.NEXT_PUBLIC_SILENCE_MIN_THRESHOLD, 0.003),
  silenceMaxThreshold: num(process.env.NEXT_PUBLIC_SILENCE_MAX_THRESHOLD, 0.03),
  /** Stop recording automatically after this much silence that follows speech (ms). */
  silenceMs: num(process.env.NEXT_PUBLIC_SILENCE_DURATION_MS ?? process.env.NEXT_PUBLIC_SILENCE_MS, 2000),
  /** A sound must last this long to count as the user speaking again (clicks and taps are shorter). */
  resumeSpeechMs: num(process.env.NEXT_PUBLIC_RESUME_SPEECH_MS, 80),
  /** Speech needed before silence detection may stop the recording. */
  minSpeechMs: num(process.env.NEXT_PUBLIC_MIN_SPEECH_MS, 300),
  /** Give up if no speech is heard at all for this long. */
  noSpeechTimeoutMs: num(process.env.NEXT_PUBLIC_NO_SPEECH_TIMEOUT_MS, 8000),
  maxRecordingMs: num(process.env.NEXT_PUBLIC_MAX_RECORDING_SECONDS, 30) * 1000,
  /** Client-side guard. The backend has its own timeout. */
  requestTimeoutMs: num(process.env.NEXT_PUBLIC_REQUEST_TIMEOUT_MS, 150_000),
  /** How long COMPLETED shows before returning to waiting for the wake word. */
  completedHoldMs: 1200,
  /** Hands-free mode: how long an error stays on screen before the robot goes back to waiting for "Hey Robot". */
  errorHoldMs: num(process.env.NEXT_PUBLIC_ERROR_HOLD_MS, 6000),

  // ── Wake word (docs/WAKE_WORD_SETUP.md) ──
  /** Shown to users. Changing it also needs NEXT_PUBLIC_WAKE_KEYWORDS (the model's word pieces for the phrase). */
  /**
   * Hands-free "Hey Robot" mode. Off for now (owner decision, 2026-12-11): the wake word did not recognise the
   * owner's voice reliably, so the tablet uses the speak button. Build with NEXT_PUBLIC_WAKE_WORD=on to turn it on.
   */
  wakeWordEnabled: process.env.NEXT_PUBLIC_WAKE_WORD === "on",
  /** Robot-device mode in a browser tab: "touch" (default) = taps on touch devices go fullscreen; "always"; "off". */
  kioskFullscreen: (["touch", "always", "off"].includes(process.env.NEXT_PUBLIC_KIOSK_FULLSCREEN ?? "")
    ? process.env.NEXT_PUBLIC_KIOSK_FULLSCREEN
    : "touch") as "touch" | "always" | "off",
  /** Keep the tablet screen on while the app is open ("off" lets it sleep as usual). */
  keepScreenOn: process.env.NEXT_PUBLIC_KEEP_SCREEN_ON !== "off",
  wakePhrase: process.env.NEXT_PUBLIC_WAKE_PHRASE || "Hey Robot",
  /** sherpa-onnx keyword line(s): word pieces from the model's bpe.model, then @name. One phrase per line. */
  wakeKeywords: process.env.NEXT_PUBLIC_WAKE_KEYWORDS || "▁HE Y ▁RO B O T @HEY_ROBOT",
  /** Detection threshold, 0–1: higher = fewer false wakes but more misses. Measured: 0.20 (docs). */
  wakeThreshold: num(process.env.NEXT_PUBLIC_WAKE_THRESHOLD, 0.2),
  /** Keyword boost: higher = easier to trigger. Measured: 1.5 (docs). */
  wakeBoost: num(process.env.NEXT_PUBLIC_WAKE_BOOST, 1.5),
  wakeAssetsBase: "/kws/",
  /** Speaking over the greeting: this input level (RMS), held this long, stops the greeting and starts recording. */
  bargeInLevel: num(process.env.NEXT_PUBLIC_BARGE_IN_LEVEL, 0.03),
  bargeInMs: num(process.env.NEXT_PUBLIC_BARGE_IN_MS, 250),
} as const;
