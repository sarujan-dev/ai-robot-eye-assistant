import type { Gate } from "../queue/gate.js";
import type { Lesson } from "./chemistry.js";
import type { Language, LanguageChoice, Voice } from "./types.js";

/** A failure the tablet may see. `message` must be safe to display. */
export class PipelineError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message);
  }
}

export interface PipelineInput {
  requestId: string;
  sessionId: string;
  tabletId: string;
  /** Absolute path of the uploaded recording. */
  audioPath: string;
  audioMime: string;
  languageHint: LanguageChoice;
  /** The robot (Cara or Mira): its name in the answers and its voice; omitted = Cara. */
  voice?: Voice;
}

export interface StageMetrics {
  preprocessMs?: number;
  sttMs?: number;
  llmMs?: number;
  ttsMs?: number;
  transcript?: string;
  detectedLanguage?: Language;
  languageConfidence?: number;
}

export interface PipelineHooks {
  stage(stage: "transcribing" | "thinking" | "generating_audio", detail?: { transcript: string; language: Language }): Promise<void>;
  /** Persists measurements as each stage finishes, so failed requests still keep their timings. */
  metrics(m: StageMetrics): Promise<void>;
}

export interface PipelineResult {
  transcript: string;
  detectedLanguage: Language;
  languageConfidence: number | null;
  answerText: string;
  answerLanguage: Language;
  /** Response audio written by the pipeline, relative to the audio store. Null: text-only answer (no voice output configured). */
  responseAudio: { storagePath: string; mimeType: string; sizeBytes: number; durationMs: number | null } | null;
  timings: { preprocessMs?: number; sttMs?: number; llmMs?: number; ttsMs?: number };
  /** Set when voice output failed and the answer was delivered as text only. */
  ttsError?: string;
  /** Visual chemistry lesson; `narrationStartsMs[i]` is when step i's narration starts in the response audio. */
  lesson?: Lesson & { narrationStartsMs: number[] | null };
}

/** Speech → answer → speech. */
export interface VoicePipeline {
  run(input: PipelineInput, hooks: PipelineHooks, signal: AbortSignal): Promise<PipelineResult>;
}

// ---------- stage providers ----------

export interface Transcript {
  text: string;
  language: Language;
  confidence: number;
  preprocessMs: number;
  sttMs: number;
}

export interface SpeechRecognizer {
  transcribe(input: PipelineInput, signal: AbortSignal): Promise<Transcript>;
}

export interface AnswerProvider {
  /** Phase 5: Claude Code CLI adapter. */
  answer(input: { sessionId: string; requestId: string; question: string; language: Language; robot?: Voice }, signal: AbortSignal): Promise<{ text: string; language: Language; lesson?: Lesson; segments?: string[] }>;
}

export interface SpeechSynthesizer {
  /** Phase 6: TTS via the AI service. */
  /** With `segments`, speaks them one after another in one file and reports where each starts. */
  synthesize(input: { requestId: string; text: string; language: Language; voice?: Voice; segments?: string[] }, signal: AbortSignal): Promise<NonNullable<PipelineResult["responseAudio"]> & { segmentStartsMs?: number[] | null }>;
}

/** Stand-in for a stage that is not built yet: fails honestly, never fakes output. */
export class NotReadyStage implements AnswerProvider, SpeechSynthesizer, SpeechRecognizer {
  constructor(private readonly what: string) {}
  private fail(): never {
    throw new PipelineError("not_ready", `${this.what} is not set up yet.`, false);
  }
  async answer(): Promise<never> {
    this.fail();
  }
  async synthesize(): Promise<never> {
    this.fail();
  }
  async transcribe(): Promise<never> {
    this.fail();
  }
}

function gated<T>(gate: Gate | undefined, signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  return gate ? gate.run(signal, fn) : fn();
}

/** Runs STT → answer → TTS, reporting each stage to the tablet as it starts. Without a synthesizer the answer is text-only. */
export class StagedPipeline implements VoicePipeline {
  constructor(
    private readonly stt: SpeechRecognizer,
    private readonly answerer: AnswerProvider,
    private readonly tts: SpeechSynthesizer | null,
    /** Optional one-at-a-time gates for CPU-heavy stages, so requests can overlap in the other stages. */
    private readonly gates: { stt?: Gate; tts?: Gate } = {},
  ) {}

