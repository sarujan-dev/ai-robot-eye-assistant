/**
 * Staged pipeline + AI-service client, against a stand-in HTTP server that plays the AI service's role.
 * (The real service is exercised by ai-service tests and the live end-to-end test.)
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiServiceClient } from "../src/services/aiServiceClient.js";
import { AiServiceRecognizer, AiServiceSynthesizer, NotReadyStage, PipelineError, StagedPipeline, type StageMetrics } from "../src/services/pipeline.js";
import { connectSocket, pairedTablet, startTestServer, submit, waitFor } from "./helpers.js";

let mode: "ok" | "no_speech" | "down" | "garbage" = "ok";
let ttsMode: "ok" | "down" = "ok";
let lastTts: { text?: string; language?: string; voice?: string } = {};
/** A minimal valid WAV: 44-byte header + 0.1 s of silence at 8 kHz. */
function wav(): Buffer {
  const data = Buffer.alloc(1600);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(8000, 24);
  h.writeUInt32LE(16000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
let lastLanguage = "";
let ai: Server;
let aiUrl: string;

beforeAll(async () => {
  ai = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/tts/synthesize") {
        lastTts = JSON.parse(body);
        if (ttsMode === "down") return void res.writeHead(503, { "Content-Type": "application/json" }).end('{"error":"tts_unavailable"}');
        return void res.writeHead(200, { "Content-Type": "audio/wav", "X-Audio-Duration-Ms": "100", "X-Synth-Ms": "12" }).end(wav());
      }
      lastLanguage = /name="language"\r\n\r\n(\w+)/.exec(body)?.[1] ?? "";
      res.setHeader("Content-Type", "application/json");
      if (mode === "down") return void res.writeHead(503).end(JSON.stringify({ error: "stt_unavailable", message: "internal detail" }));
      if (mode === "no_speech") return void res.writeHead(422).end(JSON.stringify({ error: "no_speech", message: "internal detail" }));
      if (mode === "garbage") return void res.end(JSON.stringify({ hello: "world" }));
      res.end(
        JSON.stringify({
          text: "வணக்கம் எப்படி இருக்கிறீர்கள்",
          language: "ta",
          languageConfidence: 0.93,
          languageSource: "detected",
          languageCandidates: { ta: 0.8, en: 0.05, si: 0.01 },
          durationSeconds: 2.1,
          timings: { preprocessMs: 40, detectMs: 300, transcribeMs: 900 },
        }),
      );
    });
  });
  await new Promise<void>((r) => ai.listen(0, "127.0.0.1", r));
  aiUrl = `http://127.0.0.1:${(ai.address() as AddressInfo).port}`;
});
afterAll(() => {
  ai.close();
});

function input() {
  const dir = mkdtempSync(join(tmpdir(), "pipe-"));
  const audioPath = join(dir, "a.webm");
  writeFileSync(audioPath, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]));
  return { requestId: "r1", sessionId: "s1", tabletId: "t1", audioPath, audioMime: "audio/webm", languageHint: "auto" as const };
}

function recorder() {
  const stages: string[] = [];
  const metrics: StageMetrics[] = [];
  return {
    stages,
    metrics,
    hooks: {
      stage: async (s: string) => void stages.push(s),
      metrics: async (m: StageMetrics) => void metrics.push(m),
    },
  };
}

