/**
 * End-to-end routing and isolation with a TEST-ONLY pipeline double.
 * The double stands in for Phases 4–7 so the success path (events, history, audio URL) can be verified now.
 * It is never used outside tests.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PipelineHooks, PipelineInput, PipelineResult, VoicePipeline } from "../src/services/pipeline.js";
import { connectSocket, pairedTablet, sleep, startTestServer, submit, waitFor, type TestServer } from "./helpers.js";

const WAV = Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVEfmt "), Buffer.alloc(64)]);

class TestPipeline implements VoicePipeline {
  delayMs = 50;
  seen: PipelineInput[] = [];
  constructor(private readonly storageDir: () => string) {}
  async run(input: PipelineInput, hooks: PipelineHooks): Promise<PipelineResult> {
    this.seen.push(input);
    await hooks.stage("transcribing");
    await sleep(this.delayMs);
    const transcript = `question from ${input.tabletId}`;
    await hooks.stage("thinking", { transcript, language: "ta" });
    await sleep(this.delayMs);
    await hooks.stage("generating_audio");
    const storagePath = `resp-${input.requestId}.wav`;
    writeFileSync(join(this.storageDir(), storagePath), WAV);
    return {
      transcript,
      detectedLanguage: "ta",
      languageConfidence: 0.9,
      answerText: `answer for ${input.tabletId}`,
      answerLanguage: "ta",
      responseAudio: { storagePath, mimeType: "audio/wav", sizeBytes: WAV.length, durationMs: 1000 },
      timings: { sttMs: 1, llmMs: 1, ttsMs: 1 },
    };
  }
}

let s: TestServer;
let pipeline: TestPipeline;
beforeAll(async () => {
  pipeline = new TestPipeline(() => s.ctx.store.root);
  // The sequential queue is tested explicitly here; the parallel default is tested below.
  s = await startTestServer({ pipeline, env: { QUEUE_CONCURRENCY: "1" } });
});
afterAll(async () => {
  await s.stop();
});

describe("full event flow (test pipeline)", () => {
  it("emits every stage in order, stores history, and serves the audio via a signed URL", async () => {
    const t = await pairedTablet(s, "flow-1");
    const { socket, events } = await connectSocket(s, t.token);
    const { requestId } = await (await submit(s, t.token, { key: "flow-key-0001" })).json();
    const done = await waitFor(() => events.find((e) => e.name === "voice:completed"));

    expect(events.map((e) => e.name)).toEqual(["voice:accepted", "voice:transcribing", "voice:thinking", "voice:generating-audio", "voice:completed"]);
    expect(done.data).toMatchObject({ requestId, clientKey: "flow-key-0001", tabletId: "flow-1", answerText: "answer for flow-1", language: "ta" });

    const audio = await fetch(`${s.base}${done.data.audioUrl}`);
    expect(audio.status).toBe(200);
    expect(audio.headers.get("content-type")).toContain("audio/wav");
    expect(audio.headers.get("cache-control")).toContain("no-store");

    const history = await s.ctx.conversations.history(t.sessionId, 5);
    expect(history).toEqual([
      { role: "user", text: "question from flow-1", language: "ta" },
      { role: "assistant", text: "answer for flow-1", language: "ta" },
    ]);
    socket.close();
  });

  it("rejects tampered, foreign-session and expired audio URLs", async () => {
    const t = await pairedTablet(s, "flow-2");
    const { socket, events } = await connectSocket(s, t.token);
    await submit(s, t.token);
    const done = await waitFor(() => events.find((e) => e.name === "voice:completed"));
    const url = new URL(done.data.audioUrl, s.base);
    const audioId = url.pathname.split("/").pop()!;

    const tampered = new URL(url);
    tampered.searchParams.set("sig", "A".repeat(43));
    expect((await fetch(tampered)).status).toBe(404);

    const other = await pairedTablet(s, "flow-3");
    const exp = Number(url.searchParams.get("exp"));
    const foreign = `${s.base}/api/audio/${audioId}?exp=${exp}&sig=${s.ctx.signer.sign(audioId, other.sessionId, exp)}`;
    expect((await fetch(foreign)).status).toBe(404);

    const past = Math.floor(Date.now() / 1000) - 5;
    const expired = `${s.base}/api/audio/${audioId}?exp=${past}&sig=${s.ctx.signer.sign(audioId, t.sessionId, past)}`;
    expect((await fetch(expired)).status).toBe(404);
    socket.close();
  });
});

describe("four-tablet isolation", () => {
  it("each tablet receives only its own events, in queue order, with its own history", async () => {
    pipeline.delayMs = 40;
    const tablets = await Promise.all([1, 2, 3, 4].map((n) => pairedTablet(s, `iso-${n}`)));
    const sockets = await Promise.all(tablets.map((t) => connectSocket(s, t.token)));

    const responses = await Promise.all(tablets.map((t, i) => submit(s, t.token, { key: `iso-key-000${i}` })));
    const ids = await Promise.all(responses.map(async (r) => (await r.json()).requestId as string));

    await waitFor(() => sockets.every((c) => c.events.some((e) => e.name === "voice:completed")), 5000);

    sockets.forEach((c, i) => {
      // Every event this tablet saw belongs to its own request and session.
      for (const e of c.events) {
        expect(e.data.requestId).toBe(ids[i]);
        expect(e.data.tabletId).toBe(`iso-${i + 1}`);
        expect(e.data.sessionId).toBe(tablets[i]!.sessionId);
      }
      expect(c.events.find((e) => e.name === "voice:completed")!.data.answerText).toBe(`answer for iso-${i + 1}`);
    });

    // Sequential queue: later submissions were told how many requests were ahead.
    const queued = sockets.map((c) => c.events.filter((e) => e.name === "voice:queued").map((e) => e.data.position));
    expect(queued.flat().length).toBeGreaterThan(0);
    expect(Math.max(...queued.flat())).toBeLessThanOrEqual(3);

    for (const [i, t] of tablets.entries()) {
      const h = await s.ctx.conversations.history(t.sessionId, 10);
      expect(h.map((m) => m.text)).toEqual([`question from iso-${i + 1}`, `answer for iso-${i + 1}`]);
    }
    sockets.forEach((c) => c.socket.close());
  });
});

describe("four-tablet isolation with requests in parallel (the default)", () => {
  it("four simultaneous requests overlap, and each tablet still gets only its own events and history", async () => {
    let active = 0;
    let maxActive = 0;
    const slow = new TestPipeline(() => par.ctx.store.root);
    const original = slow.run.bind(slow);
    slow.run = async (input, hooks) => {
      active++;
      maxActive = Math.max(maxActive, active);
      try {
        return await original(input, hooks);
      } finally {
        active--;
      }
    };
    const par = await startTestServer({ pipeline: slow, env: { QUEUE_CONCURRENCY: "4" } });
    try {
      const tablets = await Promise.all([1, 2, 3, 4].map((n) => pairedTablet(par, `par-${n}`)));
      const sockets = await Promise.all(tablets.map((t) => connectSocket(par, t.token)));
      const ids = await Promise.all(tablets.map(async (t, i) => (await (await submit(par, t.token, { key: `par-key-000${i}` })).json()).requestId as string));
      await waitFor(() => sockets.every((c) => c.events.some((e) => e.name === "voice:completed")), 5000);
      expect(maxActive).toBeGreaterThan(1); // they really ran at the same time
      sockets.forEach((c, i) => {
        for (const e of c.events) {
          expect(e.data.requestId).toBe(ids[i]);
          expect(e.data.tabletId).toBe(`par-${i + 1}`);
          expect(e.data.sessionId).toBe(tablets[i]!.sessionId);
        }
        expect(c.events.find((e) => e.name === "voice:completed")!.data.answerText).toBe(`answer for par-${i + 1}`);
      });
      for (const [i, t] of tablets.entries()) {
        const h = await par.ctx.conversations.history(t.sessionId, 10);
        expect(h.map((m) => m.text)).toEqual([`question from par-${i + 1}`, `answer for par-${i + 1}`]);
      }
      sockets.forEach((c) => c.socket.close());
    } finally {
      await par.stop();
    }
  });
});
