"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { releaseOrientationLock, type Orientation } from "@/lib/orientation";

const KEY = "robot-eye.orientation";
const listeners = new Set<() => void>();

const isTouch = () => navigator.maxTouchPoints > 0;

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

/** Tablets: always the way the device is held. Laptops: the saved choice, else the window's shape. */
function read(): Orientation {
  const held: Orientation = portraitQuery().matches ? "portrait" : "landscape";
  return isTouch() ? held : (readSaved() ?? held);
}

/**
 * Robot page orientation. On tablets the robot follows the way the tablet is held (Android's own auto-rotate);
 * nothing is locked, so it is always upright. On laptops, which cannot turn, a button switches the layout between
 * landscape and portrait (remembered per device). Nothing is reloaded, so recording and playback continue.
 * Returns [orientation, toggle, toggleAvailable].
 */
export function useOrientation() {
  const orientation = useSyncExternalStore(
    subscribe,
    read,
    () => "landscape" as Orientation,
  );
  const toggleAvailable = useSyncExternalStore(
    subscribe,
    () => !isTouch(),
    () => false,
  );

  // Tablets: undo any screen lock and saved choice from the earlier rotate button, so the screen follows the tablet.
  useEffect(() => {
    if (!isTouch()) return;
    releaseOrientationLock();
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const toggle = useCallback(() => {
    const next: Orientation = read() === "landscape" ? "portrait" : "landscape";
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
    listeners.forEach((l) => l());
  }, []);

  return [orientation, toggle, toggleAvailable] as const;
}
