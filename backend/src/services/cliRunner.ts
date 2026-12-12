import { spawn } from "node:child_process";

export interface CliRun {
  cliPath: string;
  args: string[];
  /** Empty, isolated folder the CLI runs in. */
  cwd: string;
  /** Sent on stdin: user text never becomes a command-line argument. */
  input: string;
  timeoutMs: number;
  signal: AbortSignal;
  /** Errors to reject with (they must be safe to show on a tablet). */
  onTimeout: () => Error;
  onUnavailable: () => Error;
}

/**
 * Runs the Claude Code CLI once and collects its output. Shared by the answerer and the CLI search provider.
 * - no shell; a minimal environment, so none of the backend's settings or secrets reach the CLI;
 * - killed on timeout, on cancel, or when its output grows past 1 MB.
 */
export function runCli(run: CliRun): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const { signal } = run;
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const child = spawn(run.cliPath, run.args, {
      cwd: run.cwd,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "", LANG: "C.UTF-8" },
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    const LIMIT = 1_000_000;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const kill = () => {
      child.kill("SIGTERM");
      setTimeout(() => child.exitCode === null && child.kill("SIGKILL"), 2000).unref();
    };
    const timer = setTimeout(() => {
      kill();
      finish(() => reject(run.onTimeout()));
    }, run.timeoutMs);
    const onAbort = () => {
      kill();
      finish(() => reject(signal.reason));
    };
    signal.addEventListener("abort", onAbort, { once: true });

    child.stdout.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
      if (stdout.length > LIMIT) kill();
    });
    child.stderr.on("data", (c: Buffer) => {
      if (stderr.length < 4000) stderr += c.toString("utf8");
    });
    child.on("error", () => finish(() => reject(run.onUnavailable())));
    child.on("close", (code) => finish(() => resolve({ code, stdout, stderr })));

    child.stdin.on("error", () => {}); // reported through "close"
    child.stdin.end(run.input, "utf8");
  });
}
