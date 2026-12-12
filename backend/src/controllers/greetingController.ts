import type { RequestHandler } from "express";
import type { AppContext } from "../context.js";
import { AppError } from "../middleware/errors.js";
import { GREETINGS } from "../services/greetingService.js";
import type { Language } from "../services/types.js";

/** GET /api/greeting/:language — the wake-word greeting as WAV (session required). */
export function greetingController(ctx: AppContext) {
  const get: RequestHandler = async (req, res, next) => {
    try {
      const language = String(req.params.language ?? "");
      if (!(language in GREETINGS)) throw new AppError(400, "invalid_language", "Language must be ta, en or si.");
      if (!ctx.greetings.enabled) throw new AppError(503, "tts_unavailable", "Voice output is not available right now.", true);
      let wav: Buffer;
      try {
        wav = await ctx.greetings.get(language as Language);
      } catch {
        throw new AppError(503, "tts_unavailable", "Voice output is not available right now.", true);
      }
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("X-Greeting-Text", encodeURIComponent(GREETINGS[language as Language]));
      res.end(wav);
    } catch (err) {
      next(err);
    }
  };
  return { get };
}
