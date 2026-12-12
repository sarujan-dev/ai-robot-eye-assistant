import type { Server } from "socket.io";
import type { AppContext } from "../context.js";
import { sessionRoom } from "./notifier.js";

/**
 * Socket.IO is receive-only for tablets: they get status events for their own session.
 * The handshake must carry a valid session token (auth.token); otherwise the connection is refused.
 */
export function setupSockets(io: Server, ctx: AppContext): void {
  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth as { token?: unknown })?.token;
      const session = await ctx.sessions.authenticate(typeof token === "string" ? token : null);
      if (!session) return next(new Error("unauthorized"));
      socket.data.session = session;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const s = socket.data.session as { sessionId: string; tabletId: string };
    void socket.join(sessionRoom(s.sessionId));
    ctx.log.debug({ tabletId: s.tabletId, sessionId: s.sessionId }, "tablet socket connected");
    // Tablets send nothing over the socket; any client event is ignored.
    socket.onAny(() => {});
    socket.on("disconnect", (reason) => ctx.log.debug({ tabletId: s.tabletId, reason }, "tablet socket disconnected"));
  });
}
