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

describe("rms", () => {
  it("computes root mean square", () => {
    expect(rms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
    expect(rms(new Float32Array([]))).toBe(0);
  });
});
