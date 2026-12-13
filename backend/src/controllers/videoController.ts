import { realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import type { RequestHandler } from "express";
import type { AppContext } from "../context.js";
import { AppError } from "../middleware/errors.js";

/**
 * Streams a verified chemistry lesson video from the laptop's local video library.
 *
 * The URL is signed for one session and expires (like response audio: <video> cannot send headers). The tablet
 * only knows the video ID; the file path comes from the AI service's library and must lie inside the video folder.
 * express's sendFile answers Range requests, so tablets can seek and start playback before the whole file arrives.
 */
export function videoController(ctx: AppContext) {
  const get: RequestHandler = async (req, res, next) => {
    const notFound = new AppError(404, "not_found", "Not found");
    try {
      const videoId = String(req.params.videoId ?? "");
      const sid = typeof req.query.sid === "string" ? req.query.sid : "";
      const exp = Number(req.query.exp);
      const sig = typeof req.query.sig === "string" ? req.query.sig : "";
      if (!/^chem_\d{3,6}$/.test(videoId) || !/^[a-z0-9]{10,40}$/.test(sid) || !sig) throw notFound;
      if (!ctx.signer.verify(`video:${videoId}`, sid, exp, sig)) throw notFound;
      const session = await ctx.db.session.findUnique({ where: { id: sid }, select: { endedAt: true, expiresAt: true } });
      if (!session || session.endedAt || session.expiresAt < new Date()) throw notFound;

      const chem = ctx.chemistry;
      if (!chem?.videoFile) throw notFound;
      const file = await chem.videoFile(videoId, AbortSignal.timeout(5_000)).catch(() => null);
      if (!file) throw notFound;
      const root = await realpath(resolve(ctx.env.CHEMISTRY_VIDEO_DIR)).catch(() => null);
      const real = await realpath(file.path).catch(() => null);
      if (!root || !real || !real.startsWith(root + sep) || !real.endsWith(".mp4")) throw notFound;

      res.setHeader("Cache-Control", "private, max-age=3600");
      res.sendFile(real, { dotfiles: "deny", acceptRanges: true, headers: { "Content-Type": "video/mp4" } }, (err) => {
        if (err && !res.headersSent) next(notFound);
      });
    } catch (err) {
      next(err);
    }
  };
  return { get };
}
