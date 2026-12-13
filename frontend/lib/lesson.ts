import type { Lesson, LessonTemplate } from "@/types/assistant";

export const LESSON_TEMPLATES: readonly LessonTemplate[] = ["electrolysis_water", "acid_base_titration", "covalent_bonding"];

/** Shape check of a lesson from the server; anything else is ignored and the answer is only spoken. */
export function isLesson(value: unknown): value is Lesson {
  if (!value || typeof value !== "object") return false;
  const l = value as Partial<Lesson>;
  return (
    typeof l.template === "string" &&
    (LESSON_TEMPLATES as readonly string[]).includes(l.template) &&
    typeof l.title === "string" &&
    Array.isArray(l.steps) &&
    l.steps.length > 0 &&
    l.steps.every((s) => s && typeof s.id === "string" && typeof s.caption === "string") &&
    Array.isArray(l.equations) &&
    (l.narrationStartsMs === null || (Array.isArray(l.narrationStartsMs) && l.narrationStartsMs.length === l.steps.length))
  );
}

/**
 * Which step is being narrated at `positionMs` of the answer audio. With the server's step start times this is
 * exact; without them, the steps share the audio in proportion to the length of their narration.
 */
export function stepAt(lesson: Pick<Lesson, "steps" | "narrationStartsMs">, positionMs: number, durationMs: number | null): number {
  const n = lesson.steps.length;
  const starts = lesson.narrationStartsMs;
  if (starts && starts.length === n) {
    let i = 0;
    while (i + 1 < n && positionMs >= starts[i + 1]!) i++;
    return i;
  }
  if (!durationMs || durationMs <= 0) return 0;
  const weights = lesson.steps.map((s) => Math.max(1, s.narration.length));
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += (weights[i]! / total) * durationMs;
    if (positionMs < acc) return i;
  }
  return n - 1;
}

/** Splits a formula or equation into text and subscript runs: "2H2O" → 2H, ₂, O. Charges stay as written. */
export function formulaRuns(text: string): Array<{ t: string; sub: boolean }> {
  const runs: Array<{ t: string; sub: boolean }> = [];
  const re = /([A-Z][a-z]?|\))(\d+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const head = text.slice(last, m.index) + m[1];
    runs.push({ t: head, sub: false });
    runs.push({ t: m[2]!, sub: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ t: text.slice(last), sub: false });
  return runs.filter((r) => r.t);
}
