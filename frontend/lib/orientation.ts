/** Robot page layout: landscape (wide) or portrait (tall). */
export type Orientation = "landscape" | "portrait";

/** Releases a screen-orientation lock (left by an earlier version), so the screen turns with the device again. */
export function releaseOrientationLock(): void {
  try {
    (
      screen.orientation as
        (ScreenOrientation & { unlock?: () => void }) | undefined
    )?.unlock?.();
  } catch {
    /* not supported or not locked */
  }
}
