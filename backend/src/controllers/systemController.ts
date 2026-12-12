import type { RequestHandler } from "express";
import { freemem, loadavg, totalmem } from "node:os";
import type { AppContext } from "../context.js";

async function aiServiceHealth(url: string): Promise<unknown> {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok ? await res.json() : { status: "error", httpStatus: res.status };
  } catch {
    return { status: "unreachable" };
  }
}

/** Operator view of the server (localhost only). */
export function systemController(ctx: AppContext) {
  const status: RequestHandler = async (_req, res, next) => {
    try {
      const [activeSessions, aiService] = await Promise.all([ctx.sessions.countActive(), aiServiceHealth(ctx.env.AI_SERVICE_URL)]);
      res.json({
        uptimeSeconds: Math.round((Date.now() - ctx.startedAt.getTime()) / 1000),
        queue: ctx.voice.queue.stats(),
        activeSessions,
        aiService,
        resources: {
          loadAverage: loadavg(),
          memory: { freeBytes: freemem(), totalBytes: totalmem(), processRssBytes: process.memoryUsage().rss },
        },
      });
    } catch (err) {
      next(err);
    }
  };
  return { status };
}
