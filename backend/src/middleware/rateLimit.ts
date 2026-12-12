import type { Request, RequestHandler } from "express";
import { AppError } from "./errors.js";

/**
 * Fixed-window in-memory rate limiter (single-process server, so no shared store is needed).
 * `key` picks what is limited, e.g. the session or the client IP.
 */
export function rateLimit(opts: { limit: number; windowMs: number; key: (req: Request) => string; name: string }): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, opts.windowMs);
  sweep.unref();

  return (req, res, next) => {
    const now = Date.now();
    const k = `${opts.name}:${opts.key(req)}`;
    let entry = hits.get(k);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + opts.windowMs };
      hits.set(k, entry);
    }
    entry.count++;
    if (entry.count > opts.limit) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000));
      return next(new AppError(429, "rate_limited", "Too many requests. Please wait a moment.", true));
    }
    next();
  };
}

export function clientIp(req: Request): string {
  return req.socket.remoteAddress ?? "unknown";
}
