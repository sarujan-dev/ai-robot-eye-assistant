import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectSocket, login, ORIGIN, pairedTablet, registerTablet, startTestServer, submit, waitFor, type TestServer } from "./helpers.js";

let s: TestServer;
beforeAll(async () => {
  s = await startTestServer();
});
afterAll(async () => {
  await s.stop();
});

describe("health and HTTP hardening", () => {
  it("returns only status and time, with security headers", async () => {
    const res = await fetch(`${s.base}/api/health`);
    expect(res.status).toBe(200);
    expect(Object.keys(await res.json()).sort()).toEqual(["status", "time"]);
    expect(res.headers.get("x-powered-by")).toBeNull();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("CORS: allows the configured origin and refuses others", async () => {
    const ok = await fetch(`${s.base}/api/health`, { method: "OPTIONS", headers: { Origin: ORIGIN } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const bad = await fetch(`${s.base}/api/health`, { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
    expect(bad.status).toBe(403);
  });

  it("unknown routes return a sanitized 404", async () => {
    const res = await fetch(`${s.base}/api/nope`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found", message: "Not found" });
  });

  it("malformed JSON returns 400 without internals", async () => {
    const res = await fetch(`${s.base}/api/session/create`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad" });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).not.toMatch(/at |\/home\/|stack/i);
  });
});

describe("tablet sessions", () => {
  it("rejects unknown tablets, wrong secrets and disabled tablets with the same response", async () => {
    const { secret } = await registerTablet(s, "auth-a");
    const unknown = await login(s, "nobody", secret);
    const wrong = await login(s, "auth-a", "x".repeat(43));
    await s.ctx.tablets.setEnabled("auth-a", false);
    const disabled = await login(s, "auth-a", secret);
    for (const r of [unknown, wrong, disabled]) {
      expect(r.res.status).toBe(401);
      expect(r.body).toEqual({ error: "invalid_credentials", message: "This tablet is not paired with the server.", retryable: false });
    }
  });

  it("pairs with a 6-digit code and locks a tablet's pairing after 10 wrong codes", async () => {
    const { secret } = await s.ctx.tablets.register("code-a");
    expect(secret).toMatch(/^\d{6}$/);
    const sessions = s.ctx.sessions;
    const wrongCode = secret === "000000" ? "000001" : "000000";
    const attempt = (code: string) => sessions.create("code-a", code).then(() => 201, (e: { status: number }) => e.status);
    for (let i = 0; i < 9; i++) expect(await attempt(wrongCode)).toBe(401);
    expect(await attempt(secret)).toBe(201); // a correct code resets the count
    for (let i = 0; i < 10; i++) expect(await attempt(wrongCode)).toBe(401);
    expect(await attempt(secret)).toBe(429); // locked, even for the right code
    expect((await login(s, "code-a", secret)).res.status).toBe(429);
    await expect(sessions.create("nobody", wrongCode)).rejects.toMatchObject({ status: 401 }); // unknown names lock nothing
  });

  it("validates the request body", async () => {
    const res = await fetch(`${s.base}/api/session/create`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tabletId: "x" }) });
    expect(res.status).toBe(400);
  });

  it("creates a session and stores only hashes", async () => {
    const t = await pairedTablet(s, "auth-b");
    expect(t.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    const row = await s.ctx.db.session.findUniqueOrThrow({ where: { id: t.sessionId } });
    expect(row.tokenHash).not.toContain(t.token);
    const tablet = await s.ctx.db.tablet.findUniqueOrThrow({ where: { label: "auth-b" } });
    expect(tablet.secretHash).not.toBe(t.secret);
  });

  it("a new login ends the previous session and disconnects its socket", async () => {
    const t = await pairedTablet(s, "auth-c");
    const { socket } = await connectSocket(s, t.token);
    const disconnected = new Promise<void>((r) => socket.once("disconnect", () => r()));
    const second = await login(s, "auth-c", t.secret);
    expect(second.res.status).toBe(201);
    await disconnected;
    expect((await submit(s, t.token)).status).toBe(401);
    expect((await submit(s, second.body.token)).status).toBe(202);
  });

  it("ending a session invalidates its token", async () => {
    const t = await pairedTablet(s, "auth-d");
    const end = await fetch(`${s.base}/api/session/end`, { method: "POST", headers: { Authorization: `Bearer ${t.token}` } });
    expect(end.status).toBe(204);
    expect((await submit(s, t.token)).status).toBe(401);
  });

  it("rejects sockets without a valid token", async () => {
    await expect(connectSocket(s, null)).rejects.toThrow(/unauthorized/);
    await expect(connectSocket(s, "not-a-real-token")).rejects.toThrow(/unauthorized/);
  });
});

describe("voice submission", () => {
  it("requires authentication", async () => {
    expect((await submit(s, null)).status).toBe(401);
  });

  it("requires an Idempotency-Key", async () => {
    const t = await pairedTablet(s, "sub-a");
    const res = await submit(s, t.token, { key: null });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("missing_idempotency_key");
  });

  it("rejects non-audio by content, whatever the declared type", async () => {
    const t = await pairedTablet(s, "sub-b");
    const res = await submit(s, t.token, { audio: Buffer.from("#!/bin/sh\nrm -rf /\n".padEnd(64, " ")) });
    expect(res.status).toBe(415);
    expect(readdirSync(join(s.tmp, "audio"))).toHaveLength(0);
  });

  it("rejects recordings over the size limit", async () => {
    const t = await pairedTablet(s, "sub-c");
    const big = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(6 * 1024 * 1024)]);
    const res = await submit(s, t.token, { audio: big });
    expect(res.status).toBe(413);
  });

  it("rejects an invalid language", async () => {
    const t = await pairedTablet(s, "sub-d");
    expect((await submit(s, t.token, { language: "fr" })).status).toBe(400);
  });

  it("accepts audio, reports an honest error when the speech service is down, and deletes the recording", async () => {
    const t = await pairedTablet(s, "sub-e");
    const { socket, events } = await connectSocket(s, t.token);
    const res = await submit(s, t.token, { key: "flow-key-123", language: "ta" });
    expect(res.status).toBe(202);
    const { requestId } = await res.json();

    const err = await waitFor(() => events.find((e) => e.name === "voice:error"));
    expect(err.data).toMatchObject({ requestId, clientKey: "flow-key-123", tabletId: "sub-e", sessionId: t.sessionId, code: "stt_unavailable", retryable: true }); // helpers point AI_SERVICE_URL at a closed port
    expect(events[0]!.name).toBe("voice:accepted");

    const row = await s.ctx.db.voiceRequest.findUniqueOrThrow({ where: { id: requestId }, include: { audioFiles: true } });
    expect(row.status).toBe("error");
    expect(row.languageHint).toBe("ta");
    expect(row.audioFiles[0]!.deletedAt).not.toBeNull();
    expect(existsSync(join(s.tmp, "audio", row.audioFiles[0]!.storagePath))).toBe(false);
    socket.close();
  });

  it("is idempotent: the same key returns the same request", async () => {
    const t = await pairedTablet(s, "sub-f");
    const [a, b] = await Promise.all([submit(s, t.token, { key: "same-key-001" }), submit(s, t.token, { key: "same-key-001" })]);
    const [ja, jb] = [await a.json(), await b.json()];
    expect(ja.requestId).toBe(jb.requestId);
    expect([a.status, b.status].sort()).toEqual([200, 202]);
    expect(await s.ctx.db.voiceRequest.count({ where: { idempotencyKey: "same-key-001" } })).toBe(1);
  });
});

describe("status and admin endpoints", () => {
  it("only the owning session can read a request's status", async () => {
    const a = await pairedTablet(s, "own-a");
    const b = await pairedTablet(s, "own-b");
    const { requestId } = await (await submit(s, a.token)).json();
    const mine = await fetch(`${s.base}/api/voice/status/${requestId}`, { headers: { Authorization: `Bearer ${a.token}` } });
    expect(mine.status).toBe(200);
    expect((await mine.json()).requestId).toBe(requestId);
    const theirs = await fetch(`${s.base}/api/voice/status/${requestId}`, { headers: { Authorization: `Bearer ${b.token}` } });
    expect(theirs.status).toBe(404);
  });

  it("system status is available from localhost", async () => {
    const res = await fetch(`${s.base}/api/system/status`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.queue).toMatchObject({ concurrency: 1 }); // default: one question at a time (owner decision)
    expect(body.aiService).toEqual({ status: "unreachable" });
    expect(JSON.stringify(body)).not.toMatch(/DATABASE_URL|secret|token/i);
  });
});

describe("rate limiting", () => {
  it("limits submissions per session", async () => {
    const limited = await (await import("./helpers.js")).startTestServer({ env: { RATE_LIMIT_PER_MINUTE: "2" } });
    try {
      const t = await pairedTablet(limited, "rl-a");
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await submit(limited, t.token)).status);
      expect(codes).toEqual([202, 202, 429]);
    } finally {
      await limited.stop();
    }
  });
});

describe("localOnly", () => {
  it("hides admin endpoints from non-loopback addresses", async () => {
    const { localOnly } = await import("../src/middleware/localOnly.js");
    const run = (addr: string) =>
      new Promise<unknown>((resolve) => localOnly({ socket: { remoteAddress: addr } } as never, {} as never, (err?: unknown) => resolve(err)));
    expect(await run("127.0.0.1")).toBeUndefined();
    expect(await run("::1")).toBeUndefined();
    expect(await run("192.168.1.20")).toMatchObject({ status: 404 });
  });
});
