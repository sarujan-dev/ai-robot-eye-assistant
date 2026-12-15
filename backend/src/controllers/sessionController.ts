import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { sessionOf } from "../middleware/auth.js";

const CreateSession = z.object({
  tabletId: z.string().min(1).max(32),
  // A 6-digit pairing code (wrong guesses lock the tablet's pairing) or a long random secret.
  secret: z.string().trim().regex(/^(\d{6}|[A-Za-z0-9_-]{16,128})$/),
});

export function sessionController(ctx: AppContext) {
  const create: RequestHandler = async (req, res, next) => {
    try {
      const body = CreateSession.parse(req.body);
      const created = await ctx.sessions.create(body.tabletId, body.secret);
      // The previous session of this tablet has ended: disconnect its sockets.
      created.endedSessionIds.forEach((id) => ctx.notifier.closeSession(id));
      ctx.log.info({ tabletId: created.context.tabletId, sessionId: created.context.sessionId }, "session created");
      res.status(201).json({
        sessionId: created.context.sessionId,
        tabletId: created.context.tabletId,
        token: created.token,
        expiresAt: created.expiresAt.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  };

  const end: RequestHandler = async (req, res, next) => {
    try {
      const s = sessionOf(req);
      await ctx.sessions.end(s.sessionId);
      ctx.notifier.closeSession(s.sessionId);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  };

  return { create, end };
}
