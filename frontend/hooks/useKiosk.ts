"use client";

import { useEffect } from "react";
import { clientConfig } from "@/lib/config";
import { enterFullscreen, kioskWanted } from "@/lib/kiosk";

type Sentinel = { release(): Promise<void>; addEventListener?(type: "release", cb: () => void): void };

/**
 * Makes a tablet behave like a robot device:
 * - in a browser tab on a touch device, the first tap (and the next tap after fullscreen was left) goes
 *   fullscreen: browsers only allow this inside a tap, so it cannot happen at page load;
 * - the screen stays on while the app is visible, and the lock is taken again when the tablet wakes up
 *   (browsers drop it whenever the page is hidden).
 * Microphone permission, audio playback and the voice pipeline are untouched.
 */
export function useKiosk() {
  useEffect(() => {
    const onTap = () => {
      if (kioskWanted(clientConfig.kioskFullscreen) && !document.fullscreenElement) void enterFullscreen();
    };
    // Capture phase: runs before the tapped button's own handler, in the same tap.
    document.addEventListener("pointerup", onTap, true);
    document.addEventListener("click", onTap, true);
    return () => {
      document.removeEventListener("pointerup", onTap, true);
      document.removeEventListener("click", onTap, true);
    };
  }, []);

  useEffect(() => {
    if (!clientConfig.keepScreenOn) return;
    const wl = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<Sentinel> } }).wakeLock;
    if (!wl) return;
    let sentinel: Sentinel | null = null;
    let stopped = false;
    const acquire = async () => {
      if (stopped || sentinel || document.visibilityState !== "visible") return;
      try {
        const s = await wl.request("screen");
        if (stopped) return void s.release().catch(() => {});
        sentinel = s;
        s.addEventListener?.("release", () => {
          if (sentinel === s) sentinel = null;
        });
      } catch {
        /* not allowed right now (battery saver, hidden page): tried again on the next wake-up */
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => {});
    };
  }, []);
}
