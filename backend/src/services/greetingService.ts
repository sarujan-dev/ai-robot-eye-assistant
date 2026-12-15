import type { Logger } from "pino";
import type { Language, Voice } from "./types.js";

import { greeting } from "./robotPersona.js";

type Synthesize = (text: string, language: Language, signal: AbortSignal, voice?: Voice) => Promise<{ wav: Buffer }>;

/**
 * Greeting audio, made by the real voice engine once per language and kept in memory, so the robot can answer
 * "Hey Robot" without waiting for synthesis. A failed attempt is not cached: the next request tries again.
 */
export class GreetingService {
  private readonly cache = new Map<string, Buffer>();
  private readonly pending = new Map<string, Promise<Buffer>>();

  constructor(
    private readonly synthesize: Synthesize | null,
    private readonly log: Logger,
  ) {}

  get enabled(): boolean {
    return this.synthesize !== null;
  }

  async get(language: Language, voice?: Voice): Promise<Buffer> {
    const robot: Voice = voice ?? "cara";
    const key = `${language}:${robot}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    if (!this.synthesize) throw new Error("tts disabled");
    let p = this.pending.get(key);
    if (!p) {
      p = this.synthesize(greeting(robot, language), language, AbortSignal.timeout(30_000), robot).then(({ wav }) => {
        this.cache.set(key, wav);
        return wav;
      });
      this.pending.set(key, p);
      void p.catch(() => {}).finally(() => this.pending.delete(key));
    }
    return p;
  }

  /** Makes all greetings in the background at startup; failures are only logged (retried on demand). */
  prewarm(): void {
    if (!this.synthesize) return;
    for (const lang of ["en", "ta", "si"] as Language[]) for (const robot of ["cara", "mira"] as Voice[]) {
      this.get(lang, robot).catch(() => this.log.warn({ language: lang }, "greeting audio not ready yet (voice service unavailable)"));
    }
  }
}
