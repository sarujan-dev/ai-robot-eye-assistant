import { describe, expect, it } from "vitest";
import { JobTimeoutError, QueueFullError, RequestQueue } from "../src/queue/requestQueue.js";
import { sleep, waitFor } from "./helpers.js";

describe("RequestQueue", () => {
  it("runs jobs sequentially in FIFO order and reports positions", async () => {
    const order: string[] = [];
    const waiting: Array<[string, number]> = [];
    const q = new RequestQueue<{ requestId: string }>(
      { concurrency: 1, maxSize: 10, timeoutMs: 1000 },
      async (job) => {
        order.push(`start:${job.requestId}`);
        await sleep(20);
        order.push(`end:${job.requestId}`);
      },
      { onWaiting: (job, ahead) => waiting.push([job.requestId, ahead]) },
    );
    expect(q.enqueue({ requestId: "a" })).toBe(0);
    expect(q.enqueue({ requestId: "b" })).toBe(1);
    expect(q.enqueue({ requestId: "c" })).toBe(2);
    await waitFor(() => order.length === 6);
    expect(order).toEqual(["start:a", "end:a", "start:b", "end:b", "start:c", "end:c"]);
    expect(waiting).toContainEqual(["c", 1]); // c moved up once a finished
  });

  it("refuses jobs beyond maxSize", () => {
    const q = new RequestQueue<{ requestId: string }>({ concurrency: 1, maxSize: 1, timeoutMs: 1000 }, () => sleep(50));
    q.enqueue({ requestId: "a" }); // running
    q.enqueue({ requestId: "b" }); // waiting (1/1)
    expect(() => q.enqueue({ requestId: "c" })).toThrow(QueueFullError);
  });

  it("ignores a duplicate enqueue of the same request", () => {
    const q = new RequestQueue<{ requestId: string }>({ concurrency: 1, maxSize: 5, timeoutMs: 1000 }, () => sleep(50));
    q.enqueue({ requestId: "a" });
    q.enqueue({ requestId: "b" });
    expect(q.enqueue({ requestId: "b" })).toBe(1);
    expect(q.stats().waiting).toBe(1);
  });

  it("times out a stuck job, aborts it, and moves on", async () => {
    const failures: unknown[] = [];
    let aborted = false;
    const done: string[] = [];
    const q = new RequestQueue<{ requestId: string }>(
      { concurrency: 1, maxSize: 5, timeoutMs: 50 },
      async (job, signal) => {
        if (job.requestId === "stuck") {
          signal.addEventListener("abort", () => (aborted = true));
          await sleep(500);
        }
        done.push(job.requestId);
      },
      { onFailed: (_job, err) => failures.push(err) },
    );
    q.enqueue({ requestId: "stuck" });
    q.enqueue({ requestId: "next" });
    await waitFor(() => done.includes("next"), 1000);
    expect(failures[0]).toBeInstanceOf(JobTimeoutError);
    expect(aborted).toBe(true);
  });

  it("runs up to `concurrency` jobs at once", async () => {
    let active = 0;
    let peak = 0;
    const q = new RequestQueue<{ requestId: string }>({ concurrency: 2, maxSize: 10, timeoutMs: 1000 }, async () => {
      peak = Math.max(peak, ++active);
      await sleep(30);
      active--;
    });
    ["a", "b", "c", "d"].forEach((id) => q.enqueue({ requestId: id }));
    await waitFor(() => q.stats().running === 0 && q.stats().waiting === 0);
    expect(peak).toBe(2);
  });
});
