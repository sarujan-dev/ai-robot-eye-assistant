import { z } from "zod";

/**
 * Client for the chemistry knowledge base in the local Python AI service (/chem/*). The knowledge base, its index
 * and the calculation tools stay on this laptop; tablets never receive them. One shared instance serves every
 * tablet: it keeps no per-tablet state, so requests cannot mix.
 */

const Passage = z.object({
  chunkId: z.number().int(),
  title: z.string(),
  page: z.number().int(),
  section: z.string().nullable().optional(),
  score: z.number(),
  level: z.string().optional(),
});
export type ChemPassage = z.infer<typeof Passage>;

const Prepared = z.object({
  route: z.enum(["general", "chemistry", "calculation", "unsafe", "tourism", "budget"]),
  topic: z.string().nullable().optional(),
  level: z.string().nullable().optional(),
  sufficient: z.boolean().optional(),
  bestScore: z.number().nullable().optional(),
  retrievalError: z.string().nullable().optional(),
  passages: z.array(Passage).optional(),
  calculation: z.record(z.string(), z.unknown()).nullable().optional(),
  calcToolsAllowed: z.boolean().optional(),
  lookupAllowed: z.boolean().optional(),
  system: z.string().optional(),
  /** Set when `system` asks for a visual lesson: the normal answer prompt, used if the lesson is unusable. */
  plainSystem: z.string().nullable().optional(),
  visual: z
    .object({
      template: z.string(),
      concept: z.string(),
      level: z.string(),
      match: z.string().optional(),
      matchScore: z.number().nullable().optional(),
      video: z.object({ videoId: z.string() }).passthrough().nullable().optional(),
      renderQueued: z.string().nullable().optional(),
      timings: z.record(z.string(), z.number()).optional(),
    })
    .nullable()
    .optional(),
  context: z.string().optional(),
  /** Language the answer is written in (budget questions asked in Tamil are answered in Tamil); default English. */
  answerLanguage: z.enum(["en", "ta", "si"]).optional(),
  timings: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])).optional(),
});
export type ChemPrepared = z.infer<typeof Prepared>;

const Validated = z.object({
  answer: z.string(),
  cited: z.array(z.object({ title: z.string(), page: z.number(), chunkId: z.number() })),
  calculationStated: z.boolean().nullable(),
  warnings: z.array(z.string()),
  /** Tourism/budget, first attempt: figures in the answer that none of the passages contains. */
  ungrounded: z.array(z.string()).optional(),
});
export type ChemValidated = z.infer<typeof Validated>;

const Cue = z.object({ step: z.string().max(40), startMs: z.number().int().nonnegative(), endMs: z.number().int().nonnegative() });

/** A checked visual lesson (see chemistry/visual_learning/lesson.py). Rendered by the tablet's approved templates. */
export const LessonSchema = z.object({
  template: z.enum(["electrolysis_water", "acid_base_titration", "covalent_bonding"]),
  templateVersion: z.number().int(),
  concept: z.string().max(60),
  topic: z.string().max(60),
  level: z.string().max(20),
  question: z.string().max(300),
  title: z.string().max(80),
  objective: z.string().max(220),
  animationType: z.enum(["svg", "video"]),
  kind: z.enum(["conceptual", "lab"]),
  params: z.record(z.string(), z.string().max(40)),
  equations: z.array(z.string().max(80)).max(6),
  safety: z.string().max(300),
  summary: z.string().max(300).nullable().optional(),
  steps: z.array(z.object({ id: z.string().max(40), caption: z.string().max(80), narration: z.string().max(700) })).min(1).max(12),
  sources: z.array(z.object({ title: z.string().max(200), page: z.number().int() })).max(8),
  molecule: z.object({ formula: z.string().max(10), name: z.string().max(40), bonds: z.array(z.number().int()).max(6) }).optional(),
  video: z.object({ videoId: z.string().regex(/^chem_\d{3,6}$/), cues: z.array(Cue).max(12), durationMs: z.number().int().nullable().optional() }).optional(),
});
export type Lesson = z.infer<typeof LessonSchema>;

const LessonResult = z.object({
  lesson: LessonSchema.nullable(),
  text: z.string(),
  segments: z.array(z.string()).nullable().optional(),
  cited: z.array(z.object({ title: z.string(), page: z.number(), chunkId: z.number() })).optional(),
  warnings: z.array(z.string()).optional(),
  ms: z.number().optional(),
});
export type ChemLessonResult = z.infer<typeof LessonResult>;

/** The lesson Claude wrote was not usable (not JSON, wrong steps, ...): answer normally instead. */
export class LessonRejected extends Error {}

export type Calculation = Record<string, unknown>;

export class ChemistryUnavailable extends Error {}

