import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChemistryUnavailable, LessonRejected, type ChemistryAudit, type ChemistryClient, type ChemPrepared, type Lesson } from "../src/services/chemistry.js";
import { ClaudeCliAnswerer } from "../src/services/claudeCliAnswerer.js";
import { StagedPipeline, type PipelineInput } from "../src/services/pipeline.js";
import { pairedTablet, startTestServer, type TestServer } from "./helpers.js";

const FAKE = resolve(__dirname, "fixtures/fake-claude.mjs");
const never = new AbortController().signal;
const STEPS = ["apparatus", "power_on", "cathode", "anode", "ratio", "equation"];
const PASSAGES = [{ chunkId: 7, title: "Chemistry 2e", page: 820, score: 0.9 }];

function lessonFor(raw: string): Lesson {
  const plan = JSON.parse(raw) as { title: string; steps: Array<{ id: string; narration: string }> };
  return {
    template: "electrolysis_water",
    templateVersion: 1,
    concept: "electrolysis_of_water",
    topic: "electrochemistry",
    level: "school",
    question: "q",
    title: plan.title,
    objective: "o",
    animationType: "svg",
    kind: "conceptual",
    params: {},
    equations: ["2H2O → 2H2 + O2"],
    safety: "Teacher only.",
    steps: plan.steps.map((s) => ({ id: s.id, caption: s.id, narration: s.narration.replace(" [1]", "") })),
    sources: [{ title: "Chemistry 2e", page: 820 }],
  };
}

/** Stand-in for the Python service: a visual plan for electrolysis questions, lesson checking like lesson.py. */
function fakeChemistry() {
  const calls: Array<{ fn: string; input: unknown }> = [];
  const client: ChemistryClient = {
    async prepare(input) {
      calls.push({ fn: "prepare", input });
      const visual = input.visual && /electrolysis/i.test(input.question);
      const system = "CHEMISTRY TUTOR. Always reply in English.";
      return {
        route: "chemistry",
        topic: "Electrochemistry",
        level: null,
        sufficient: true,
        passages: PASSAGES,
        calculation: null,
        calcToolsAllowed: false,
        lookupAllowed: false,
        system: visual ? `${system}\nVisual lesson mode\nIt has these steps:\n${STEPS.map((s) => `  - "${s}": shows ${s}`).join("\n")}\nParameters you may choose:\n  (none)` : system,
        plainSystem: visual ? system : null,
        visual: visual ? { template: "electrolysis_water", concept: "electrolysis_of_water", level: "school", match: "keyword", video: null, renderQueued: null } : null,
        context: "\n<chemistry_sources>\n[1] Source: Chemistry 2e, page 820\nWater ...\n</chemistry_sources>",
        timings: { classifyMs: 0.3 },
      } as ChemPrepared;
    },
    async calculate() {
      throw new ChemistryUnavailable("unused");
    },
    async validate(answer) {
      calls.push({ fn: "validate", input: answer });
      return { answer: answer.replace(/\s*\[\d+\]/g, "") + " Source: Chemistry 2e, page 820.", cited: [{ title: "Chemistry 2e", page: 820, chunkId: 7 }], calculationStated: null, warnings: [] };
    },
    async lesson(input) {
      calls.push({ fn: "lesson", input });
      let v: { visual?: boolean; answer?: string };
      try {
        v = JSON.parse(input.raw) as typeof v;
      } catch {
        throw new LessonRejected("reply is not JSON");
      }
      if (v.visual === false) return { lesson: null, text: `${v.answer!.replace(" [1]", "")} Source: Chemistry 2e, page 820.`, segments: null, cited: [{ title: "Chemistry 2e", page: 820, chunkId: 7 }], warnings: [] };
      const lesson = lessonFor(input.raw);
      const segments = lesson.steps.map((s, i) => (i === lesson.steps.length - 1 ? `${s.narration} Source: Chemistry 2e, page 820.` : s.narration));
      return { lesson, text: segments.join(" "), segments, cited: [{ title: "Chemistry 2e", page: 820, chunkId: 7 }], warnings: [] };
    },
  };
  return { client, calls };
}

