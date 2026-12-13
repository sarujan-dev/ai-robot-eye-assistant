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
    | { type: "voice:completed"; audioUrl: string | null; answerText: string; language: Language; lesson?: Lesson }
    | { type: "voice:error"; code: string; message: string; retryable: boolean }
  );

export type LessonTemplate = "electrolysis_water" | "acid_base_titration" | "covalent_bonding";

/** A visual chemistry lesson from the server (checked there against an approved template; see docs/API.md). */
export interface Lesson {
  template: LessonTemplate;
  templateVersion: number;
  concept: string;
  topic: string;
  level: string;
  title: string;
  objective: string;
  animationType: "svg" | "video";
  /** "conceptual": a model of what happens; "lab": a simplified picture of a school practical. */
  kind: "conceptual" | "lab";
  params: Record<string, string>;
  equations: string[];
  safety: string;
  summary?: string | null;
  steps: Array<{ id: string; caption: string; narration: string }>;
  sources: Array<{ title: string; page: number }>;
  molecule?: { formula: string; name: string; bonds: number[] };
  /** When each step's narration starts in the answer audio (ms); null if unknown. */
  narrationStartsMs: number[] | null;
  /** A verified video of the same steps, streamed from the laptop. */
  video?: { url: string; cues: Array<{ step: string; startMs: number; endMs: number }>; durationMs?: number | null };
}

export interface AssistantError {
  code: string;
  message: string;
  retryable: boolean;
}

export type TransportStatus = "connecting" | "online" | "offline" | "unpaired" | "simulation";