export interface ChemistryClient {
  prepare(input: { question: string; language: string; query?: string; calculation?: Calculation | null; route?: string; visual?: boolean }, signal: AbortSignal): Promise<ChemPrepared>;
  calculate(tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<Calculation>;
  validate(answer: string, passages: ChemPassage[], calculation: Calculation | null | undefined, signal: AbortSignal, opts?: { route?: string; final?: boolean; language?: string }): Promise<ChemValidated>;
  lesson?(input: { raw: string; template: string; level: string; question: string; passages: ChemPassage[]; calculation: Calculation | null; video: unknown }, signal: AbortSignal): Promise<ChemLessonResult>;
  videoFile?(videoId: string, signal: AbortSignal): Promise<{ path: string; sizeBytes: number; mimeType: string } | null>;
}

export class HttpChemistryClient implements ChemistryClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 5_000,
  ) {}

  private async post<T>(path: string, body: unknown, schema: z.ZodType<T>, signal: AbortSignal, method = "POST"): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: method === "POST" ? { "content-type": "application/json" } : {},
        body: method === "POST" ? JSON.stringify(body) : undefined,
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
      });
    } catch (err) {
      if (signal.aborted) throw signal.reason;
      throw new ChemistryUnavailable(`chemistry service unreachable: ${(err as Error).name}`);
    }
    if (res.status === 422 && path === "/chem/visual/lesson") {
      const detail = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new LessonRejected(detail?.error?.message ?? "invalid lesson");
    }
    if (res.status === 404 && path.startsWith("/chem/visual/video/")) return null as T;
    if (!res.ok) throw new ChemistryUnavailable(`chemistry service answered ${res.status}`);
    const parsed = schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new ChemistryUnavailable("chemistry service sent an unexpected response");
    return parsed.data;
  }

  prepare(input: Parameters<ChemistryClient["prepare"]>[0], signal: AbortSignal) {
    return this.post("/chem/prepare", input, Prepared, signal);
  }

  calculate(tool: string, args: Record<string, unknown>, signal: AbortSignal) {
    return this.post("/chem/calculate", { tool, args }, z.record(z.string(), z.unknown()), signal);
  }

  validate(answer: string, passages: ChemPassage[], calculation: Calculation | null | undefined, signal: AbortSignal, opts: { route?: string; final?: boolean; language?: string } = {}) {
    return this.post("/chem/validate", { answer, passages: passages.map((p) => ({ chunkId: p.chunkId, title: p.title, page: p.page })), calculation: calculation ?? null, ...opts }, Validated, signal);
  }

  lesson(input: Parameters<NonNullable<ChemistryClient["lesson"]>>[0], signal: AbortSignal) {
    const passages = input.passages.map((p) => ({ chunkId: p.chunkId, title: p.title, page: p.page }));
    return this.post("/chem/visual/lesson", { ...input, passages }, LessonResult, signal);
  }

  videoFile(videoId: string, signal: AbortSignal) {
    if (!/^chem_\d{3,6}$/.test(videoId)) return Promise.resolve(null);
    return this.post(`/chem/visual/video/${videoId}`, null, z.object({ path: z.string(), sizeBytes: z.number(), mimeType: z.literal("video/mp4") }).nullable(), signal, "GET");
  }
}

/** "CALC: {json}" on the first line: Claude asks the calculation tools for a number. */
export function calcRequest(raw: string): { tool: string; args: Record<string, unknown> } | null {
  const m = /^\s*CALC:\s*(\{[\s\S]*\})\s*$/i.exec(raw.trim().split("\n\n")[0] ?? "");
  if (!m) return null;
  try {
    const v = JSON.parse(m[1]!) as { tool?: unknown; args?: unknown };
    if (typeof v.tool !== "string" || v.tool.length > 40) return null;
    const args = v.args && typeof v.args === "object" && !Array.isArray(v.args) ? (v.args as Record<string, unknown>) : {};
    return { tool: v.tool, args };
  } catch {
    return null;
  }
}

/** "LOOKUP: <phrase>" on the first line: Claude asks to search the chemistry books again in English. */
export function lookupRequest(raw: string): string | null {
  const m = /^\s*LOOKUP:\s*(.+)/i.exec(raw);
  return m ? m[1]!.split("\n")[0]!.replace(/[`"]/g, "").trim().slice(0, 200) || null : null;
}

/** What one chemistry answer used, for the server log (audit of sources and timings). */
export interface ChemistryAudit {
  requestId: string;
  route: string;
  topic?: string | null;
  level?: string | null;
  sufficient?: boolean;
  bestScore?: number | null;
  sources: Array<{ title: string; page: number; score: number }>;
  cited?: Array<{ title: string; page: number }>;
  calculation?: { tool: unknown; ok: boolean; via: "question" | "claude" } | null;
  lookup?: string;
  warnings?: string[];
  /** Tourism/budget: figures the first answer gave that were not in the passages (Claude was asked again). */
  ungroundedFirst?: string[];
  /** Tourism/budget question passed on to the web-search path (latest information asked, or nothing local). */
  handedTo?: "web_search";
  visual?: { template: string; match?: string; matchScore?: number | null; animationType?: string; videoId?: string | null; renderQueued?: string | null; rejected?: string; declined?: boolean } | null;
  timings: Record<string, unknown>;
  error?: string;
}