function setup(visual = true) {
  const workdir = mkdtempSync(join(tmpdir(), "claude-visual-"));
  const chem = fakeChemistry();
  const audits: ChemistryAudit[] = [];
  const a = new ClaudeCliAnswerer({
    cliPath: FAKE,
    model: "sonnet",
    timeoutMs: 5000,
    workdir,
    maxHistoryTurns: 6,
    history: async () => [],
    chemistry: chem.client,
    chemistryVisual: visual,
    onChemistry: (x) => audits.push(x),
  });
  const claudeCalls = () =>
    readFileSync(join(workdir, "calls.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { args: string[] })
      .map((c) => c.args[c.args.indexOf("--system-prompt") + 1]!);
  const ask = (question: string, language: "en" | "ta" = "en") => a.answer({ sessionId: "s1", requestId: "r1", question, language }, never);
  return { ask, chem, audits, claudeCalls };
}

describe("visual chemistry lessons", () => {
  it("a practical question gets a checked lesson with narration per step, in one Claude round", async () => {
    const { ask, audits, claudeCalls, chem } = setup();
    const r = (await ask("How does electrolysis of water work?")) as Awaited<ReturnType<ClaudeCliAnswerer["answer"]>> & { lesson?: Lesson; segments?: string[] };
    expect(r.language).toBe("en");
    expect(r.lesson?.template).toBe("electrolysis_water");
    expect(r.lesson?.steps.map((s) => s.id)).toEqual(STEPS);
    expect(r.segments).toHaveLength(STEPS.length);
    expect(r.text).toContain("Source: Chemistry 2e, page 820.");
    expect(claudeCalls()).toHaveLength(1);
    expect(claudeCalls()[0]).toContain("Visual lesson mode");
    expect(chem.calls.find((c) => c.fn === "prepare")!.input).toMatchObject({ visual: true });
    expect(audits[0]!.visual).toMatchObject({ template: "electrolysis_water", animationType: "svg" });
  });

  it("an unusable lesson falls back to a normal spoken answer with the plain prompt", async () => {
    const { ask, audits, claudeCalls } = setup();
    const r = (await ask("MODE:lessonbad How does electrolysis of water work?")) as { text: string; lesson?: Lesson };
    expect(r.lesson).toBeUndefined();
    const systems = claudeCalls();
    expect(systems).toHaveLength(2);
    expect(systems[1]).not.toContain("Visual lesson mode");
    expect(audits[0]!.visual?.rejected).toBe("reply is not JSON");
    expect(r.text).toContain("Source: Chemistry 2e");
  });

  it("Claude may decline the animation: the answer is spoken without it, no extra round", async () => {
    const { ask, audits, claudeCalls } = setup();
    const r = (await ask("MODE:lessondecline How does electrolysis of brine work?")) as { text: string; lesson?: Lesson };
    expect(r.lesson).toBeUndefined();
    expect(r.text).toBe("Brine gives chlorine at the anode. Source: Chemistry 2e, page 820.");
    expect(claudeCalls()).toHaveLength(1);
    expect(audits[0]!.visual?.declined).toBe(true);
  });

  it("with the visual module off, chemistry answers work exactly as before", async () => {
    const { ask, chem, claudeCalls } = setup(false);
    const r = (await ask("How does electrolysis of water work?")) as { text: string; lesson?: Lesson };
    expect(r.lesson).toBeUndefined();
    expect(chem.calls.find((c) => c.fn === "prepare")!.input).not.toHaveProperty("visual");
    expect(claudeCalls()[0]).not.toContain("Visual lesson mode");
    expect(chem.calls.some((c) => c.fn === "lesson")).toBe(false);
  });
});

describe("lesson narration timing", () => {
  const input: PipelineInput = { requestId: "r", sessionId: "s", tabletId: "t", audioPath: "/x", audioMime: "audio/webm", languageHint: "auto" };
  const hooks = { stage: async () => {}, metrics: async () => {} };
  const stt = { transcribe: async () => ({ text: "q", language: "en" as const, confidence: 1, preprocessMs: 1, sttMs: 1 }) };
  const lesson = lessonFor(JSON.stringify({ title: "t", steps: STEPS.map((id) => ({ id, narration: id })) }));

  it("the lesson carries when each step's narration starts in the audio", async () => {
    let seen: string[] | undefined;
    const tts = {
      synthesize: async (i: { segments?: string[] }) => {
        seen = i.segments;
        return { storagePath: "a.wav", mimeType: "audio/wav", sizeBytes: 10, durationMs: 9000, segmentStartsMs: [0, 1000, 2500, 4000, 6000, 7500] };
      },
    };
    const answerer = { answer: async () => ({ text: "all", language: "en" as const, lesson, segments: STEPS }) };
    const r = await new StagedPipeline(stt, answerer, tts).run(input, hooks, never);
    expect(seen).toEqual(STEPS);
    expect(r.lesson?.narrationStartsMs).toEqual([0, 1000, 2500, 4000, 6000, 7500]);
  });

  it("without step times (or with a mismatch) the lesson is still sent, stepping by itself", async () => {
    const tts = { synthesize: async () => ({ storagePath: "a.wav", mimeType: "audio/wav", sizeBytes: 10, durationMs: 9000, segmentStartsMs: [0, 1000] }) };
    const answerer = { answer: async () => ({ text: "all", language: "en" as const, lesson, segments: STEPS }) };
    const r = await new StagedPipeline(stt, answerer, tts).run(input, hooks, never);
    expect(r.lesson?.narrationStartsMs).toBeNull();
    const plain = await new StagedPipeline(stt, { answer: async () => ({ text: "hi", language: "en" as const }) }, tts).run(input, hooks, never);
    expect(plain.lesson).toBeUndefined();
  });
});

describe("lesson video streaming", () => {
  let s: TestServer;
  let videoDir: string;
  const files: Record<string, string> = {};
  beforeAll(async () => {
    const tmp = mkdtempSync(join(tmpdir(), "videos-"));
    videoDir = join(tmp, "videos");
    mkdirSync(join(videoDir, "school/electrochemistry/electrolysis_of_water"), { recursive: true });
    files.chem_001 = join(videoDir, "school/electrochemistry/electrolysis_of_water/chem_001.mp4");
    writeFileSync(files.chem_001, Buffer.alloc(50_000, 7));
    files.chem_002 = join(tmp, "outside.mp4"); // a path outside the video folder
    writeFileSync(files.chem_002, Buffer.alloc(100, 1));
    s = await startTestServer({ env: { CHEMISTRY_VIDEO_DIR: videoDir } });
    // Stand-in for the AI service's video library (it only knows ready, verified videos).
    s.ctx.chemistry = { videoFile: async (id: string) => (files[id] ? { path: files[id]!, sizeBytes: 1, mimeType: "video/mp4" as const } : null) } as unknown as typeof s.ctx.chemistry;
  });
  afterAll(() => s.stop());

  const lessonWithVideo = (videoId: string) => ({ ...lessonFor(JSON.stringify({ title: "t", steps: STEPS.map((id) => ({ id, narration: id })) })), animationType: "video" as const, narrationStartsMs: null, video: { videoId, cues: [], durationMs: 1000 } });

  it("a tablet gets a signed URL (no file path) and can seek with range requests", async () => {
    const t = await pairedTablet(s, "vid-1");
    const l = s.ctx.voice.tabletLesson(lessonWithVideo("chem_001"), t.sessionId);
    expect(l.video!.url).toMatch(/^\/api\/chem\/video\/chem_001\?sid=\w+&exp=\d+&sig=[\w-]+$/);
    expect(JSON.stringify(l)).not.toContain(videoDir);
    const full = await fetch(`${s.base}${l.video!.url}`);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("video/mp4");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect((await full.arrayBuffer()).byteLength).toBe(50_000);
    const part = await fetch(`${s.base}${l.video!.url}`, { headers: { Range: "bytes=1000-1999" } });
    expect(part.status).toBe(206);
    expect((await part.arrayBuffer()).byteLength).toBe(1000);
  });

  it("URLs are bound to their session, expire, and end with the session", async () => {
    const a = await pairedTablet(s, "vid-2");
    const b = await pairedTablet(s, "vid-3");
    const url = s.ctx.voice.tabletLesson(lessonWithVideo("chem_001"), a.sessionId).video!.url;
    expect((await fetch(`${s.base}${url.replace(a.sessionId, b.sessionId)}`)).status).toBe(404);
    expect((await fetch(`${s.base}${url.replace(/exp=\d+/, "exp=1000")}`)).status).toBe(404);
    expect((await fetch(`${s.base}${url.replace(/sig=[\w-]+/, "sig=forged")}`)).status).toBe(404);
    await s.ctx.sessions.end(a.sessionId);
    expect((await fetch(`${s.base}${url}`)).status).toBe(404);
  });

  it("files outside the video folder, unknown or unverified videos and odd IDs are 404", async () => {
    const t = await pairedTablet(s, "vid-4");
    for (const id of ["chem_002", "chem_999"]) {
      const url = s.ctx.voice.tabletLesson(lessonWithVideo(id), t.sessionId).video!.url;
      expect((await fetch(`${s.base}${url}`)).status).toBe(404);
    }
    for (const id of ["..%2F..%2Fetc%2Fpasswd", "chem_1", "chem_001.mp4"]) {
      expect((await fetch(`${s.base}/api/chem/video/${id}?sid=${t.sessionId}&exp=9999999999&sig=x`)).status).toBe(404);
    }
  });
});
