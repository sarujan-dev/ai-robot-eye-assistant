/** Keeps the tablet screen on while the assistant is enabled, where the browser supports it. */
let lock: { release(): Promise<void> } | null = null;

export async function keepScreenOn(): Promise<boolean> {
  const wl = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
  if (!wl || document.visibilityState !== "visible") return false;
  try {
    lock = await wl.request("screen");
    return true;
  } catch {
    return false;
  }
}

export function allowScreenOff(): void {
  void lock?.release().catch(() => {});
  lock = null;
}
