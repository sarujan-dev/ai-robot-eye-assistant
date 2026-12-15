import { readFile } from "node:fs/promises";
import { z } from "zod";
import { PipelineError } from "./pipeline.js";
import type { Language, LanguageChoice, Voice } from "./types.js";

const TranscribeResponse = z.object({
  text: z.string(),
  language: z.enum(["ta", "en", "si"]),
  languageConfidence: z.number(),
  languageSource: z.enum(["hint", "detected", "fallback"]),
  languageCandidates: z.record(z.string(), z.number()),
  durationSeconds: z.number(),
  timings: z.object({ preprocessMs: z.number(), detectMs: z.number(), transcribeMs: z.number() }),
});
export type TranscribeResult = z.infer<typeof TranscribeResponse> & { language: Language };

const ErrorBody = z.object({ error: z.string(), message: z.string().optional() }).partial();

/** User-facing messages for AI-service error codes. The service's own text is never forwarded. */
const STT_ERRORS: Record<string, { message: string; retryable: boolean }> = {
  no_speech: { message: "I didn't catch that. Please speak again.", retryable: false },
  audio_too_short: { message: "That was too short. Please speak again.", retryable: false },
  audio_too_long: { message: "That recording was too long.", retryable: false },
  unreadable_audio: { message: "The recording could not be read.", retryable: false },
  empty_audio: { message: "The recording is empty.", retryable: false },
};

/** HTTP client for the local Python AI service (speech-to-text and text-to-speech). */
export class AiServiceClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 90_000,
  ) {}

  async transcribe(audioPath: string, mimeType: string, language: LanguageChoice, signal: AbortSignal): Promise<TranscribeResult> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(await readFile(audioPath))], { type: mimeType }), "audio");
    form.append("language", language);

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/stt/transcribe`, {
        method: "POST",
        body: form,
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
      });
    } catch (err) {
      if (signal.aborted) throw signal.reason;
      throw new PipelineError("stt_unavailable", "Speech recognition is not available right now.", true);
    }

    if (!res.ok) {
      const body = ErrorBody.safeParse(await res.json().catch(() => ({})));
      const code = (body.success && body.data.error) || "stt_failed";
      const known = STT_ERRORS[code];
      if (known) throw new PipelineError(code, known.message, known.retryable);
      throw new PipelineError(res.status === 503 ? "stt_unavailable" : "stt_failed", "Speech recognition failed. Please try again.", true);
    }
    const parsed = TranscribeResponse.safeParse(await res.json());
    if (!parsed.success) throw new PipelineError("stt_failed", "Speech recognition failed. Please try again.", true);
    return parsed.data;
  }

  /** Returns WAV audio of `text` spoken in `language`, in the robot's voice (Cara or Mira) when given. */
  async synthesize(text: string, language: Language, signal: AbortSignal, voice?: Voice, segments?: string[]): Promise<{ wav: Buffer; durationMs: number | null; synthMs: number | null; segmentStartsMs: number[] | null }> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/tts/synthesize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, language, ...(voice ? { voice } : {}), ...(segments?.length ? { segments } : {}) }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
      });
    } catch {
      if (signal.aborted) throw signal.reason;
      throw new PipelineError("tts_unavailable", "Voice output is not available right now.", true);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new PipelineError(res.status === 503 ? "tts_unavailable" : "tts_failed", "Voice output failed.", true);
    }
    const wav = Buffer.from(await res.arrayBuffer());
    if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") {
      throw new PipelineError("tts_failed", "Voice output failed.", true);
    }
    const num = (h: string) => {
      const n = Number(res.headers.get(h));
      return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
    };
    const starts = (res.headers.get("x-segment-starts-ms") ?? "").split(",").map((x) => Number(x));
    const segmentStartsMs = segments?.length && starts.length === segments.length && starts.every((n) => Number.isInteger(n) && n >= 0) ? starts : null;
    return { wav, durationMs: num("x-audio-duration-ms"), synthMs: num("x-synth-ms"), segmentStartsMs };
  }
}
