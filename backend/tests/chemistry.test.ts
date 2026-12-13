import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { calcRequest, ChemistryUnavailable, lookupRequest, type Calculation, type ChemistryAudit, type ChemistryClient, type ChemPassage, type ChemPrepared } from "../src/services/chemistry.js";
import { ClaudeCliAnswerer } from "../src/services/claudeCliAnswerer.js";
import { PipelineError } from "../src/services/pipeline.js";

const FAKE = resolve(__dirname, "fixtures/fake-claude.mjs");
const never = new AbortController().signal;
const PASSAGES: ChemPassage[] = [{ chunkId: 7, title: "Sample Chemistry Notes", page: 3, section: "Atoms", score: 0.9 }];

/** Stand-in for the Python chemistry service: records calls, behaves like /chem/* for the test questions. */
function fakeChemistry(opts: { down?: boolean; validateDown?: boolean } = {}) {
  const calls: Array<{ fn: string; input: unknown }> = [];
  const client: ChemistryClient = {
    async prepare(input) {
      calls.push({ fn: "prepare", input });
      if (opts.down) throw new ChemistryUnavailable("chemistry service answered 503");
      const q = input.question.toLowerCase();
      const route = (input.route ?? (/capital|president/.test(q) ? "general" : /moles|mass/.test(q) ? "calculation" : "chemistry")) as ChemPrepared["route"];
      if (route === "general") return { route: "general", timings: { classifyMs: 0.2 } } as ChemPrepared;
      const calcToolsAllowed = route === "calculation" && !input.calculation;
      const lookupAllowed = !input.query && input.language !== "en";
      return {
        route,
        topic: "Atomic structure",
        level: null,
        sufficient: true,
        bestScore: 0.9,
        passages: PASSAGES,
        calculation: input.calculation ?? null,
        calcToolsAllowed,
        lookupAllowed,
        system: `CHEMISTRY TUTOR. Always reply in English.${calcToolsAllowed ? " CALC: tools" : ""}${lookupAllowed ? " LOOKUP: allowed" : ""}`,
        context: `\n<chemistry_sources>\n[1] Source: Sample Chemistry Notes, page 3\nAn atom is ...\n</chemistry_sources>${input.calculation ? `\n<calculation>${JSON.stringify(input.calculation)}</calculation>` : ""}`,
        timings: { classifyMs: 0.3, embedMs: 9, searchMs: 4 },
      };
    },
    async calculate(tool, args) {
      calls.push({ fn: "calculate", input: { tool, args } });
      return { tool, inputs: args, result: { value: 1.998, rounded: 2.0, unit: "mol" } } as Calculation;
    },
    async validate(answer, passages, calculation) {
      calls.push({ fn: "validate", input: { answer, passages, calculation } });
      if (opts.validateDown) throw new ChemistryUnavailable("down");
      const cited = /\[1\]/.test(answer) ? [{ title: passages[0]!.title, page: passages[0]!.page, chunkId: passages[0]!.chunkId }] : [];
      const text = answer.replace(/\s*\[\d+\]/g, "") + (cited.length ? ` Source: ${passages[0]!.title}, page ${passages[0]!.page}.` : "");
      return { answer: text, cited, calculationStated: calculation ? /2\.0/.test(answer) : null, warnings: /\[9\]/.test(answer) ? ["citation [9] does not match any retrieved passage; removed"] : [] };
    },
  };
  return { client, calls };
}