describe("StagedPipeline with the AI-service recognizer", () => {
  const pipeline = () =>
    new StagedPipeline(new AiServiceRecognizer(new AiServiceClient(aiUrl)), new NotReadyStage("Answering"), new NotReadyStage("Voice output"));

  it("transcribes, records STT metrics, then stops honestly at the answer stage", async () => {
    mode = "ok";
    const r = recorder();
    const err = await pipeline().run({ ...input(), languageHint: "si" }, r.hooks as never, new AbortController().signal).catch((e) => e);
    expect(err).toBeInstanceOf(PipelineError);
    expect(err.code).toBe("not_ready");
    expect(err.message).toBe("Answering is not set up yet.");
    expect(r.stages).toEqual(["transcribing", "thinking"]);
    expect(r.metrics[0]).toEqual({ preprocessMs: 40, sttMs: 1200, transcript: "வணக்கம் எப்படி இருக்கிறீர்கள்", detectedLanguage: "ta", languageConfidence: 0.93 });
    expect(lastLanguage).toBe("si"); // the tablet's language choice is passed through
  });

  it("maps no_speech to a friendly, non-retryable error without leaking service text", async () => {
    mode = "no_speech";
    const err = await pipeline().run(input(), recorder().hooks as never, new AbortController().signal).catch((e) => e);
    expect(err).toMatchObject({ code: "no_speech", retryable: false, message: "I didn't catch that. Please speak again." });
  });

  it("reports an unavailable service as retryable", async () => {
    mode = "down";
    const err = await pipeline().run(input(), recorder().hooks as never, new AbortController().signal).catch((e) => e);
    expect(err).toMatchObject({ code: "stt_unavailable", retryable: true });
    expect(err.message).not.toContain("internal detail");
  });

  it("rejects a malformed service response", async () => {
    mode = "garbage";
    const err = await pipeline().run(input(), recorder().hooks as never, new AbortController().signal).catch((e) => e);
    expect(err).toMatchObject({ code: "stt_failed" });
  });

  it("reports a refused connection as unavailable", async () => {
    const p = new StagedPipeline(new AiServiceRecognizer(new AiServiceClient("http://127.0.0.1:9")), new NotReadyStage("a"), new NotReadyStage("b"));
    const err = await p.run(input(), recorder().hooks as never, new AbortController().signal).catch((e) => e);
    expect(err).toMatchObject({ code: "stt_unavailable", retryable: true });
  });
});

describe("through the server", () => {
  it("the tablet sees the transcript, then the honest not_ready error; timings are stored", async () => {
    mode = "ok";
    const s = await startTestServer({ env: { AI_SERVICE_URL: aiUrl } });
    try {
      const t = await pairedTablet(s, "stt-1");
      const { socket, events } = await connectSocket(s, t.token);
      const { requestId } = await (await submit(s, t.token)).json();
      await waitFor(() => events.find((e) => e.name === "voice:error"));
      expect(events.map((e) => e.name)).toEqual(["voice:accepted", "voice:transcribing", "voice:thinking", "voice:error"]);
      expect(events[2]!.data).toMatchObject({ transcript: "வணக்கம் எப்படி இருக்கிறீர்கள்", language: "ta" });
      const row = await s.ctx.db.voiceRequest.findUniqueOrThrow({ where: { id: requestId } });
      expect(row).toMatchObject({ status: "error", errorCode: "not_ready", transcript: "வணக்கம் எப்படி இருக்கிறீர்கள்", detectedLanguage: "ta", sttMs: 1200, preprocessMs: 40 });
      socket.close();
    } finally {
      await s.stop();
    }
  });
});

describe("text-only answers (until voice output exists)", () => {
  it("completes with the answer and no audio, and saves the conversation", async () => {
    mode = "ok";
    const answerer = { answer: async (q: { question: string; language: "ta" | "en" | "si" }) => ({ text: `ANSWER(${q.question})`, language: q.language }) };
    const s = await startTestServer({
      pipeline: new StagedPipeline(new AiServiceRecognizer(new AiServiceClient(aiUrl)), answerer, null),
    });
    try {
      const t = await pairedTablet(s, "txt-1");
      const { socket, events } = await connectSocket(s, t.token);
      const { requestId } = await (await submit(s, t.token)).json();
      const done = await waitFor(() => events.find((e) => e.name === "voice:completed"));
      expect(events.map((e) => e.name)).toEqual(["voice:accepted", "voice:transcribing", "voice:thinking", "voice:completed"]);
      expect(done.data).toMatchObject({ requestId, audioUrl: null, answerText: "ANSWER(வணக்கம் எப்படி இருக்கிறீர்கள்)", language: "ta" });
      const row = await s.ctx.db.voiceRequest.findUniqueOrThrow({ where: { id: requestId }, include: { audioFiles: true } });
      expect(row.status).toBe("completed");
      expect(row.audioFiles.filter((f) => f.kind === "response")).toHaveLength(0);
      const status = await (await fetch(`${s.base}/api/voice/status/${requestId}`, { headers: { Authorization: `Bearer ${t.token}` } })).json();
      expect(status).toMatchObject({ status: "completed", audioUrl: null, answerText: "ANSWER(வணக்கம் எப்படி இருக்கிறீர்கள்)" });
      expect(await s.ctx.conversations.history(t.sessionId, 5)).toHaveLength(2);
      socket.close();
    } finally {
      await s.stop();
    }
  });
});

