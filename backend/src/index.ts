import { env } from "./config/env.js";
import { logger } from "./logger.js";
import { buildServer } from "./server.js";
import { createSetupServer } from "./web.js";

const server = await buildServer(env, logger);

const interrupted = await server.ctx.voice.recoverInterrupted();
if (interrupted) logger.warn({ count: interrupted }, "requests interrupted by the last shutdown were marked as failed");
await server.ctx.cleanup.sweep();
server.ctx.greetings.prewarm();
server.ctx.cleanup.start();

if ((await server.ctx.db.tablet.count()) === 0) {
  logger.warn("no tablets registered yet: run `npm run tablet -- add tablet-1`");
}

const tls = Boolean(env.TLS_CERT_FILE);
server.http.listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT, https: tls, app: Boolean(env.FRONTEND_DIR) }, "backend listening");
});

// Plain-HTTP setup port: certificate download + redirect to HTTPS. Only meaningful when HTTPS is on.
const setup = tls && env.SETUP_HTTP_PORT ? createSetupServer({ httpsPort: env.PORT, caFile: env.TLS_CA_FILE }) : null;
setup?.listen(env.SETUP_HTTP_PORT, env.HOST, () => logger.info({ port: env.SETUP_HTTP_PORT }, "setup page listening (HTTP)"));

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  logger.info("shutting down");
  setup?.close();
  await server.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
