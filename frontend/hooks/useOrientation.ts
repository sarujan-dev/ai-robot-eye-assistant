"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { lockOrientation, type Orientation } from "@/lib/orientation";

const KEY = "robot-eye.orientation";
const listeners = new Set<() => void>();

function readSaved(): Orientation | null {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "landscape" || v === "portrait" ? v : null;
  } catch {
    return null;
  }
}

const portraitQuery = () => window.matchMedia("(orientation: portrait)");

function subscribe(cb: () => void) {
  listeners.add(cb);
  const mq = portraitQuery();
  mq.addEventListener("change", cb);
  return () => {
    listeners.delete(cb);
    mq.removeEventListener("change", cb);
  };
}

/** The saved choice, or (before the first tap) the way the device is currently held. */
function read(): Orientation {
  return readSaved() ?? (portraitQuery().matches ? "portrait" : "landscape");
}

/**
 * Robot page orientation, remembered on this tablet (each tablet keeps its own). Toggling switches the layout
 * at once and also tries to rotate the physical screen; when the device cannot be rotated, the layout alone
 * takes the chosen shape. Nothing is reloaded, so recording and playback continue.
 */
export function useOrientation() {
  const orientation = useSyncExternalStore(subscribe, read, () => "landscape" as Orientation);

  // Reopened robot page: re-apply a saved choice (works where locking needs no tap, e.g. an installed app).
  useEffect(() => {
    const saved = readSaved();
    if (saved) void lockOrientation(saved, false);
  }, []);

  const toggle = useCallback(() => {
    const next: Orientation = read() === "landscape" ? "portrait" : "landscape";
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
    listeners.forEach((l) => l());
    void lockOrientation(next, true);
  }, []);

  return [orientation, toggle] as const;
}
