import { describe, expect, it } from "vitest";
import { SilenceDetector, rms } from "@/lib/silence";

const opts = { noiseRatio: 2.5, minThreshold: 0.003, maxThreshold: 0.03, holdRatio: 0.6, silenceMs: 1500, minSpeechMs: 300, noSpeechTimeoutMs: 8000 };

/** Feeds a level for a duration in 20 ms frames; returns the last verdict. */
function feed(d: SilenceDetector, level: number, fromMs: number, durationMs: number) {
  let v = d.update(level, fromMs);
  for (let t = fromMs + 20; t <= fromMs + durationMs; t += 20) v = d.update(level, t);
  return v;
}

describe("SilenceDetector", () => {
  it("waits while quiet, before any speech", () => {
    const d = new SilenceDetector(opts);
    expect(feed(d, 0.001, 0, 3000)).toBe("waiting");
  });

  it("reports no_speech after the timeout", () => {
    const d = new SilenceDetector(opts);
    expect(feed(d, 0.001, 0, 8100)).toBe("no_speech");
  });

  it("stops after speech followed by enough silence", () => {
    const d = new SilenceDetector(opts);
    expect(feed(d, 0.1, 0, 1000)).toBe("speaking");
    expect(feed(d, 0.001, 1020, 1000)).toBe("speaking");
    expect(feed(d, 0.001, 2040, 600)).toBe("stop");
  });

  it("short pauses between words do not stop the recording", () => {
    const d = new SilenceDetector(opts);
    feed(d, 0.1, 0, 800);
    feed(d, 0.001, 820, 900);
    expect(feed(d, 0.1, 1740, 500)).toBe("speaking");
  });

  it("a click shorter than minSpeechMs does not count as speech", () => {
    const d = new SilenceDetector(opts);
    feed(d, 0.5, 0, 100);
    expect(feed(d, 0.001, 120, 3000)).toBe("waiting");
    expect(d.heardSpeech).toBe(false);
  });
});

describe("SilenceDetector adapts to the room", () => {
  it("hears a quiet speaker in a quiet room", () => {
    const d = new SilenceDetector(opts);
    feed(d, 0.0005, 0, 500); // near-silent room
    expect(feed(d, 0.006, 520, 1000)).toBe("speaking"); // soft voice, well under the old fixed 0.015
    expect(feed(d, 0.0005, 1540, 1600)).toBe("stop");
  });

  it("does not treat steady background noise as speech", () => {
    const d = new SilenceDetector(opts);
    expect(feed(d, 0.02, 0, 8100)).toBe("no_speech"); // fan / traffic: louder than the old fixed threshold
  });

  it("stops after speech in a noisy room", () => {
    const d = new SilenceDetector(opts);
    feed(d, 0.01, 0, 1000); // room noise
    expect(feed(d, 0.08, 1020, 1500)).toBe("speaking");
    expect(feed(d, 0.01, 2540, 1600)).toBe("stop"); // back to room noise only
  });

  it("does not cut off a softer ending after speech has started", () => {
    const d = new SilenceDetector(opts);
    feed(d, 0.002, 0, 500);
    feed(d, 0.05, 520, 800);
    // trailing syllables at 1/7 of the speech level: above the lowered hold threshold
    expect(feed(d, 0.007, 1340, 1600)).toBe("speaking");
  });

  it("speech straight after the tap still registers", () => {
    const d = new SilenceDetector(opts);
    expect(feed(d, 0.05, 0, 600)).toBe("speaking");
  });
});

describe("2-second automatic stop (owner's test list)", () => {
  const two = { ...opts, silenceMs: 2000, resumeSpeechMs: 80 };
  /** Runs a script of [level, ms] segments in 20 ms frames; returns the time of the first "stop" (or null). */
  function run(segments: Array<[number, number]>) {
    const d = new SilenceDetector(two);
    let t = 0;
    for (const [level, ms] of segments) {
      for (const end = t + ms; t < end; t += 20) if (d.update(level, t) === "stop") return { stopAt: t, d };
    }
    return { stopAt: null, d };
  }
  const SPEECH = 0.06;
  const QUIET = 0.0008;

  it("stops 2 s after the user stops speaking", () => {
    const { stopAt } = run([[QUIET, 400], [SPEECH, 1500], [QUIET, 3000]]);
    expect(stopAt).toBeGreaterThanOrEqual(1880 + 2000); // last speech frame starts at 1880
    expect(stopAt).toBeLessThanOrEqual(1900 + 2000 + 40);
  });

  it.each([1000, 1500, 1900])("a %i ms pause, then more speech, does not stop the recording", (pause) => {
    const { stopAt } = run([[QUIET, 400], [SPEECH, 1200], [QUIET, pause], [SPEECH, 1000], [QUIET, 1000]]);
    expect(stopAt).toBeNull();
  });

  it("several sentences with short pauses, then a 2 s stop after the last one", () => {
    const segs: Array<[number, number]> = [[QUIET, 400]];
    for (let i = 0; i < 4; i++) segs.push([SPEECH, 1500], [QUIET, i % 2 ? 1200 : 700]);
    segs.push([SPEECH, 1000], [QUIET, 3000]);
    const speechEnd = 400 + 4 * 1500 + 700 + 1200 + 700 + 1200 + 1000;
    const { stopAt } = run(segs);
    expect(stopAt).toBeGreaterThanOrEqual(speechEnd - 20 + 2000);
    expect(stopAt).toBeLessThanOrEqual(speechEnd + 2040);
  });

  it("remaining silent after the tap ends with no_speech, never a submission", () => {
    const d = new SilenceDetector(two);
    expect(feed(d, QUIET, 0, 8100)).toBe("no_speech");
    expect(d.heardSpeech).toBe(false);
  });

  it("steady background noise is not speech; speech over it still stops 2 s after it ends", () => {
    const noise = new SilenceDetector(two);
    expect(feed(noise, 0.015, 0, 8100)).toBe("no_speech");
    const { stopAt } = run([[0.015, 1000], [0.09, 1500], [0.015, 3000]]);
    expect(stopAt).toBeGreaterThanOrEqual(2480 + 2000);
    expect(stopAt).toBeLessThanOrEqual(2500 + 2040);
  });

  it("the microphone's empty first readings do not hide a noisy room", () => {
    // A freshly opened microphone reports exact zeros until audio arrives; then a fan-like noise.
    const d = new SilenceDetector(two);
    feed(d, 0, 0, 100);
    expect(feed(d, 0.0144, 120, 8100)).toBe("no_speech");
    const s2 = new SilenceDetector(two);
    feed(s2, 0, 0, 100);
    feed(s2, 0.0144, 120, 1000);
    expect(feed(s2, 0.09, 1140, 1500)).toBe("speaking");
    expect(feed(s2, 0.0144, 2660, 2100)).toBe("stop");
  });

  it("a click during the pause does not restart the countdown", () => {
    // speech ends at 1900; a 40 ms click at 2900 is ignored, so the stop still comes at ~3900
    const { stopAt } = run([[QUIET, 400], [SPEECH, 1500], [QUIET, 1000], [0.3, 40], [QUIET, 3000]]);
    expect(stopAt).toBeLessThanOrEqual(1900 + 2000 + 60);
  });

  it("speaking again just before the 2 s mark keeps recording", () => {
    const { stopAt } = run([[QUIET, 400], [SPEECH, 1500], [QUIET, 1960], [SPEECH, 800], [QUIET, 1000]]);
    expect(stopAt).toBeNull();
  });
});

describe("rms", () => {
  it("computes root mean square", () => {
    expect(rms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
    expect(rms(new Float32Array([]))).toBe(0);
  });
});
