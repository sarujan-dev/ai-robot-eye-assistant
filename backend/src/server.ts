import type { AudioStore } from "./services/audioStore.js";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { Logger } from "pino";
import { Server as SocketServer } from "socket.io";
import { corsOrigins, createApp } from "./app.js";
import type { Env } from "./config/env.js";
import { createContext, type AppContext } from "./context.js";
import type { Db } from "./database/client.js";
import type { VoicePipeline } from "./services/pipeline.js";
import { setupSockets } from "./sockets/index.js";
import { SocketNotifier } from "./sockets/notifier.js";
import { readTls } from "./web.js";

export interface RunningServer {
  http: HttpServer;
  io: SocketServer;
  ctx: AppContext;
  close(): Promise<void>;
}

/** Builds the whole backend. Used by index.ts and by the integration tests. */
export async function buildServer(env: Env, log: Logger, overrides: { pipeline?: VoicePipeline | ((store: AudioStore) => VoicePipeline); db?: Db } = {}): Promise<RunningServer> {
  const io = new SocketServer({
    cors: { origin: corsOrigins(env.CORS_ORIGINS) },
    maxHttpBufferSize: 16 * 1024, // tablets send nothing meaningful over the socket
    serveClient: false,
  });
  const ctx = await createContext(env, log, new SocketNotifier(io), overrides);
  const app = createApp(ctx);
  // HTTPS when a certificate is configured (needed for the tablets' microphone); plain HTTP otherwise (dev, tests).
  const http: HttpServer =
    env.TLS_CERT_FILE && env.TLS_KEY_FILE
      ? createHttpsServer({ ...readTls(env.TLS_CERT_FILE, env.TLS_KEY_FILE), minVersion: "TLSv1.2" }, app)
      : createHttpServer(app);
  io.attach(http);
  setupSockets(io, ctx);

  return {
    http,
    io,
    ctx,
    async close() {
      ctx.cleanup.stop();
      ctx.voice.queue.close();
      await new Promise<void>((r) => io.close(() => r()));
      if (http.listening) await new Promise<void>((r) => http.close(() => r()));
      await ctx.db.$disconnect();
    },
  };
}
