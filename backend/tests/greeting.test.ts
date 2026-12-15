/** GET /api/greeting/:language — the wake-word greeting audio. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pairedTablet, startTestServer, type TestServer } from "./helpers.js";

const WAV = Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVEfmt "), Buffer.alloc(64, 1)]);
let ai: Server;
let calls: Array<{ text: string; language: string }> = [];
let failNext = false;
let s: TestServer;

beforeAll(async () => {
  ai = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url !== "/tts/synthesize") return void res.writeHead(404).end();
      if (failNext) {
        failNext = false;
        return void res.writeHead(503).end();
      }
      calls.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "audio/wav", "X-Audio-Duration-Ms": "900", "X-Synth-Ms": "100" }).end(WAV);
    });
  });
  await new Promise<void>((r) => ai.listen(0, "127.0.0.1", r));
  s = await startTestServer({ env: { AI_SERVICE_URL: `http://127.0.0.1:${(ai.address() as AddressInfo).port}` } });
});
afterAll(async () => {
  await s.stop();
  ai.close();
});

const get = (token: string | null, lang: string) =>
  fetch(`${s.base}/api/greeting/${lang}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

describe("greeting audio", () => {
  it("requires a session", async () => {
    expect((await get(null, "en")).status).toBe(401);
  });

  it("rejects unknown languages", async () => {
    const t = await pairedTablet(s, "greet-1");
    for (const lang of ["fr", "..%2f..", "auto"]) expect((await get(t.token, lang)).status).toBe(400);
  });

  it("makes each language's greeting with the voice engine once, in that language, then serves it from memory", async () => {
    const t = await pairedTablet(s, "greet-2");
    calls = [];
    for (const lang of ["ta", "en", "ta", "en", "si"]) {
      const res = await get(t.token, lang);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("audio/wav");
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString()).toBe("RIFF");
    }
    expect(calls).toEqual([
      { text: "வணக்கம்! நான் காரா. இன்று நீங்கள் எதைக் கற்க விரும்புகிறீர்கள்?", language: "ta", voice: "cara" },
      { text: "Hello! I'm Cara. What would you like to learn today?", language: "en", voice: "cara" },
      { text: "ආයුබෝවන්! මම කාරා. අද ඔබ ඉගෙන ගන්න කැමති මොනවාද?", language: "si", voice: "cara" },
    ]);
    const mira = await fetch(`${s.base}/api/greeting/en?voice=mira`, { headers: { Authorization: `Bearer ${t.token}` } });
    expect(decodeURIComponent(mira.headers.get("x-greeting-text") ?? "")).toBe("Hello! I'm Mira. What would you like to learn today?");
  });

  it("reports the voice service being down honestly, and recovers on the next request", async () => {
    const fresh = await startTestServer({ env: { AI_SERVICE_URL: `http://127.0.0.1:${(ai.address() as AddressInfo).port}` } });
    try {
      const t = await pairedTablet(fresh, "greet-3");
      failNext = true;
      const down = await fetch(`${fresh.base}/api/greeting/en`, { headers: { Authorization: `Bearer ${t.token}` } });
      expect(down.status).toBe(503);
      expect((await down.json()).error).toBe("tts_unavailable");
      const up = await fetch(`${fresh.base}/api/greeting/en`, { headers: { Authorization: `Bearer ${t.token}` } });
      expect(up.status).toBe(200);
    } finally {
      await fresh.stop();
    }
  });
});
