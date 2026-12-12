export type SilenceVerdict = "waiting" | "speaking" | "stop" | "no_speech";

export interface SilenceOptions {
  /** Speech must be this many times louder than the measured background noise. */
  noiseRatio: number;
  /** Bounds for the speech threshold (RMS, 0–1), whatever the noise estimate says. */
  minThreshold: number;
  maxThreshold: number;
  /** Once speech has started, the threshold drops to this fraction of itself (never below the noise),
   *  so quiet word endings and soft syllables do not count as silence. */
  holdRatio: number;
  silenceMs: number;
  minSpeechMs: number;
  /** After speech has started, a sound must last this long to reset the silence timer, so a click, tap or
   *  cough-like spike during the pause does not delay the stop. 0 = every loud frame resets it. */
  resumeSpeechMs?: number;
  noSpeechTimeoutMs: number;
}

/** Reference frame length for the smoothing and noise-floor rates below (about one animation frame). */
const FRAME_MS = 16;
/** Noise floor rises ~13 % per second while no quieter frame appears, so it adapts to a louder room. */
const FLOOR_RISE_PER_FRAME = 1.002;
const SMOOTHING_PER_FRAME = 0.7;
/** The lowered "hold" threshold stays at least this far above the noise floor. */
const HOLD_ABOVE_FLOOR = 1.6;
/** Below this RMS the microphone delivers no signal at all (real microphones always have some noise). */
const NO_SIGNAL = 1e-6;

/**
 * Decides when a recording should end automatically. Pure logic: feed it RMS levels and timestamps.
 * The speech threshold adapts to the room: it follows the background-noise level (the quietest recent
 * level), so a quiet speaker in a quiet room and a loud speaker in a noisy room both work.
 * - "stop": speech was heard, then `silenceMs` of quiet followed it.
 * - "no_speech": no speech within `noSpeechTimeoutMs`.
 * Tuned by replaying the 36 evaluation clips at several speech levels and signal-to-noise ratios
 * (see docs/HARDWARE.md); real tablet microphones still need checking.
 */
export class SilenceDetector {
  private startedAt: number | null = null;
  private lastTick: number | null = null;
  private speechMs = 0;
  private lastLoudAt: number | null = null;
  /** Length of the current unbroken run of loud frames. */
  private loudRunMs = 0;
  private smoothed: number | null = null;
  private floor: number | null = null;

  constructor(private readonly opts: SilenceOptions) {}

  update(rms: number, now: number): SilenceVerdict {
    if (this.startedAt === null) this.startedAt = now;
    const dt = this.lastTick === null ? 0 : Math.max(0, now - this.lastTick);
    this.lastTick = now;
    const frames = dt / FRAME_MS;

    // A freshly opened microphone reports exact zeros until audio arrives. That is "no data yet", not a silent
    // room: taking it as the noise floor would pin the floor at 0 and turn steady background noise into "speech".
    if (rms < NO_SIGNAL && this.floor === null) {
      return now - this.startedAt >= this.opts.noSpeechTimeoutMs ? "no_speech" : "waiting";
    }

    // Noise floor: the smoothed level's running minimum, which slowly rises again.
    const keep = Math.pow(SMOOTHING_PER_FRAME, Math.max(frames, 1));
    this.smoothed = this.smoothed === null ? rms : keep * this.smoothed + (1 - keep) * rms;
    this.floor =
      this.floor === null || this.smoothed < this.floor ? this.smoothed : this.floor * Math.pow(FLOOR_RISE_PER_FRAME, frames);

    const wasSpeaking = this.heardSpeech;
    if (rms >= this.threshold) {
      this.loudRunMs += dt;
      this.speechMs += dt;
      // Before speech is confirmed every loud frame counts (minSpeechMs filters clicks); after it, only a sound
      // as long as a syllable resets the silence timer. During continuous speech the run is long anyway.
      if (!wasSpeaking || this.loudRunMs >= (this.opts.resumeSpeechMs ?? 0)) this.lastLoudAt = now;
    } else {
      this.loudRunMs = 0;
    }

    if (!this.heardSpeech) {
      return now - this.startedAt >= this.opts.noSpeechTimeoutMs ? "no_speech" : "waiting";
    }
    // A sound is in progress: do not stop until it is clear whether it is a click or the user speaking again.
    if (this.loudRunMs > 0) return "speaking";
    return this.lastLoudAt !== null && now - this.lastLoudAt >= this.opts.silenceMs ? "stop" : "speaking";
  }

  /** The level that currently counts as speech. */
  get threshold(): number {
    const { noiseRatio, minThreshold, maxThreshold, holdRatio } = this.opts;
    const floor = this.floor ?? 0;
    const base = Math.min(maxThreshold, Math.max(minThreshold, floor * noiseRatio));
    if (!this.heardSpeech) return base;
    // The floor is capped: if speech began right at the tap, the first "noise" sample was the voice itself.
    return Math.max(minThreshold * 0.75, base * holdRatio, Math.min(floor, maxThreshold) * HOLD_ABOVE_FLOOR);
  }

  get heardSpeech(): boolean {
    return this.speechMs >= this.opts.minSpeechMs;
  }
}

/** Root-mean-square of a time-domain buffer (values in -1..1). */
export function rms(buffer: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) {
    const v = buffer[i] ?? 0;
    sum += v * v;
  }
  return buffer.length ? Math.sqrt(sum / buffer.length) : 0;
}
