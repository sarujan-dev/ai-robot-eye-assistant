/** Hostile and malformed input. Each case must be refused cleanly, without internals in the response. */
import { Writable } from "node:stream";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectSocket, login, pairedTablet, registerTablet, sleep, startTestServer, submit, waitFor, type TestServer } from "./helpers.js";

const WAV = Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVEfmt "), Buffer.alloc(200)]);
let s: TestServer;
let logText = "";
beforeAll(async () => {
  // Capture everything the server logs, at the most verbose level, to check that no credential appears.
  const sink = new Writable({ write: (chunk, _enc, cb) => ((logText += chunk.toString()), cb()) });
  s = await startTestServer({ log: pino({ level: "trace" }, sink) });
});
afterAll(async () => {
  await s.stop();
});

const noInternals = (text: string) => expect(text).not.toMatch(/stack|at \w+ \(|node_modules|prisma|sqlite|\/home\//i);

describe("malformed requests", () => {
  it.each([
    ["too short", "abc"],
    ["too long", "k".repeat(129)],
    ["with spaces", "key with spaces 123"],
    ["with path characters", "../../etc/passwd"],
    ["non-ASCII", "cl\u00e9-cl\u00e9-cl\u00e9-\u00fc"],
  ])("rejects an Idempotency-Key that is %s", async (_label, key) => {
    const t = await pairedTablet(s, `idem-${Math.random().toString(36).slice(2, 8)}`);
    const res = await fetch(`${s.base}/api/voice/submit`, {
      method: "POST",
      headers: { Authorization: `Bearer ${t.token}`, "Idempotency-Key": key },
      body: (() => {
        const f = new FormData();
        f.append("audio", new Blob([new Uint8Array(WAV)], { type: "audio/wav" }), "a.wav");
        return f;
      })(),
    });
    expect(res.status).toBe(400);
    noInternals(await res.text());
  });

  it("rejects uploads with two files or unexpected fields", async () => {
    const t = await pairedTablet(s, "multi-1");
    const two = new FormData();
    two.append("audio", new Blob([new Uint8Array(WAV)]), "a.wav");
    two.append("audio", new Blob([new Uint8Array(WAV)]), "b.wav");
    const r1 = await fetch(`${s.base}/api/voice/submit`, { method: "POST", headers: { Authorization: `Bearer ${t.token}`, "Idempotency-Key": "multi-key-0001" }, body: two });
    expect(r1.status).toBeGreaterThanOrEqual(400);
    expect(r1.status).toBeLessThan(500);
    const other = new FormData();
    other.append("evil", new Blob([new Uint8Array(WAV)]), "a.wav");
    const r2 = await fetch(`${s.base}/api/voice/submit`, { method: "POST", headers: { Authorization: `Bearer ${t.token}`, "Idempotency-Key": "multi-key-0002" }, body: other });
    expect(r2.status).toBeGreaterThanOrEqual(400);
    expect(r2.status).toBeLessThan(500);
    noInternals((await r1.text()) + (await r2.text()));
  });

  it("refuses an oversized login body", async () => {
    const res = await fetch(`${s.base}/api/session/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tabletId: "x", secret: "s".repeat(64 * 1024) }),
    });
    expect(res.status).toBe(413);
    noInternals(await res.text());
  });

  it.each(["../../../etc/passwd", "..%2f..%2fdev.db", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "x' OR '1'='1"])(
    "audio URL with a forged ID %s gets a plain 404",
    async (id) => {
      const res = await fetch(`${s.base}/api/audio/${encodeURIComponent(id)}?exp=9999999999&sig=${"a".repeat(43)}`);
      expect(res.status).toBe(404);
      noInternals(await res.text());
    },
  );
});

describe("brute force", () => {
  it("login attempts are rate limited per address", async () => {
    const limited = await startTestServer();
    try {
      await registerTablet(limited, "brute-1");
      const codes: number[] = [];
      for (let i = 0; i < 25; i++) codes.push((await login(limited, `brute-${i}`, `wrong-secret-${i}-xxxxxxxx`)).res.status);
      expect(codes.slice(0, 20).every((c) => c === 401)).toBe(true);
      expect(codes.slice(20)).toContain(429);
    } finally {
      await limited.stop();
    }
  });
});

describe("live channel", () => {
  it("a tablet cannot subscribe itself to another tablet's events", async () => {
    const victim = await pairedTablet(s, "victim-1");
    const attacker = await pairedTablet(s, "attacker-1");
    const a = await connectSocket(s, attacker.token);
    // Try every plausible way of asking to join someone else's room. The server accepts no client events.
    for (const ev of ["join", "subscribe", "room:join", "session:join"]) {
      a.socket.emit(ev, `session:${victim.sessionId}`);
      a.socket.emit(ev, { room: `session:${victim.sessionId}`, sessionId: victim.sessionId });
    }
    await sleep(100);
    const v = await connectSocket(s, victim.token);
    await submit(s, victim.token);
    await waitFor(() => v.events.some((e) => e.name === "voice:error" || e.name === "voice:completed"), 5000);
    expect(a.events.filter((e) => e.data?.sessionId === victim.sessionId)).toEqual([]);
    a.socket.close();
    v.socket.close();
  });
});

describe("logs", () => {
  it("never contain tablet secrets or session tokens", async () => {
    const reg = await registerTablet(s, "logcheck-1");
    const { body } = await login(s, "logcheck-1", reg.secret);
    const c = await connectSocket(s, body.token);
    await submit(s, body.token);
    await sleep(300);
    c.socket.close();
    expect(logText.length).toBeGreaterThan(0);
    expect(logText).not.toContain(reg.secret);
    expect(logText).not.toContain(body.token);
  });
});
