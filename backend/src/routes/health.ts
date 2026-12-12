import { Router } from "express";

export const healthRouter = Router();

/** Liveness only. Deliberately reveals no versions, paths or configuration. */
healthRouter.get("/health", (_req, res) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});
