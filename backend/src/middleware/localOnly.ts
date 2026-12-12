import type { RequestHandler } from "express";
import { AppError } from "./errors.js";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** Administrative endpoints are reachable only from the laptop itself, never from tablets. */
export const localOnly: RequestHandler = (req, _res, next) => {
  // Uses the TCP peer address; X-Forwarded-For is deliberately ignored (no proxy is trusted).
  if (LOOPBACK.has(req.socket.remoteAddress ?? "")) return next();
  next(new AppError(404, "not_found", "Not found"));
};
