#!/usr/bin/env node
// Stand-in for the `claude` CLI in tests. Records how it was started into its working folder,
// then behaves according to a MODE marker in the prompt it receives on stdin.
import { writeFileSync } from "node:fs";
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  writeFileSync("last-call.json", JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd(), stdin: input }));
  const mode = /MODE:(\w+)/.exec(input)?.[1] ?? "ok";
  const out = (o) => process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, ...o }));
  if (mode === "slow") return void setTimeout(() => out({ result: "late" }), 10_000);
  if (mode === "error") return void out({ subtype: "error_during_execution", is_error: true });
  if (mode === "garbage") return void process.stdout.write("not json");
  if (mode === "crash") { process.stderr.write("boom"); process.exit(3); }
  if (mode === "markdown") return void out({ result: "## Answer\n- **Colombo** is the *commercial* capital.\n- See [docs](http://x)." });
  out({ result: "Sri Jayawardenepura Kotte is the capital." });
});
