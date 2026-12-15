/**
 * Fitting the app to the robot's screen opening. The enclosure covers part of the tablet's edges; the covered
 * margins are measured once per tablet on the calibration screen (open https://<laptop>:4443/#fit on the tablet)
 * and kept on the device. They become the CSS variables --fit-t/r/b/l (see app/globals.css): every screen then
 * sizes itself to what remains visible.
 */
export interface Fit {
  /** Covered margins, as a percentage of the screen's height (top, bottom) or width (left, right). */
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const KEY = "robot.screenFit";
export const NO_FIT: Fit = { top: 0, right: 0, bottom: 0, left: 0 };
/** Largest margin per edge: the robot must keep at least 60% of the screen in each direction. */
export const MAX_EDGE = 20;

const clamp = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.min(MAX_EDGE, Math.max(0, Math.round(n * 2) / 2)) : 0);

export function normaliseFit(f: Partial<Fit> | null | undefined): Fit {
  return { top: clamp(f?.top), right: clamp(f?.right), bottom: clamp(f?.bottom), left: clamp(f?.left) };
}

export function loadFit(): Fit {
  try {
    return normaliseFit(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return NO_FIT;
  }
}

export function saveFit(f: Fit): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(normaliseFit(f)));
  } catch {
    /* private mode: applies for this visit only */
  }
}

/** The CSS value of one margin: never less than the device's own safe area (notches, rounded corners). */
export function fitCss(f: Fit): Record<"--fit-t" | "--fit-r" | "--fit-b" | "--fit-l", string> {
  const edge = (pct: number, unit: "dvh" | "vw", inset: string) => `max(env(safe-area-inset-${inset}, 0px), ${pct}${unit})`;
  return {
    "--fit-t": edge(f.top, "dvh", "top"),
    "--fit-r": edge(f.right, "vw", "right"),
    "--fit-b": edge(f.bottom, "dvh", "bottom"),
    "--fit-l": edge(f.left, "vw", "left"),
  };
}

export function applyFit(f: Fit, root: HTMLElement = document.documentElement): void {
  for (const [k, v] of Object.entries(fitCss(f))) root.style.setProperty(k, v);
}
