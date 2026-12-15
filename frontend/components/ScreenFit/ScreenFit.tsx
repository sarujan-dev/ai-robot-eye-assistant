"use client";

import { useEffect, useState } from "react";
import { applyFit, loadFit, MAX_EDGE, NO_FIT, normaliseFit, saveFit, type Fit } from "@/lib/screenFit";

const EDGES: Array<{ key: keyof Fit; label: string }> = [
  { key: "top", label: "Top" },
  { key: "bottom", label: "Bottom" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
];

const btn =
  "grid size-14 place-items-center rounded-2xl border border-boy-accent/50 bg-surface-container-high font-headline text-2xl text-on-surface active:scale-95 disabled:opacity-30";

/**
 * Applies this tablet's saved screen fit, and shows the calibration screen at #fit (an operator tool: open
 * https://<laptop>:4443/#fit on the tablet inside the robot). Move each edge until the bright frame sits just inside
 * the enclosure's opening, then Save. The setting stays on the tablet.
 */
export function ScreenFit() {
  const [open, setOpen] = useState(false);
  const [fit, setFit] = useState<Fit>(NO_FIT);

  useEffect(() => {
    const saved = loadFit();
    setFit(saved);
    applyFit(saved);
    const check = () => setOpen(window.location.hash === "#fit");
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, []);

  if (!open) return null;

  const change = (key: keyof Fit, by: number) => {
    const next = normaliseFit({ ...fit, [key]: fit[key] + by });
    setFit(next);
    applyFit(next);
  };
  const close = () => {
    history.replaceState(null, "", window.location.pathname + window.location.search);
    setOpen(false);
  };
  const save = () => {
    saveFit(fit);
    close();
  };
  const cancel = () => {
    const saved = loadFit();
    setFit(saved);
    applyFit(saved);
    close();
  };

  return (
    <div className="fixed inset-0 z-[100] bg-background text-on-surface" data-screen-fit>
      {/* The area the app will use: it must be fully visible through the robot's opening. */}
      <div
        className="absolute rounded-[12px] border-4 border-boy-glow shadow-[0_0_24px_#00e5ff]"
        style={{ top: `${fit.top}dvh`, bottom: `${fit.bottom}dvh`, left: `${fit.left}vw`, right: `${fit.right}vw` }}
        data-fit-frame
      />
      <div className="absolute inset-0 grid place-items-center p-4">
        <div className="flex max-w-xl flex-col items-center gap-4 text-center">
          <h1 className="font-headline text-2xl font-semibold">Fit the screen to the robot</h1>
          <p className="font-body text-base text-on-surface-variant">
            Move each edge until the bright frame is just inside the opening, then Save.
          </p>
          <div className="grid grid-cols-2 gap-x-8 gap-y-3">
            {EDGES.map(({ key, label }) => (
              <div key={key} className="flex items-center gap-3">
                <span className="w-16 text-right font-label text-sm">{label}</span>
                <button type="button" className={btn} onClick={() => change(key, -0.5)} disabled={fit[key] <= 0} aria-label={`${label}: less`} data-fit={`${key}-`}>
                  −
                </button>
                <span className="w-12 font-label text-sm tabular-nums">{fit[key].toFixed(1)}%</span>
                <button type="button" className={btn} onClick={() => change(key, 0.5)} disabled={fit[key] >= MAX_EDGE} aria-label={`${label}: more`} data-fit={`${key}+`}>
                  +
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={() => { setFit(NO_FIT); applyFit(NO_FIT); }} className="min-h-12 rounded-full border border-outline-variant px-6 font-label">
              Reset
            </button>
            <button type="button" onClick={cancel} className="min-h-12 rounded-full border border-outline-variant px-6 font-label">
              Cancel
            </button>
            <button type="button" onClick={save} className="min-h-12 rounded-full bg-primary-container px-8 font-label font-semibold text-on-primary-container" data-fit-save>
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
