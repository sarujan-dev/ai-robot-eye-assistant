import { describe, expect, it } from "vitest";
import { fitCss, MAX_EDGE, normaliseFit } from "@/lib/screenFit";

describe("screen fit (robot enclosure)", () => {
  it("keeps margins in half-percent steps between 0 and the maximum, ignoring bad input", () => {
    expect(normaliseFit({ top: 3.26, right: -4, bottom: 99, left: Number.NaN })).toEqual({ top: 3.5, right: 0, bottom: MAX_EDGE, left: 0 });
    expect(normaliseFit(null)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(normaliseFit({ top: "5" as unknown as number })).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it("never covers less than the device's own safe area", () => {
    expect(fitCss({ top: 4, right: 2.5, bottom: 0, left: 1 })).toEqual({
      "--fit-t": "max(env(safe-area-inset-top, 0px), 4dvh)",
      "--fit-r": "max(env(safe-area-inset-right, 0px), 2.5vw)",
      "--fit-b": "max(env(safe-area-inset-bottom, 0px), 0dvh)",
      "--fit-l": "max(env(safe-area-inset-left, 0px), 1vw)",
    });
  });
});
