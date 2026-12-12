/** Robot page layout: landscape (wide) or portrait (tall). */
export type Orientation = "landscape" | "portrait";

type Lockable = ScreenOrientation & { lock?: (o: string) => Promise<void> };

/**
 * Tries to really rotate the device screen to `orientation` (Screen Orientation API). It often cannot:
 * desktop browsers and iOS do not support locking, and Android Chrome allows it only in fullscreen. With
 * `fromTap` (inside a user tap) on a touch device, fullscreen is entered first and left again if locking
 * still fails. Never throws: the robot page switches its own layout whatever happens here.
 */
export async function lockOrientation(orientation: Orientation, fromTap: boolean): Promise<"locked" | "layout-only"> {
  const so = (typeof screen !== "undefined" ? screen.orientation : undefined) as Lockable | undefined;
  if (!so || typeof so.lock !== "function") return "layout-only";
  try {
    await so.lock(orientation);
    return "locked";
  } catch {
    /* usually: not in fullscreen, or not supported */
  }
  const touch = typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;
  if (!fromTap || !touch || !document.fullscreenEnabled || document.fullscreenElement) return "layout-only";
  let entered = false;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    entered = true;
    await so.lock(orientation);
    return "locked";
  } catch {
    if (entered && document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    return "layout-only";
  }
}
