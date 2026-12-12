/**
 * First-come-first-served semaphore. Used to keep CPU-heavy stages (speech recognition, voice synthesis)
 * one at a time while other stages of different requests (waiting on Claude) overlap.
 */
export class Gate {
  private active = 0;
  private readonly waiting: Array<{ grant: () => void; reject: (e: unknown) => void; signal: AbortSignal; onAbort: () => void }> = [];

  constructor(private readonly permits: number) {
    if (permits < 1) throw new Error("Gate needs at least one permit");
  }

  /** Runs `fn` once a permit is free. Waiting stops if `signal` aborts. */
  async run<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
    await this.acquire(signal);
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  get waitingCount(): number {
    return this.waiting.length;
  }

  private acquire(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (this.active < this.permits && this.waiting.length === 0) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const entry = {
        grant: () => {
          signal.removeEventListener("abort", entry.onAbort);
          this.active++;
          resolve();
        },
        reject,
        signal,
        onAbort: () => {
          const i = this.waiting.indexOf(entry);
          if (i >= 0) this.waiting.splice(i, 1);
          reject(signal.reason);
        },
      };
      signal.addEventListener("abort", entry.onAbort, { once: true });
      this.waiting.push(entry);
    });
  }

  private release(): void {
    this.active--;
    const next = this.waiting.shift();
    if (next) next.grant();
  }
}
