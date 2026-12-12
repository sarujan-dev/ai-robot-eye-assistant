import type { Logger } from "pino";
import type { Language } from "./types.js";

/** What the robot says after "Hey Robot", in the tablet's selected language (texts chosen by the owner). */
export const GREETINGS: Record<Language, string> = {
  en: "Hello! How can I help you?",
  ta: "வணக்கம்! நான் உங்களுக்கு எப்படி உதவலாம்?",
  si: "ආයුබෝවන්! මම ඔබට උදව් කරන්නේ කෙසේද?",
};

type Synthesize = (text: string, language: Language, signal: AbortSignal) => Promise<{ wav: Buffer }>;

/**
 * Greeting audio, made by the real voice engine once per language and kept in memory, so the robot can answer
 * "Hey Robot" without waiting for synthesis. A failed attempt is not cached: the next request tries again.
 */
export class GreetingService {
  private readonly cache = new Map<Language, Buffer>();
  private readonly pending = new Map<Language, Promise<Buffer>>();

  constructor(
    private readonly synthesize: Synthesize | null,
    private readonly log: Logger,
  ) {}

  get enabled(): boolean {
    return this.synthesize !== null;
  }

  async get(language: Language): Promise<Buffer> {
    const hit = this.cache.get(language);
    if (hit) return hit;
    if (!this.synthesize) throw new Error("tts disabled");
    let p = this.pending.get(language);
    if (!p) {
      p = this.synthesize(GREETINGS[language], language, AbortSignal.timeout(30_000)).then(({ wav }) => {
        this.cache.set(language, wav);
        return wav;
      });
      this.pending.set(language, p);
      void p.catch(() => {}).finally(() => this.pending.delete(language));
    }
    return p;
  }

  /** Makes all greetings in the background at startup; failures are only logged (retried on demand). */
  prewarm(): void {
    if (!this.synthesize) return;
    for (const lang of Object.keys(GREETINGS) as Language[]) {
      this.get(lang).catch(() => this.log.warn({ language: lang }, "greeting audio not ready yet (voice service unavailable)"));
    }
  }
}
