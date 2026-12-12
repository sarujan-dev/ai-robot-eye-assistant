import express, { type Express } from "express";
import type { AppContext } from "./context.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { apiRouter } from "./routes/index.js";
import { serveFrontend } from "./web.js";

export function corsOrigins(raw: string): string[] {
  return raw.split(",").map((o) => o.trim()).filter(Boolean);
}

export function createApp(ctx: AppContext): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false);

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  // Strict CORS: only the configured frontend origins.
  const allowed = new Set(corsOrigins(ctx.env.CORS_ORIGINS));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const ok = Boolean(origin && allowed.has(origin));
    if (ok) {
      res.setHeader("Access-Control-Allow-Origin", origin!);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") return void res.sendStatus(ok ? 204 : 403);
    next();
  });

  app.use(express.json({ limit: "16kb" }));
  app.use("/api", apiRouter(ctx));
  if (ctx.env.FRONTEND_DIR) serveFrontend(app, ctx.env.FRONTEND_DIR);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
