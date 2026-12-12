// Opens test.html in headless Firefox (WebDriver BiDi) and saves window.__result. Usage: node run-browser-kws.mjs <url> <out.json>
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const [url, outFile] = process.argv.slice(2);
const PORT = 9244;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(homedir(), "re-kws-profile-"));
const ff = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, `--remote-debugging-port=${PORT}`], { stdio: "ignore" });
let ws, id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
try {
  for (let i = 0; i < 60 && !ws; i++) { try { const s = new WebSocket(`ws://127.0.0.1:${PORT}/session`); await new Promise((a, b) => ((s.onopen = a), (s.onerror = b))); ws = s; } catch { await sleep(500); } }
  ws.onmessage = (m) => { const msg = JSON.parse(m.data); const p = pending.get(msg.id); if (!p) return; pending.delete(msg.id); msg.type === "error" ? p.rej(new Error(msg.message)) : p.res(msg.result); };
  await send("session.new", { capabilities: {} });
  const context = (await send("browsingContext.getTree", {})).contexts[0].context;
  await send("browsingContext.navigate", { context, url, wait: "complete" });
  const ev = async (e) => (await send("script.evaluate", { expression: e, target: { context }, awaitPromise: true })).result?.value;
  for (let i = 0; i < 1200; i++) { const t = await ev("document.getElementById('out').textContent"); if (t === "DONE" || String(t).startsWith("ERROR")) break; await sleep(1000); }
  const r = await ev("JSON.stringify(window.__result ?? null)");
  writeFileSync(outFile, r ?? "null"); console.log("saved", outFile, (r ?? "").slice(0, 120));
} finally { await send("session.end").catch(() => {}); ws?.close(); ff.kill(); await sleep(500); rmSync(profile, { recursive: true, force: true }); }
