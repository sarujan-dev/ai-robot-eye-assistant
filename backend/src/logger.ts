import pino from "pino";
import { env } from "./config/env.js";

/** Structured logger. Child loggers carry requestId / tabletId. Secrets are redacted. */
export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: ["req.headers.authorization", "*.token", "*.secret", "*.apiKey", "*.password"],
    censor: "[redacted]",
  },
  transport: env.NODE_ENV === "development" ? { target: "pino-pretty" } : undefined,
});
