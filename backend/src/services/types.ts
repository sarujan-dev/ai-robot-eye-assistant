import type { Lesson } from "./chemistry.js";

export type Language = "ta" | "en" | "si";
export type LanguageChoice = Language | "auto";
export const LANGUAGE_CHOICES = ["auto", "ta", "en", "si"] as const;
/** The two robots, Cara and Mira; each has its own (female) voice. Not stored; carried with the queued job. */
export const ROBOT_IDS = ["cara", "mira"] as const;
export type RobotId = (typeof ROBOT_IDS)[number];
/** Accepted from tablets: the robot, or the names older tablet apps sent ("male" = Cara, "female" = Mira). */
export const VOICES = ["cara", "mira", "male", "female"] as const;
export type Voice = RobotId;
export function robotOf(v: string | undefined | null): RobotId {
  return v === "mira" || v === "female" ? "mira" : "cara";
}

/** The authenticated caller of a request or socket. */
export interface SessionContext {
  sessionId: string;
  /** Tablet label, e.g. "tablet-1". This is the tablet ID used in events and logs. */
  tabletId: string;
  tabletDbId: string;
}

export type RequestStatus =
  | "accepted"
  | "queued"
  | "transcribing"
  | "thinking"
  | "generating_audio"
  | "completed"
  | "error";

export const TERMINAL_STATUSES: ReadonlySet<RequestStatus> = new Set(["completed", "error"]);

/** Server → tablet events (see docs/API.md). Every event is delivered only to the owning session's room. */
export type VoiceEvent =
  | { type: "voice:accepted" }
  | { type: "voice:queued"; position: number }
  | { type: "voice:transcribing" }
  | { type: "voice:thinking"; transcript: string; language: Language }
  | { type: "voice:generating-audio" }
  | { type: "voice:completed"; audioUrl: string | null; answerText: string; language: Language; lesson?: TabletLesson }
  | { type: "voice:error"; code: string; message: string; retryable: boolean };

/** A visual lesson as sent to the tablet: video (if any) as a signed URL, never a file path. */
export type TabletLesson = Omit<Lesson, "video"> & {
  narrationStartsMs: number[] | null;
  video?: { url: string; cues: Array<{ step: string; startMs: number; endMs: number }>; durationMs?: number | null };
};

export interface EventTarget {
  requestId: string;
  clientKey: string;
  sessionId: string;
  tabletId: string;
}
