import { describe, expect, it } from "vitest";
import { Gate } from "../src/queue/gate.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const never = new AbortController().signal;

describe("Gate", () => {
  it("runs one at a time, first come first served", async () => {
    const g = new Gate(1);
    const order: string[] = [];
    let running = 0;
    let maxRunning = 0;
    const job = (name: string) =>
      g.run(never, async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        order.push(name);
        await sleep(20);
        running--;
      });
    await Promise.all(["a", "b", "c", "d"].map(job));
    expect(order).toEqual(["a", "b", "c", "d"]);
    expect(maxRunning).toBe(1);
  });

  it("a cancelled waiter leaves the line without blocking the others", async () => {
    const g = new Gate(1);
    const ac = new AbortController();
    const done: string[] = [];
    const first = g.run(never, async () => {
      await sleep(30);
      done.push("first");
    });
    const cancelled = g.run(ac.signal, async () => void done.push("cancelled")).catch((e) => e);
    const third = g.run(never, async () => void done.push("third"));
    ac.abort(new Error("gone"));
    await Promise.all([first, third]);
    expect((await cancelled).message).toBe("gone");
    expect(done).toEqual(["first", "third"]);
    expect(g.waitingCount).toBe(0);
  });

  it("releases the permit when the work throws", async () => {
    const g = new Gate(1);
    await expect(g.run(never, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await g.run(never, async () => "ok")).toBe("ok");
  });
});
