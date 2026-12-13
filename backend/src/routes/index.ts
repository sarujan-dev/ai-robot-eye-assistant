import { Router } from "express";
import multer from "multer";
import { audioController } from "../controllers/audioController.js";
import { greetingController } from "../controllers/greetingController.js";
import { sessionController } from "../controllers/sessionController.js";
import { systemController } from "../controllers/systemController.js";
import { videoController } from "../controllers/videoController.js";
import { voiceController } from "../controllers/voiceController.js";
import type { AppContext } from "../context.js";
import { requireSession } from "../middleware/auth.js";
import { localOnly } from "../middleware/localOnly.js";
import { clientIp, rateLimit } from "../middleware/rateLimit.js";
import { healthRouter } from "./health.js";

export function apiRouter(ctx: AppContext): Router {
  const r = Router();
  const auth = requireSession(ctx.sessions);
  const session = sessionController(ctx);
  const voice = voiceController(ctx);
  const audio = audioController(ctx);
  const system = systemController(ctx);
  const greeting = greetingController(ctx);
  const video = videoController(ctx);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: ctx.env.MAX_UPLOAD_BYTES, files: 1, fields: 4, fieldSize: 64, parts: 6 },
  });

  const loginLimit = rateLimit({ name: "login", limit: 20, windowMs: 60_000, key: clientIp });
  const submitLimit = rateLimit({
    name: "submit",
    limit: ctx.env.RATE_LIMIT_PER_MINUTE,
    windowMs: 60_000,
    key: (req) => req.session?.sessionId ?? clientIp(req),
  });
  const readLimit = rateLimit({ name: "read", limit: 240, windowMs: 60_000, key: clientIp });

  r.use(healthRouter);
  r.post("/session/create", loginLimit, session.create);
  r.post("/session/end", auth, session.end);
  r.post("/voice/submit", auth, submitLimit, upload.single("audio"), voice.submit);
  r.get("/voice/status/:requestId", readLimit, auth, voice.status);
  r.get("/audio/:audioId", readLimit, audio.get);
  r.get("/chem/video/:videoId", readLimit, video.get);
  r.get("/greeting/:language", readLimit, auth, greeting.get);
  r.get("/system/status", localOnly, system.status);
  return r;
}
