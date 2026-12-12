import type { Language, LanguageChoice, ServerEvent, TransportStatus } from "@/types/assistant";
import type { RobotVoice } from "@/lib/robot";

export class TransportError extends Error {
  constructor(
    public readonly code: string,
    public readonly retryable = true,
  ) {
    super(code);
  }
}

export interface SubmitInput {
  audio: Blob;
  mimeType: string;
  clientKey: string;
  language: LanguageChoice;
  /** The selected robot's voice (Boy Robot = male, Girl Robot = female). */
  voice?: RobotVoice;
  /** Diagnostics only: why recording ended, and its length. */
  stopReason?: "silence" | "no_speech" | "max_duration" | "manual";
  recordedMs?: number;
}

/** How the UI talks to the server. The UI never knows which implementation it has. */
export interface AssistantTransport {
  readonly kind: "backend" | "simulation";
  subscribe(listener: (event: ServerEvent) => void): () => void;
  onStatus(listener: (status: TransportStatus) => void): () => void;
  submit(input: SubmitInput): Promise<{ requestId: string }>;
  /** The wake-word greeting audio for a language, as a playable URL; null if voice output is unavailable. */
  greeting?(language: Language, voice?: RobotVoice): Promise<string | null>;
  /** Pairs this tablet with the server (backend transport only). */
  pair?(tabletId: string, secret: string): Promise<void>;
  /** Forgets this device's pairing and session (Sign Out). It must be paired again with its ID and code. */
  unpair?(): void;
  dispose(): void;
}

/** True only in `next dev` with `?sim` in the URL. Production builds drop the simulator code entirely. */
export function simulationRequested(): boolean {
  return process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).has("sim");
}

export async function createTransport(): Promise<AssistantTransport> {
  if (process.env.NODE_ENV === "development" && simulationRequested()) {
    const { createSimulatedTransport } = await import("./dev/simulatedTransport");
    return createSimulatedTransport();
  }
  const { createBackendTransport } = await import("./backendTransport");
  return createBackendTransport();
}
