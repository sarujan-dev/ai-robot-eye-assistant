import { describe, expect, it } from "vitest";
import { assistantReducer, initialModel, isLearning, type AssistantModel } from "@/lib/assistantMachine";
import { formulaRuns, isLesson, stepAt } from "@/lib/lesson";
import { electronsOf, MOLECULES, shellCount } from "@/lib/molecules";
import type { Lesson, ServerEvent } from "@/types/assistant";

const lesson: Lesson = {
  template: "electrolysis_water",
  templateVersion: 1,
  concept: "electrolysis_of_water",
  topic: "electrochemistry",
  level: "school",
  title: "Splitting water",
  objective: "o",
  animationType: "svg",
  kind: "conceptual",
  params: {},
  equations: ["2H2O → 2H2 + O2"],
  safety: "Teacher only.",
  steps: ["apparatus", "power_on", "cathode"].map((id) => ({ id, caption: id, narration: id.repeat(3) })),
  sources: [],
  narrationStartsMs: [0, 2000, 5000],
};

const ev = (e: Partial<ServerEvent> & { type: ServerEvent["type"] }) => ({ requestId: "r1", clientKey: "k1", tabletId: "t", sessionId: "s", ...e }) as ServerEvent;
function inFlight(): AssistantModel {
  let m = assistantReducer({ ...initialModel, eye: "idle" }, { type: "upload_started", clientKey: "k1" });
  m = assistantReducer(m, { type: "upload_succeeded", clientKey: "k1", requestId: "r1" });
  return m;
}

describe("lesson steps follow the narration", () => {
  it("uses the server's step start times", () => {
    expect([0, 1999, 2000, 4999, 5000, 9000].map((t) => stepAt(lesson, t, 9000))).toEqual([0, 0, 1, 1, 2, 2]);
  });
  it("without start times, splits the audio by narration length", () => {
    const l = { ...lesson, narrationStartsMs: null, steps: [{ id: "a", caption: "", narration: "x".repeat(10) }, { id: "b", caption: "", narration: "x".repeat(30) }] };
    expect([0, 2400, 2600, 9999].map((t) => stepAt(l, t, 10_000))).toEqual([0, 0, 1, 1]);
    expect(stepAt(l, 500, null)).toBe(0);
  });
});

describe("lesson in the assistant state", () => {
  it("a completed answer with a lesson shows it only while the narration plays, then the eyes return", () => {
    let m = assistantReducer(inFlight(), { type: "server_event", event: ev({ type: "voice:completed", audioUrl: "/a", answerText: "t", language: "en", lesson } as ServerEvent) });
    expect(m.lesson?.title).toBe("Splitting water");
    expect(isLearning(m)).toBe(false); // audio not playing yet: eyes keep thinking
    m = assistantReducer(m, { type: "playback_started" });
    expect(m.eye).toBe("speaking");
    expect(isLearning(m)).toBe(true);
    m = assistantReducer(m, { type: "playback_ended" });
    expect(isLearning(m)).toBe(false);
    m = assistantReducer(m, { type: "settle" });
    expect(m.eye).toBe("idle");
  });
  it("a new question clears the previous lesson; a malformed lesson is ignored", () => {
    let m = assistantReducer(inFlight(), { type: "server_event", event: ev({ type: "voice:completed", audioUrl: "/a", answerText: "t", language: "en", lesson } as ServerEvent) });
    m = assistantReducer({ ...m, eye: "completed" }, { type: "upload_started", clientKey: "k2" });
    expect(m.lesson).toBeNull();
    const bad = { ...lesson, template: "rocket_fuel" };
    const m2 = assistantReducer(inFlight(), { type: "server_event", event: ev({ type: "voice:completed", audioUrl: "/a", answerText: "t", language: "en", lesson: bad } as unknown as ServerEvent) });
    expect(m2.lesson).toBeNull();
    expect(isLesson({ ...lesson, narrationStartsMs: [0] })).toBe(false);
  });
});

describe("chemistry drawn correctly", () => {
  it.each(Object.values(MOLECULES).map((m) => [m.formula, m] as const))("%s: every atom ends with a full outer shell", (_f, m) => {
    m.atoms.forEach((a, i) => {
      const { lonePairs } = electronsOf(m, i);
      expect(Number.isInteger(lonePairs) && lonePairs >= 0).toBe(true);
      expect(shellCount(m, i)).toBe(a.el === "H" ? 2 : 8);
    });
    const counts: Record<string, number> = {};
    m.atoms.forEach((a) => (counts[a.el] = (counts[a.el] ?? 0) + 1));
    const formula = Object.entries(counts).map(([el, n]) => `${el}${n > 1 ? n : ""}`);
    for (const part of formula) expect(m.formula).toContain(part.replace(/1$/, ""));
  });
  it("formulas get subscripts", () => {
    expect(formulaRuns("2H2O → 2H2 + O2")).toEqual([
      { t: "2H", sub: false }, { t: "2", sub: true }, { t: "O → 2H", sub: false }, { t: "2", sub: true }, { t: " + O", sub: false }, { t: "2", sub: true },
    ]);
    expect(formulaRuns("Ca(OH)2")).toEqual([{ t: "Ca(OH)", sub: false }, { t: "2", sub: true }]);
  });
});
