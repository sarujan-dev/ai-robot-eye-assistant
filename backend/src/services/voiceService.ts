import type { Db } from "../database/client.js";
import { Prisma } from "../generated/prisma/client.js";
import { AppError } from "../middleware/errors.js";
import { JobTimeoutError, QueueFullError, RequestQueue, type QueueJob } from "../queue/requestQueue.js";
import type { Notifier } from "../sockets/notifier.js";
import { sniffAudio, type AudioStore } from "./audioStore.js";
import type { ConversationService } from "./conversationService.js";
import type { UrlSigner } from "./crypto.js";
import { PipelineError, type PipelineResult, type VoicePipeline } from "./pipeline.js";
import { TERMINAL_STATUSES, type EventTarget, type LanguageChoice, type RequestStatus, type SessionContext, type TabletLesson, type Voice } from "./types.js";
import type { Logger } from "pino";

export interface VoiceServiceOptions {
  audioRetentionMinutes: number;
  audioUrlTtlSeconds: number;
  queue: { concurrency: number; maxSize: number; timeoutMs: number };
}

interface Job extends QueueJob {
  target: EventTarget;
  /** Kept with the job only (no database column): the robot voice for this answer. */
  voice?: Voice;
}

/**
 * Accepts recordings, runs them through the queue and pipeline, and reports progress to the owning tablet.
 * Every lookup is scoped to the caller's session.
 */
export class VoiceService {
  readonly queue: RequestQueue<Job>;

  constructor(
    private readonly db: Db,
    private readonly store: AudioStore,
    private readonly pipeline: VoicePipeline,
    private readonly notifier: Notifier,
    private readonly conversations: ConversationService,
    private readonly signer: UrlSigner,
    private readonly opts: VoiceServiceOptions,
    private readonly log: Logger,
  ) {
    this.queue = new RequestQueue<Job>(opts.queue, (job, signal) => this.process(job, signal), {
      onWaiting: (job, ahead) => this.notifier.send(job.target, { type: "voice:queued", position: ahead }),
      onFailed: (job, err) => void this.fail(job.target, err),
    });
  }

  async submit(
    ctx: SessionContext,
    input: { audio: Buffer; idempotencyKey: string; language: LanguageChoice; voice?: Voice },
  ): Promise<{ requestId: string; status: string; position: number; duplicate: boolean }> {
    const existing = await this.findByKey(ctx.sessionId, input.idempotencyKey);
    if (existing) return { ...existing, duplicate: true };

    const sniffed = sniffAudio(input.audio);
    if (!sniffed) throw new AppError(415, "unsupported_audio", "The recording format is not supported.");

    const storagePath = await this.store.save(input.audio, sniffed.ext);
    let requestId: string;
    try {
      const created = await this.db.voiceRequest.create({
        data: {
          sessionId: ctx.sessionId,
          idempotencyKey: input.idempotencyKey,
          status: "accepted",
          languageHint: input.language,
          audioFiles: {
            create: {
              kind: "input",
              mimeType: sniffed.mime,
              sizeBytes: input.audio.length,
              storagePath,
              expiresAt: new Date(Date.now() + this.opts.audioRetentionMinutes * 60_000),
            },
          },
        },
      });
      requestId = created.id;
    } catch (err) {
      await this.store.remove(storagePath);
      // A concurrent duplicate (double tap, network retry) won the race: return that request.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const dup = await this.findByKey(ctx.sessionId, input.idempotencyKey);
        if (dup) return { ...dup, duplicate: true };
      }
      throw err;
    }

