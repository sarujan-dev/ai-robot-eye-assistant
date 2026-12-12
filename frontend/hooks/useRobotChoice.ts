"use client";

import { useCallback, useSyncExternalStore } from "react";
import { ROBOTS, type Robot } from "@/lib/robot";

const KEY = "robot-eye.robot";
const listeners = new Set<() => void>();

function read(): Robot | null {
  try {
    const v = window.localStorage.getItem(KEY) as Robot | null;
    return v && ROBOTS.includes(v) ? v : null;
  } catch {
    return null;
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The robot chosen on this device (null = show the selection screen), kept across reloads. */
export function useRobotChoice() {
  const robot = useSyncExternalStore(subscribe, read, () => null);
  const setRobot = useCallback((next: Robot | null) => {
    try {
      if (next) window.localStorage.setItem(KEY, next);
      else window.localStorage.removeItem(KEY);
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
    listeners.forEach((l) => l());
  }, []);
  return [robot, setRobot] as const;
}
