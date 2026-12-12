import type { ErrorRequestHandler, RequestHandler } from "express";
import multer from "multer";
import { ZodError } from "zod";
import { logger } from "../logger.js";

/** An error that is safe to show to clients: a stable code and a plain message, never internals. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: "not_found", message: "Not found" });
};

/** Final error handler: logs details server-side and returns a sanitized body. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.code, message: err.message, retryable: err.retryable });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: "invalid_request", message: "The request is invalid." });
    return;
  }
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    res.status(tooBig ? 413 : 400).json({
      error: tooBig ? "audio_too_large" : "invalid_upload",
      message: tooBig ? "The recording is too large." : "The upload is invalid.",
    });
    return;
  }
  if (err?.type === "entity.too.large") {
    res.status(413).json({ error: "payload_too_large", message: "The request is too large." });
    return;
  }
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: "invalid_json", message: "The request body is not valid JSON." });
    return;
  }
  logger.error({ err, path: req.path }, "unhandled error");
  res.status(500).json({ error: "internal_error", message: "Something went wrong." });
};
