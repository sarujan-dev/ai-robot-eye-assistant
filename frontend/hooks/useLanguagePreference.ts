"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { LanguageChoice } from "@/types/assistant";

const KEY = "robot-eye.language";
const VALID: readonly LanguageChoice[] = ["auto", "ta", "en", "si"];
const listeners = new Set<() => void>();

function read(): LanguageChoice {
  try {
    const v = window.localStorage.getItem(KEY) as LanguageChoice | null;
    return v && VALID.includes(v) ? v : "auto";
  } catch {
    return "auto";
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Manual language choice for this tablet, kept across reloads. "auto" means use Whisper's detection. */
export function useLanguagePreference() {
  const language = useSyncExternalStore(subscribe, read, () => "auto" as LanguageChoice);
  const setLanguage = useCallback((next: LanguageChoice) => {
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
    listeners.forEach((l) => l());
  }, []);
  return [language, setLanguage] as const;
}
