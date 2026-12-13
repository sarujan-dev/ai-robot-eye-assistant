import type { AssistantError, EyeState, Language, Lesson, ServerEvent } from "@/types/assistant";
import { isLesson } from "./lesson";

export interface AssistantModel {
  eye: EyeState;
  /** Idempotency key of the request in flight (set when the upload starts). */
  clientKey: string | null;
  /** Server request ID (set when the server accepts the upload). */
  requestId: string | null;
  queuePosition: number | null;
  transcript: string | null;
  answer: string | null;
  detectedLanguage: Language | null;
  audioUrl: string | null;
  /** Visual chemistry lesson shown while the answer is spoken (replaces the eyes until it ends). */
  lesson: Lesson | null;
  error: AssistantError | null;
  /** Soft, non-error hint, e.g. "didn't hear anything". */
  notice: string | null;
  /** Wake-word mode is running: finished conversations return to waiting_wake instead of idle. */
  handsFree: boolean;
}

export const initialModel: AssistantModel = {
  eye: "inactive",
  clientKey: null,
  requestId: null,
  queuePosition: null,
  transcript: null,
  answer: null,
  detectedLanguage: null,
  audioUrl: null,
  lesson: null,
  error: null,
  notice: null,
  handsFree: false,
};

export type AssistantAction =
  /** The user tapped Enable / Resume. */
  | { type: "enable_started" }
  /** Microphone open and wake-word engine ready: hands-free mode. */
  | { type: "wake_ready" }
  /** Wake word unavailable on this device: fall back to tap-to-ask, with a notice saying why. */
  | { type: "manual_mode"; notice?: string }
  | { type: "wake_detected" }
  /** The browser stopped the microphone or the page was hidden. */
  | { type: "paused"; reason: string }
  | { type: "recording_started" }
  | { type: "recording_cancelled"; notice?: string }
  | { type: "upload_started"; clientKey: string }
  | { type: "upload_succeeded"; clientKey: string; requestId: string }
  | { type: "server_event"; event: ServerEvent }
  | { type: "playback_started" }
  | { type: "playback_ended" }
  | { type: "settle" }
  | { type: "failed"; error: AssistantError }
  | { type: "dismiss" }
  /** Development-only: force a visual state for UI review. */
  | { type: "dev_force"; eye: EyeState; patch?: Partial<AssistantModel> };

const READY_STATES: ReadonlySet<EyeState> = new Set(["idle", "completed", "error", "wake_detected"]);
const IN_FLIGHT: ReadonlySet<EyeState> = new Set(["uploading", "transcribing", "thinking", "generating_audio"]);

export function canStartRecording(eye: EyeState): boolean {
  return READY_STATES.has(eye) || eye === "speaking";
}

export function isBusy(eye: EyeState): boolean {
  return IN_FLIGHT.has(eye);
}

/** CHEMISTRY_LEARNING: a visual lesson is on screen while its narration plays (the eyes come back after it). */
export function isLearning(model: Pick<AssistantModel, "eye" | "lesson">): boolean {
  return model.eye === "speaking" && model.lesson !== null;
}

/** Where a finished or abandoned interaction goes: back to waiting for "Hey Robot", or to tap-to-ask. */
function restState(model: AssistantModel): EyeState {
  return model.handsFree ? "waiting_wake" : "idle";
}

/** An event belongs to the current request only if its requestId or clientKey matches. */
function isCurrent(model: AssistantModel, event: ServerEvent): boolean {
  if (!IN_FLIGHT.has(model.eye)) return false;
  if (model.requestId) return event.requestId === model.requestId;
  return model.clientKey !== null && event.clientKey === model.clientKey;
}

export function assistantReducer(model: AssistantModel, action: AssistantAction): AssistantModel {
  switch (action.type) {
    case "enable_started":
      if (!["inactive", "paused", "error", "idle"].includes(model.eye)) return model;
      return { ...model, eye: "starting", error: null, notice: null };

    case "wake_ready":
      if (model.eye !== "starting" && model.eye !== "paused") return model;
      return { ...model, eye: "waiting_wake", handsFree: true, error: null, notice: null };

    case "manual_mode":
      return { ...model, eye: "idle", handsFree: false, notice: action.notice ?? null };

    case "wake_detected":
      if (model.eye !== "waiting_wake") return model;
      // A new conversation turn: clear the previous one from the screen.
      return { ...initialModel, eye: "wake_detected", handsFree: true, detectedLanguage: model.detectedLanguage };

    case "paused":
      return { ...model, eye: "paused", notice: action.reason, error: null, queuePosition: null };

    case "recording_started":
      if (!canStartRecording(model.eye)) return model;
      return { ...model, eye: "listening", error: null, notice: null };

    case "recording_cancelled":
      if (model.eye !== "listening" && model.eye !== "wake_detected") return model;
      return { ...model, eye: restState(model), notice: action.notice ?? null };

    case "upload_started":
      return {
        ...initialModel,
        eye: "uploading",
        clientKey: action.clientKey,
        detectedLanguage: model.detectedLanguage,
        handsFree: model.handsFree,
      };

    case "upload_succeeded":
      if (model.clientKey !== action.clientKey || !IN_FLIGHT.has(model.eye)) return model;
      return { ...model, requestId: action.requestId };

    case "server_event": {
      const e = action.event;
      if (!isCurrent(model, e)) return model;
      const base = { ...model, requestId: e.requestId };
      switch (e.type) {
        case "voice:accepted":
          return base;
        case "voice:queued":
          return { ...base, eye: "uploading", queuePosition: e.position };
        case "voice:transcribing":
          return { ...base, eye: "transcribing", queuePosition: null };
        case "voice:thinking":
          return { ...base, eye: "thinking", queuePosition: null, transcript: e.transcript, detectedLanguage: e.language };
        case "voice:generating-audio":
          return { ...base, eye: "generating_audio", queuePosition: null };
        case "voice:completed":
          // Text-only answer (no voice output yet): done, nothing to play.
          if (!e.audioUrl) return { ...base, eye: "completed", queuePosition: null, answer: e.answerText, detectedLanguage: e.language, audioUrl: null, lesson: null };
          // Stay in generating_audio until playback actually starts: never show a false SPEAKING state.
          return { ...base, eye: "generating_audio", answer: e.answerText, detectedLanguage: e.language, audioUrl: e.audioUrl, lesson: isLesson(e.lesson) ? e.lesson : null };
        case "voice:error":
          return { ...base, eye: "error", error: { code: e.code, message: e.message, retryable: e.retryable } };
      }
      return model;
    }

    case "playback_started":
      if (!model.audioUrl) return model;
      return { ...model, eye: "speaking", error: null, notice: null };

    case "playback_ended":
      if (model.eye !== "speaking") return model;
      return { ...model, eye: "completed" };

    case "settle":
      return model.eye === "completed" ? { ...model, eye: restState(model) } : model;

    case "failed":
      return { ...model, eye: "error", error: action.error, queuePosition: null };

    case "dismiss":
      return model.eye === "error" ? { ...model, eye: restState(model), error: null } : { ...model, notice: null };

    case "dev_force":
      return { ...model, ...action.patch, eye: action.eye };
  }
}