function setup(chemOpts: Parameters<typeof fakeChemistry>[0] = {}) {
  const workdir = mkdtempSync(join(tmpdir(), "claude-chem-"));
  const chem = fakeChemistry(chemOpts);
  const audits: ChemistryAudit[] = [];
  const a = new ClaudeCliAnswerer({
    cliPath: FAKE,
    model: "sonnet",
    timeoutMs: 5000,
    workdir,
    maxHistoryTurns: 6,
    history: async (sessionId) => [{ role: "user" as const, text: `history of ${sessionId}`, language: "en" as const }],
    chemistry: chem.client,
    onChemistry: (x) => audits.push(x),
  });
  const claudeCalls = () =>
    readFileSync(join(workdir, "calls.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { args: string[]; stdin: string })
      .map((c) => ({ system: c.args[c.args.indexOf("--system-prompt") + 1]!, stdin: c.stdin }));
  const ask = (question: string, language: "en" | "ta" | "si" = "en", sessionId = "s1") => a.answer({ sessionId, requestId: `r-${sessionId}`, question, language }, never);
  return { ask, claudeCalls, chem, audits };
}

describe("chemistry knowledge base path", () => {
  it("general questions keep the existing answer path", async () => {
    const t = setup();
    const r = await t.ask("What is the capital of Sri Lanka?");
    expect(r.text).toBe("Sri Jayawardenepura Kotte is the capital.");
    expect(t.claudeCalls()).toHaveLength(1);
    expect(t.claudeCalls()[0]!.system).not.toContain("CHEMISTRY TUTOR");
    expect(t.chem.calls.map((c) => c.fn)).toEqual(["prepare"]);
    expect(t.audits).toEqual([]);
  });

  it("chemistry questions: passages go to Claude as data, the answer is validated and spoken in English", async () => {
    const t = setup();
    const r = await t.ask("அணு என்றால் என்ன?", "ta");
    const [call] = t.claudeCalls();
    expect(call!.system).toContain("CHEMISTRY TUTOR");
    expect(call!.stdin).toContain("<chemistry_sources>");
    expect(call!.stdin).toContain("<visitor>அணு என்றால் என்ன?</visitor>");
    expect(r.language).toBe("en");
    expect(r.text).toContain("Source: Sample Chemistry Notes, page 3.");
    expect(r.text).not.toMatch(/\[\d\]/);
    const audit = t.audits[0]!;
    expect(audit.route).toBe("chemistry");
    expect(audit.sources).toEqual([{ title: "Sample Chemistry Notes", page: 3, score: 0.9 }]);
    expect(audit.warnings).toEqual(["citation [9] does not match any retrieved passage; removed"]);
    expect(audit.timings).toMatchObject({ embedMs: 9, searchMs: 4 });
    expect((audit.timings.claudeMs as number[]).length).toBe(1);
  });

  it("numbers come from the calculation tools when Claude asks for them (CALC)", async () => {
    const t = setup();
    const r = await t.ask("MODE:chemcalc How many moles are in 36 grams of water?");
    expect(t.chem.calls.map((c) => c.fn)).toEqual(["prepare", "calculate", "prepare", "validate"]);
    expect(t.chem.calls[1]!.input).toEqual({ tool: "moles_from_mass", args: { formula: "H2O", mass: 36 } });
    const calls = t.claudeCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.stdin).toContain("<calculation>");
    expect(calls[1]!.system).not.toContain("CALC:");
    expect(r.text).toContain("2.0 moles");
    expect(t.audits[0]!.calculation).toEqual({ tool: "moles_from_mass", ok: true, via: "claude" });
  });

  it("Claude may re-search the books once in English (LOOKUP)", async () => {
    const t = setup();
    await t.ask("MODE:chemlookup அணு என்றால் என்ன?", "ta");
    const prepares = t.chem.calls.filter((c) => c.fn === "prepare").map((c) => c.input as { query?: string });
    expect(prepares).toHaveLength(2);
    expect(prepares[1]!.query).toBe("definition of an atom");
    expect(t.claudeCalls()).toHaveLength(2);
    expect(t.audits[0]!.lookup).toBe("definition of an atom");
  });

  it("a Claude that keeps asking for tools gets an honest failure, not a made-up answer", async () => {
    const t = setup();
    await expect(t.ask("MODE:chemloop What is the molar mass of water?")).rejects.toBeInstanceOf(PipelineError);
  });

  it("if the chemistry service is down, the question is answered by the normal path", async () => {
    const t = setup({ down: true });
    const r = await t.ask("What is an atom?");
    expect(r.text).toBe("Sri Jayawardenepura Kotte is the capital.");
    expect(t.audits[0]!.error).toContain("503");
  });

  it("if validation is unavailable, citation markers are still not read aloud", async () => {
    const t = setup({ validateDown: true });
    const r = await t.ask("What is an atom?");
    expect(r.text).not.toMatch(/\[\d\]/);
    expect(t.audits[0]!.warnings![0]).toContain("could not be validated");
  });

  it("four tablets at once: each answer uses only its own session's history", async () => {
    const t = setup();
    const sessions = ["tablet-1", "tablet-2", "tablet-3", "tablet-4"];
    const answers = await Promise.all(sessions.map((s) => t.ask("What is an atom?", "en", s)));
    answers.forEach((a, i) => expect(a.text).toContain(`History: ${sessions[i]}.`));
    for (const call of t.claudeCalls()) {
      const own = /history of ([\w-]+)/.exec(call.stdin)![1];
      expect(sessions.filter((s) => s !== own).some((s) => call.stdin.includes(s))).toBe(false);
    }
    expect(new Set(t.audits.map((a) => a.requestId))).toEqual(new Set(sessions.map((s) => `r-${s}`)));
  });

  it("parses CALC and LOOKUP requests strictly", () => {
    expect(calcRequest('CALC: {"tool": "molar_mass", "args": {"formula": "H2O"}}')).toEqual({ tool: "molar_mass", args: { formula: "H2O" } });
    expect(calcRequest("CALC: not json")).toBeNull();
    expect(calcRequest("The answer is 18 g/mol")).toBeNull();
    expect(lookupRequest("LOOKUP: covalent bond\nextra")).toBe("covalent bond");
    expect(lookupRequest("An atom is…")).toBeNull();
  });
});

describe("chemistry answer length", () => {
  it("keeps the source sentence when a long answer is shortened", async () => {
    const workdir = mkdtempSync(join(tmpdir(), "claude-chem-"));
    const chem = fakeChemistry();
    const long = chem.client.validate;
    chem.client.validate = async (answer, passages, calc, signal) => {
      const v = await long(answer, passages, calc, signal);
      return { ...v, answer: `${"Atoms are tiny particles of matter. ".repeat(40)}Source: Sample Chemistry Notes, page 3.` };
    };
    const a = new ClaudeCliAnswerer({ cliPath: FAKE, model: "sonnet", timeoutMs: 5000, workdir, maxHistoryTurns: 0, history: async () => [], chemistry: chem.client, chemistryMaxAnswerChars: 300 });
    const r = await a.answer({ sessionId: "s", requestId: "r", question: "What is an atom?", language: "en" }, never);
    expect(r.text.length).toBeLessThanOrEqual(300);
    expect(r.text.endsWith("Source: Sample Chemistry Notes, page 3.")).toBe(true);
  });
});
