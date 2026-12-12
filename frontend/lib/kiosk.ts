/**
 * Robot-device presentation in a normal browser tab. A web page cannot hide the browser by itself: it may only
 * ask for fullscreen during a user tap, and the user (or Android) can always leave it again. Installed as an app
 * (manifest display "fullscreen"), the browser interface is gone from the start and none of this is needed.
 */

/** Installed app (home-screen icon), already without browser controls. */
export function runningAsApp(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches;
}

let pending: Promise<boolean> | null = null;

/**
 * Asks for fullscreen (hiding the address bar, tabs and Android's navigation bar where the browser allows it).
 * Must run inside a tap. Requests made by the same tap share one promise, because a tap allows only one.
 */
export function enterFullscreen(): Promise<boolean> {
  if (typeof document === "undefined" || !document.fullscreenEnabled) return Promise.resolve(false);
  if (document.fullscreenElement) return Promise.resolve(true);
  pending ??= document.documentElement
    .requestFullscreen({ navigationUI: "hide" })
    .then(() => true)
    .catch(() => false)
    .finally(() => setTimeout(() => (pending = null), 0));
  return pending;
}

/** Whether taps should bring the app (back) to fullscreen: on touch devices by default, never as an installed app. */
export function kioskWanted(mode: "touch" | "always" | "off"): boolean {
  if (mode === "off" || runningAsApp()) return false;
  return mode === "always" || navigator.maxTouchPoints > 0;
}
