import type { AudioStore } from "../src/services/audioStore.js";
import Database from "better-sqlite3";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { io as ioClient, type Socket } from "socket.io-client";
import { loadEnv } from "../src/config/env.js";
import { buildServer, type RunningServer } from "../src/server.js";
import type { VoicePipeline } from "../src/services/pipeline.js";

export const ORIGIN = "http://localhost:3000";

/** A buffer that passes WebM magic-byte sniffing. */
export const FAKE_WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64, 1)]);

/** Applies the real Prisma migrations to a fresh SQLite file. */
function migrate(dbFile: string) {
  const db = new Database(dbFile);
  const dir = join(import.meta.dirname, "..", "prisma", "migrations");
  for (const m of readdirSync(dir).filter((d) => /^\d+_/.test(d)).sort()) {
    db.exec(readFileSync(join(dir, m, "migration.sql"), "utf8"));
  }
  db.close();
}

export interface TestServer extends RunningServer {
  base: string;
  tmp: string;
  stop(): Promise<void>;
}

export async function startTestServer(opts: { env?: Record<string, string>; pipeline?: VoicePipeline | ((store: AudioStore) => VoicePipeline); log?: pino.Logger } = {}): Promise<TestServer> {
  const tmp = mkdtempSync(join(tmpdir(), "robot-eye-test-"));
  const dbFile = join(tmp, "test.db");
  migrate(dbFile);
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: `file:${dbFile}`,
    STORAGE_DIR: join(tmp, "audio"),
    CORS_ORIGINS: ORIGIN,
    AI_SERVICE_URL: "http://127.0.0.1:9",
    CLAUDE_ENABLED: "off", // tests never call the real CLI
    ...opts.env,
  } as NodeJS.ProcessEnv);
  const server = await buildServer(env, opts.log ?? pino({ level: "silent" }), { pipeline: opts.pipeline });
  await new Promise<void>((r) => server.http.listen(0, "127.0.0.1", r));
  const { port } = server.http.address() as AddressInfo;
  return {
    ...server,
    base: `${env.TLS_CERT_FILE ? "https" : "http"}://127.0.0.1:${port}`,
    tmp,
    async stop() {
      await server.close();
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}

export async function registerTablet(s: TestServer, label: string) {
  return s.ctx.tablets.register(label);
}

export async function login(s: TestServer, label: string, secret: string) {
  const res = await fetch(`${s.base}/api/session/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tabletId: label, secret }),
  });
  return { res, body: (await res.json()) as { token: string; sessionId: string; tabletId: string } };
}

export async function pairedTablet(s: TestServer, label: string) {
  const { secret } = await registerTablet(s, label);
  const { body } = await login(s, label, secret);
  return { label, secret, token: body.token, sessionId: body.sessionId };
}

export function submit(s: TestServer, token: string | null, opts: { key?: string | null; audio?: Buffer; language?: string; voice?: string } = {}) {
  const form = new FormData();
  if (opts.audio !== undefined || !("audio" in opts)) {
    form.append("audio", new Blob([new Uint8Array(opts.audio ?? FAKE_WEBM)], { type: "audio/webm" }), "rec.webm");
  }
  if (opts.language) form.append("language", opts.language);
  if (opts.voice) form.append("voice", opts.voice);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.key !== null) headers["Idempotency-Key"] = opts.key ?? `key-${Math.random().toString(36).slice(2, 12)}`;
  return fetch(`${s.base}/api/voice/submit`, { method: "POST", headers, body: form });
}

/** Connects like a tablet and records every event it receives. */
export async function connectSocket(s: TestServer, token: string | null): Promise<{ socket: Socket; events: Array<{ name: string; data: any }> }> {
  const socket = ioClient(s.base, { auth: token ? { token } : {}, transports: ["websocket"], reconnection: false, forceNew: true });
  const events: Array<{ name: string; data: any }> = [];
  socket.onAny((name, data) => events.push({ name, data }));
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", (e) => reject(e));
  });
  return { socket, events };
}

export async function waitFor<T>(fn: () => T | undefined | false, timeoutMs = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