describe("voice output", () => {
  const answerer = { answer: async (q: { language: "ta" | "en" | "si" }) => ({ text: "நல்லது, நன்றி!", language: q.language }) };
  function server() {
    const client = new AiServiceClient(aiUrl);
    return startTestServer({ pipeline: (store) => new StagedPipeline(new AiServiceRecognizer(client), answerer, new AiServiceSynthesizer(client, store)) });
  }

  it("speaks the answer: generating-audio stage, signed WAV URL, playable only by the owner", async () => {
    mode = "ok";
    ttsMode = "ok";
    const s = await server();
    try {
      const t = await pairedTablet(s, "tts-1");
      const other = await pairedTablet(s, "tts-2");
      const { socket, events } = await connectSocket(s, t.token);
      await submit(s, t.token);
      const done = await waitFor(() => events.find((e) => e.name === "voice:completed"));
      expect(events.map((e) => e.name)).toEqual(["voice:accepted", "voice:transcribing", "voice:thinking", "voice:generating-audio", "voice:completed"]);
      expect(lastTts).toEqual({ text: "நல்லது, நன்றி!", language: "ta", voice: "cara" }); // no robot given: Cara
      const url = new URL(done.data.audioUrl as string, s.base);
      const audio = await fetch(url);
      expect(audio.status).toBe(200);
      expect(audio.headers.get("content-type")).toBe("audio/wav");
      expect(Buffer.from(await audio.arrayBuffer()).toString("ascii", 0, 4)).toBe("RIFF");
      // A tampered signature (e.g. another tablet guessing) gets nothing.
      url.searchParams.set("sig", "x".repeat(43));
      expect((await fetch(url, { headers: { Authorization: `Bearer ${other.token}` } })).status).toBe(404);
      const row = await s.ctx.db.voiceRequest.findFirstOrThrow({ where: { sessionId: t.sessionId }, include: { audioFiles: true } });
      expect(row.ttsMs).not.toBeNull();
      expect(row.audioFiles.find((f) => f.kind === "response")).toMatchObject({ mimeType: "audio/wav", durationMs: 100 });
      socket.close();
    } finally {
      await s.stop();
    }
  });

  it("answers in the robot's voice: Mira's tablet gets Mira's voice; an older app's \"female\" means Mira; a bad voice is refused", async () => {
    mode = "ok";
    ttsMode = "ok";
    const s = await server();
    try {
      const t = await pairedTablet(s, "tts-voice");
      const { socket, events } = await connectSocket(s, t.token);
      expect((await submit(s, t.token, { voice: "robot" })).status).toBe(400);
      expect((await submit(s, t.token, { voice: "mira" })).status).toBe(202);
      await waitFor(() => events.find((e) => e.name === "voice:completed"));
      expect(lastTts).toEqual({ text: "நல்லது, நன்றி!", language: "ta", voice: "mira" });
      events.length = 0;
      expect((await submit(s, t.token, { voice: "female" })).status).toBe(202);
      await waitFor(() => events.find((e) => e.name === "voice:completed"));
      expect(lastTts).toEqual({ text: "நல்லது, நன்றி!", language: "ta", voice: "mira" });
      events.length = 0;
      expect((await submit(s, t.token, { voice: "male" })).status).toBe(202);
      await waitFor(() => events.find((e) => e.name === "voice:completed"));
      expect(lastTts.voice).toBe("cara"); // never a male voice
      socket.close();
    } finally {
      await s.stop();
    }
  });

  it("if voice output fails, the answer still arrives as text", async () => {
    mode = "ok";
    ttsMode = "down";
    const s = await server();
    try {
      const t = await pairedTablet(s, "tts-3");
      const { socket, events } = await connectSocket(s, t.token);
      await submit(s, t.token);
      const done = await waitFor(() => events.find((e) => e.name === "voice:completed"));
      expect(done.data).toMatchObject({ audioUrl: null, answerText: "நல்லது, நன்றி!" });
      socket.close();
    } finally {
      ttsMode = "ok";
      await s.stop();
    }
  });
});