  async run(input: PipelineInput, hooks: PipelineHooks, signal: AbortSignal): Promise<PipelineResult> {
    await hooks.stage("transcribing");
    const t = await gated(this.gates.stt, signal, () => this.stt.transcribe(input, signal));
    await hooks.metrics({
      preprocessMs: t.preprocessMs,
      sttMs: t.sttMs,
      transcript: t.text,
      detectedLanguage: t.language,
      languageConfidence: t.confidence,
    });

    await hooks.stage("thinking", { transcript: t.text, language: t.language });
    const llmStart = Date.now();
    const answer = await this.answerer.answer({ sessionId: input.sessionId, requestId: input.requestId, question: t.text, language: t.language, robot: input.voice ?? "cara" }, signal);
    const llmMs = Date.now() - llmStart;
    await hooks.metrics({ llmMs });

    let audio: PipelineResult["responseAudio"] = null;
    let starts: number[] | null = null;
    let ttsMs: number | undefined;
    let ttsError: string | undefined;
    if (this.tts) {
      await hooks.stage("generating_audio");
      const ttsStart = Date.now();
      try {
        const tts = this.tts;
        const segments = answer.lesson ? answer.segments : undefined;
        const out = await gated(this.gates.tts, signal, () => tts.synthesize({ requestId: input.requestId, text: answer.text, language: answer.language, voice: input.voice ?? "cara", ...(segments ? { segments } : {}) }, signal));
        const { segmentStartsMs, ...file } = out;
        audio = file;
        if (segments && segmentStartsMs?.length === segments.length) starts = segmentStartsMs;
      } catch (err) {
        if (signal.aborted) throw signal.reason;
        // The answer is still worth showing: deliver it as text rather than failing the whole request.
        ttsError = err instanceof PipelineError ? err.code : "tts_failed";
      }
      ttsMs = Date.now() - ttsStart;
    }

    return {
      transcript: t.text,
      detectedLanguage: t.language,
      languageConfidence: t.confidence,
      answerText: answer.text,
      answerLanguage: answer.language,
      responseAudio: audio,
      timings: { preprocessMs: t.preprocessMs, sttMs: t.sttMs, llmMs, ttsMs },
      ...(ttsError ? { ttsError } : {}),
      // Without step timings (no voice output) the tablet still shows the lesson, stepping by itself.
      ...(answer.lesson ? { lesson: { ...answer.lesson, narrationStartsMs: starts } } : {}),
    };
  }
}

/** Speech recognition through the local Python AI service. */
export class AiServiceRecognizer implements SpeechRecognizer {
  constructor(private readonly client: { transcribe: (path: string, mime: string, lang: LanguageChoice, signal: AbortSignal) => Promise<{ text: string; language: Language; languageConfidence: number; timings: { preprocessMs: number; detectMs: number; transcribeMs: number } }> }) {}

  async transcribe(input: PipelineInput, signal: AbortSignal): Promise<Transcript> {
    const r = await this.client.transcribe(input.audioPath, input.audioMime, input.languageHint, signal);
    return {
      text: r.text,
      language: r.language,
      confidence: r.languageConfidence,
      preprocessMs: r.timings.preprocessMs,
      sttMs: r.timings.detectMs + r.timings.transcribeMs,
    };
  }
}

/** Voice output through the local Python AI service (Piper); the audio is stored for signed playback URLs. */
export class AiServiceSynthesizer implements SpeechSynthesizer {
  constructor(
    private readonly client: { synthesize: (text: string, language: Language, signal: AbortSignal, voice?: Voice, segments?: string[]) => Promise<{ wav: Buffer; durationMs: number | null; segmentStartsMs?: number[] | null }> },
    private readonly store: { save: (data: Buffer, ext: string) => Promise<string> },
  ) {}

  async synthesize(input: { requestId: string; text: string; language: Language; voice?: Voice; segments?: string[] }, signal: AbortSignal) {
    const { wav, durationMs, segmentStartsMs } = await this.client.synthesize(input.text, input.language, signal, input.voice, input.segments);
    const storagePath = await this.store.save(wav, ".wav");
    return { storagePath, mimeType: "audio/wav", sizeBytes: wav.length, durationMs, segmentStartsMs: segmentStartsMs ?? null };
  }
}
