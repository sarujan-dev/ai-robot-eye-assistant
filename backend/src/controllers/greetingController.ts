import type { RequestHandler } from "express";
import type { AppContext } from "../context.js";
import { AppError } from "../middleware/errors.js";
import { greeting } from "../services/robotPersona.js";
import { robotOf, VOICES, type Language, type Voice } from "../services/types.js";

/** GET /api/greeting/:language — the wake-word greeting as WAV (session required). */
export function greetingController(ctx: AppContext) {
  const get: RequestHandler = async (req, res, next) => {
    try {
      const language = String(req.params.language ?? "");
      if (!["en", "ta", "si"].includes(language)) throw new AppError(400, "invalid_language", "Language must be ta, en or si.");
      const voiceParam = typeof req.query.voice === "string" ? req.query.voice : undefined;
      if (voiceParam !== undefined && !(VOICES as readonly string[]).includes(voiceParam)) throw new AppError(400, "invalid_voice", "Voice must be cara or mira.");
      const voice: Voice = robotOf(voiceParam);
      if (!ctx.greetings.enabled) throw new AppError(503, "tts_unavailable", "Voice output is not available right now.", true);
      let wav: Buffer;
      try {
        wav = await ctx.greetings.get(language as Language, voice);
      } catch {
        throw new AppError(503, "tts_unavailable", "Voice output is not available right now.", true);
      }
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("X-Greeting-Text", encodeURIComponent(greeting(voice, language as Language)));
      res.end(wav);
    } catch (err) {
      next(err);
    }
  };
  return { get };
}
