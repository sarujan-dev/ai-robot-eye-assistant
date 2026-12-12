import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { sessionOf } from "../middleware/auth.js";
import { AppError } from "../middleware/errors.js";
import { LANGUAGE_CHOICES, VOICES } from "../services/types.js";

const IdempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);
const SubmitFields = z.object({ language: z.enum(LANGUAGE_CHOICES).default("auto"), voice: z.enum(VOICES).optional() });
const RequestId = z.string().regex(/^[a-z0-9]{10,40}$/);

export function voiceController(ctx: AppContext) {
  const submit: RequestHandler = async (req, res, next) => {
    try {
      const session = sessionOf(req);
      const key = IdempotencyKey.safeParse(req.header("Idempotency-Key"));
      if (!key.success) throw new AppError(400, "missing_idempotency_key", "Idempotency-Key header is required.");
      if (!req.file) throw new AppError(400, "missing_audio", "No recording was uploaded.");
      const fields = SubmitFields.parse(req.body ?? {});
      const result = await ctx.voice.submit(session, { audio: req.file.buffer, idempotencyKey: key.data, language: fields.language, voice: fields.voice });
      res.status(result.duplicate ? 200 : 202).json(result);
    } catch (err) {
      next(err);
    }
  };

  const status: RequestHandler = async (req, res, next) => {
    try {
      const id = RequestId.safeParse(req.params.requestId);
      if (!id.success) throw new AppError(404, "not_found", "Not found");
      res.json(await ctx.voice.status(sessionOf(req), id.data));
    } catch (err) {
      next(err);
    }
  };

  return { submit, status };
}
