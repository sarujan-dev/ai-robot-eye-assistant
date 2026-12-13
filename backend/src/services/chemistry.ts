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
  route: z.enum(["general", "chemistry", "calculation", "unsafe"]),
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
  context: z.string().optional(),
  timings: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])).optional(),
});
export type ChemPrepared = z.infer<typeof Prepared>;

const Validated = z.object({
  answer: z.string(),
  cited: z.array(z.object({ title: z.string(), page: z.number(), chunkId: z.number() })),
  calculationStated: z.boolean().nullable(),
  warnings: z.array(z.string()),
});
export type ChemValidated = z.infer<typeof Validated>;

export type Calculation = Record<string, unknown>;

export class ChemistryUnavailable extends Error {}

export interface ChemistryClient {
  prepare(input: { question: string; language: string; query?: string; calculation?: Calculation | null; route?: string }, signal: AbortSignal): Promise<ChemPrepared>;
  calculate(tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<Calculation>;
  validate(answer: string, passages: ChemPassage[], calculation: Calculation | null | undefined, signal: AbortSignal): Promise<ChemValidated>;
}

export class HttpChemistryClient implements ChemistryClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 5_000,
  ) {}

  private async post<T>(path: string, body: unknown, schema: z.ZodType<T>, signal: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
      });
    } catch (err) {
      if (signal.aborted) throw signal.reason;
      throw new ChemistryUnavailable(`chemistry service unreachable: ${(err as Error).name}`);
    }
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

  validate(answer: string, passages: ChemPassage[], calculation: Calculation | null | undefined, signal: AbortSignal) {
    return this.post("/chem/validate", { answer, passages: passages.map((p) => ({ chunkId: p.chunkId, title: p.title, page: p.page })), calculation: calculation ?? null }, Validated, signal);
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
  timings: Record<string, unknown>;
  error?: string;
}