    const target: EventTarget = { requestId, clientKey: input.idempotencyKey, sessionId: ctx.sessionId, tabletId: ctx.tabletId };
    this.notifier.send(target, { type: "voice:accepted" });
    let position: number;
    try {
      position = this.queue.enqueue({ requestId, target, voice: input.voice });
    } catch (err) {
      if (err instanceof QueueFullError) {
        await this.markError(requestId, "busy", "The assistant is busy. Please try again shortly.");
        throw new AppError(503, "busy", "The assistant is busy. Please try again shortly.", true);
      }
      throw err;
    }
    if (position > 0) {
      // Conditional: if the job already started, do not move its status backwards.
      await this.db.voiceRequest.updateMany({ where: { id: requestId, status: "accepted" }, data: { status: "queued" } });
      this.notifier.send(target, { type: "voice:queued", position });
    }
    this.log.info({ requestId, tabletId: ctx.tabletId, position }, "voice request accepted");
    return { requestId, status: position > 0 ? "queued" : "accepted", position, duplicate: false };
  }

  /** Status for the owning session only; other sessions get 404, never 403 (no existence leak). */
  async status(ctx: SessionContext, requestId: string) {
    const r = await this.db.voiceRequest.findFirst({
      where: { id: requestId, sessionId: ctx.sessionId },
      include: { audioFiles: { where: { kind: "response", deletedAt: null } } },
    });
    if (!r) throw new AppError(404, "not_found", "Not found");
    const audio = r.audioFiles[0];
    return {
      requestId: r.id,
      clientKey: r.idempotencyKey,
      status: r.status,
      position: this.queue.positionOf(r.id),
      transcript: r.transcript,
      language: r.responseLanguage ?? r.detectedLanguage,
      answerText: r.responseText,
      audioUrl: audio && r.status === "completed" ? this.audioUrl(audio.id, ctx.sessionId) : null,
      error: r.errorCode ? { code: r.errorCode, message: r.errorMessage ?? "", retryable: false } : null,
    };
  }

  /** Lesson for the tablet: the video becomes a short-lived URL signed for this session only. */
  tabletLesson(lesson: NonNullable<PipelineResult["lesson"]>, sessionId: string): TabletLesson {
    const { video, ...rest } = lesson;
    if (!video) return rest;
    const exp = Math.floor(Date.now() / 1000) + this.opts.audioUrlTtlSeconds;
    const sig = this.signer.sign(`video:${video.videoId}`, sessionId, exp);
    return { ...rest, video: { url: `/api/chem/video/${video.videoId}?sid=${encodeURIComponent(sessionId)}&exp=${exp}&sig=${sig}`, cues: video.cues, durationMs: video.durationMs ?? null } };
  }

  audioUrl(audioId: string, sessionId: string): string {
    const exp = Math.floor(Date.now() / 1000) + this.opts.audioUrlTtlSeconds;
    return `/api/audio/${audioId}?exp=${exp}&sig=${this.signer.sign(audioId, sessionId, exp)}`;
  }

  /** Marks requests interrupted by a restart, so tablets can retry. */
  async recoverInterrupted(): Promise<number> {
    const { count } = await this.db.voiceRequest.updateMany({
      where: { status: { notIn: [...TERMINAL_STATUSES] } },
      data: { status: "error", errorCode: "interrupted", errorMessage: "The server restarted. Please try again." },
    });
    return count;
  }

  private async process(job: Job, signal: AbortSignal): Promise<void> {
    const started = Date.now();
    const req = await this.db.voiceRequest.findUnique({
      where: { id: job.requestId },
      include: { audioFiles: { where: { kind: "input", deletedAt: null } } },
    });
    const input = req?.audioFiles[0];
    if (!req || !input) throw new PipelineError("input_missing", "The recording is no longer available.", true);

    const t = job.target;
    try {
      const result = await this.pipeline.run(
        {
          requestId: req.id,
          sessionId: t.sessionId,
          tabletId: t.tabletId,
          audioPath: this.store.resolvePath(input.storagePath),
          audioMime: input.mimeType,
          languageHint: req.languageHint as LanguageChoice,
          voice: job.voice,
        },
        {
          metrics: async (m) => {
            await this.db.voiceRequest.update({ where: { id: req.id }, data: m });
          },
          stage: async (stage, detail) => {
            if (signal.aborted) throw signal.reason;
            await this.setStatus(req.id, stage, detail ? { transcript: detail.transcript, detectedLanguage: detail.language } : {});
            if (stage === "transcribing") this.notifier.send(t, { type: "voice:transcribing" });
            else if (stage === "thinking" && detail) this.notifier.send(t, { type: "voice:thinking", ...detail });
            else if (stage === "generating_audio") this.notifier.send(t, { type: "voice:generating-audio" });
          },
        },
        signal,
      );
      if (signal.aborted) throw signal.reason;

      const audio = await this.db.$transaction(async (tx) => {
        await tx.voiceRequest.update({
          where: { id: req.id },
          data: {
            status: "completed",
            transcript: result.transcript,
            detectedLanguage: result.detectedLanguage,
            languageConfidence: result.languageConfidence,
            responseLanguage: result.answerLanguage,
            responseText: result.answerText,
            ...result.timings,
            totalMs: Date.now() - started,
            completedAt: new Date(),
          },
        });
        if (!result.responseAudio) return null; // text-only answer
        return tx.audioFile.create({
          data: {
            requestId: req.id,
            kind: "response",
            ...result.responseAudio,
            expiresAt: new Date(Date.now() + this.opts.audioRetentionMinutes * 60_000),
          },
        });
      });
      await this.conversations.append(t.sessionId, { role: "user", text: result.transcript, language: result.detectedLanguage }, req.id);
      await this.conversations.append(t.sessionId, { role: "assistant", text: result.answerText, language: result.answerLanguage }, req.id);
      this.notifier.send(t, {
        type: "voice:completed",
        audioUrl: audio ? this.audioUrl(audio.id, t.sessionId) : null,
        answerText: result.answerText,
        language: result.answerLanguage,
        ...(result.lesson ? { lesson: this.tabletLesson(result.lesson, t.sessionId) } : {}),
      });
      if (result.lesson) this.log.info({ requestId: req.id, tabletId: t.tabletId, template: result.lesson.template, animationType: result.lesson.animationType, video: result.lesson.video?.videoId ?? null, stepTimings: Boolean(result.lesson.narrationStartsMs) }, "visual lesson sent");
      if (result.ttsError) this.log.warn({ requestId: req.id, tabletId: t.tabletId, code: result.ttsError }, "voice output failed; answer sent as text only");
      this.log.info({ requestId: req.id, tabletId: t.tabletId, totalMs: Date.now() - started }, "voice request completed");
    } finally {
      // Raw recordings are not kept once processed.
      await this.store.remove(input.storagePath).catch(() => {});
      await this.db.audioFile.update({ where: { id: input.id }, data: { deletedAt: new Date() } }).catch(() => {});
    }
  }

  private async fail(target: EventTarget, err: unknown): Promise<void> {
    let code = "internal_error";
    let message = "Something went wrong. Please try again.";
    let retryable = true;
    if (err instanceof PipelineError) {
      ({ code, message, retryable } = err);
      const detail = (err as Error & { detail?: string }).detail;
      if (detail) this.log.warn({ requestId: target.requestId, tabletId: target.tabletId, code, detail }, "pipeline stage failed");
    } else if (err instanceof JobTimeoutError) {
      code = "timeout";
      message = "The answer took too long. Please try again.";
    } else {
      this.log.error({ err, requestId: target.requestId, tabletId: target.tabletId }, "voice request failed");
    }
    await this.markError(target.requestId, code, message).catch((e) => this.log.error({ err: e }, "could not record failure"));
    this.notifier.send(target, { type: "voice:error", code, message, retryable });
    this.log.warn({ requestId: target.requestId, tabletId: target.tabletId, code }, "voice request ended with error");
  }

  private async findByKey(sessionId: string, idempotencyKey: string) {
    const r = await this.db.voiceRequest.findUnique({
      where: { sessionId_idempotencyKey: { sessionId, idempotencyKey } },
      select: { id: true, status: true },
    });
    return r ? { requestId: r.id, status: r.status, position: this.queue.positionOf(r.id) ?? 0 } : null;
  }

  private setStatus(id: string, status: RequestStatus, extra: { transcript?: string; detectedLanguage?: string } = {}) {
    return this.db.voiceRequest.update({ where: { id }, data: { status, ...extra } });
  }

  private markError(id: string, code: string, message: string) {
    return this.db.voiceRequest.update({ where: { id }, data: { status: "error", errorCode: code, errorMessage: message, completedAt: new Date() } });
  }
}
