import type { RequestHandler } from "express";
import type { AppContext } from "../context.js";
import { AppError } from "../middleware/errors.js";

/**
 * Serves response audio through short-lived signed URLs bound to the owning session.
 * <audio> elements cannot send Authorization headers, so the signature is the credential.
 */
export function audioController(ctx: AppContext) {
  const get: RequestHandler = async (req, res, next) => {
    try {
      const notFound = new AppError(404, "not_found", "Not found");
      const audioId = String(req.params.audioId ?? "");
      const exp = Number(req.query.exp);
      const sig = typeof req.query.sig === "string" ? req.query.sig : "";
      if (!/^[a-z0-9]{10,40}$/.test(audioId) || !sig) throw notFound;

      const file = await ctx.db.audioFile.findFirst({
        where: { id: audioId, kind: "response", deletedAt: null, expiresAt: { gt: new Date() } },
        include: { request: { select: { sessionId: true } } },
      });
      if (!file || !ctx.signer.verify(audioId, file.request.sessionId, exp, sig)) throw notFound;

      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Type", file.mimeType);
      // sendFile supports Range requests, which Safari needs for audio playback.
      res.sendFile(ctx.store.resolvePath(file.storagePath), { dotfiles: "deny", headers: { "Content-Type": file.mimeType } }, (err) => {
        if (err && !res.headersSent) next(notFound);
      });
    } catch (err) {
      next(err);
    }
  };
  return { get };
}
