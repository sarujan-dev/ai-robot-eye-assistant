import type { Request, RequestHandler } from "express";
import type { SessionService } from "../services/sessionService.js";
import type { SessionContext } from "../services/types.js";
import { AppError } from "./errors.js";

declare module "express-serve-static-core" {
  interface Request {
    session?: SessionContext;
  }
}

export function bearerToken(req: Request): string | null {
  const h = req.headers.authorization;
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

/** Requires a valid session token. Being on the same Wi-Fi grants nothing. */
export function requireSession(sessions: SessionService): RequestHandler {
  return async (req, _res, next) => {
    try {
      const ctx = await sessions.authenticate(bearerToken(req));
      if (!ctx) return next(new AppError(401, "unauthorized", "The session has ended. Please reconnect."));
      req.session = ctx;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function sessionOf(req: Request): SessionContext {
  if (!req.session) throw new AppError(401, "unauthorized", "The session has ended. Please reconnect.");
  return req.session;
}
