export type Language = "ta" | "en" | "si";
export type LanguageChoice = Language | "auto";

export const LANGUAGES: readonly Language[] = ["ta", "en", "si"] as const;

/** Visual states of the robot. Each one is driven by a real microphone, detector, player or server event. */
export type EyeState =
  /** Hands-free not enabled yet: browsers need one tap before the microphone and sound may start. */
  | "inactive"
  /** Opening the microphone and loading the on-device wake-word engine. */
  | "starting"
  /** Microphone on; only the on-device detector hears it, waiting for "Hey Robot". */
  | "waiting_wake"
  /** "Hey Robot" detected: greeting is playing. */
  | "wake_detected"
  /** The browser stopped the microphone (tab hidden, screen locked, permission revoked): needs a tap. */
  | "paused"
  /** Manual mode (wake word unavailable on this device, or the development simulator): tap to ask. */
  | "idle"
  | "listening"
  | "uploading"
  | "transcribing"
  | "thinking"
  | "generating_audio"
  | "speaking"
  | "completed"
  | "error";

/** Fields every server event carries (see docs/API.md). */
interface EventBase {
  requestId: string;
  /** Echo of the client's Idempotency-Key, so events that beat the HTTP response can still be matched. */
  clientKey: string;
  tabletId: string;
  sessionId: string;
}

export type ServerEvent = EventBase &
  (
    | { type: "voice:accepted" }
    | { type: "voice:queued"; position: number }
    | { type: "voice:transcribing" }
    | { type: "voice:thinking"; transcript: string; language: Language }
    | { type: "voice:generating-audio" }
    | { type: "voice:completed"; audioUrl: string | null; answerText: string; language: Language }
    | { type: "voice:error"; code: string; message: string; retryable: boolean }
  );

export interface AssistantError {
  code: string;
  message: string;
  retryable: boolean;
}

export type TransportStatus = "connecting" | "online" | "offline" | "unpaired" | "simulation";
