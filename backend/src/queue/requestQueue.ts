export interface QueueJob {
  requestId: string;
}

export class QueueFullError extends Error {
  constructor() {
    super("queue_full");
  }
}

export class JobTimeoutError extends Error {
  constructor() {
    super("timeout");
  }
}

export interface QueueOptions {
  concurrency: number;
  maxSize: number;
  timeoutMs: number;
}

export interface QueueHooks<J extends QueueJob> {
  /** Called whenever waiting positions change. `ahead` counts requests (running or waiting) before this one. */
  onWaiting?: (job: J, ahead: number) => void;
  /** Called when a job fails, times out, or the worker throws. */
  onFailed?: (job: J, error: unknown) => void;
}

/**
 * FIFO request queue with bounded concurrency, bounded size and a per-job timeout.
 * Default concurrency 4 (measured in Phase 8, docs/HARDWARE.md); CPU-heavy stages are limited separately by gates.
 */
export class RequestQueue<J extends QueueJob> {
  private readonly waiting: J[] = [];
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly opts: QueueOptions,
    private readonly worker: (job: J, signal: AbortSignal) => Promise<void>,
    private readonly hooks: QueueHooks<J> = {},
  ) {}

  /** Adds a job. Returns the number of requests ahead of it (0 = starts now). */
  enqueue(job: J): number {
    if (this.has(job.requestId)) return this.positionOf(job.requestId) ?? 0;
    if (this.waiting.length >= this.opts.maxSize) throw new QueueFullError();
    this.waiting.push(job);
    const ahead = this.running.size + this.waiting.length - 1;
    this.pump();
    return this.running.has(job.requestId) ? 0 : ahead;
  }

  has(requestId: string): boolean {
    return this.running.has(requestId) || this.waiting.some((j) => j.requestId === requestId);
  }

  positionOf(requestId: string): number | null {
    if (this.running.has(requestId)) return 0;
    const i = this.waiting.findIndex((j) => j.requestId === requestId);
    return i < 0 ? null : this.running.size + i;
  }

  stats() {
    return { running: this.running.size, waiting: this.waiting.length, ...this.opts };
  }

  /** Aborts everything (shutdown). */
  close(): void {
    this.waiting.length = 0;
    for (const c of this.running.values()) c.abort(new Error("shutdown"));
  }

  private pump(): void {
    let started = false;
    while (this.running.size < this.opts.concurrency && this.waiting.length > 0) {
      const job = this.waiting.shift()!;
      started = true;
      void this.runJob(job);
    }
    if (started) this.waiting.forEach((j, i) => this.hooks.onWaiting?.(j, this.running.size + i));
  }

  private async runJob(job: J): Promise<void> {
    const controller = new AbortController();
    this.running.set(job.requestId, controller);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new JobTimeoutError();
        controller.abort(err);
        reject(err);
      }, this.opts.timeoutMs);
    });
    try {
      await Promise.race([this.worker(job, controller.signal), timeout]);
    } catch (err) {
      this.hooks.onFailed?.(job, err);
    } finally {
      clearTimeout(timer);
      this.running.delete(job.requestId);
      this.pump();
    }
  }
}
