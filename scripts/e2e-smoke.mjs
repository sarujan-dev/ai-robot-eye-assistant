#!/usr/bin/env node
/**
 * Browser end-to-end smoke test: real Firefox → frontend → backend → Socket.IO → UI.
 * Firefox's fake microphone (a test tone) is used, so recording and upload are real.
 *
 *   node scripts/e2e-smoke.mjs "<pairing URL printed by: npm run tablet -- add <label>>" [screenshotDir]
 *
 * Requires the backend and the frontend dev server to be running.
 * Until the speech services exist (Phase 4+), the expected outcome is the honest "not set up yet" error.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const pairingUrl = process.argv[2];
const outDir = process.argv[3] ?? join(homedir(), "re-e2e");
if (!pairingUrl) {
  console.error("usage: node scripts/e2e-smoke.mjs <pairingUrl> [screenshotDir]");
  process.exit(2);
}
const PORT = 9231;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(outDir, { recursive: true });
// Not hidden: snap-confined Firefox cannot use dot-folders in $HOME.
const profile = mkdtempSync(join(homedir(), "re-e2e-profile-"));
writeFileSync(
  join(profile, "user.js"),
  [
    'user_pref("media.navigator.streams.fake", true);', // synthetic microphone (test tone)
    'user_pref("media.navigator.permission.disabled", true);', // no permission prompt
    'user_pref("media.autoplay.default", 0);',
  ].join("\n"),
);
const ff = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, `--remote-debugging-port=${PORT}`], { stdio: "ignore" });

let ws;
let id = 0;
const pending = new Map();
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const msgId = ++id;
    pending.set(msgId, { res, rej });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const sock = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
      await new Promise((res, rej) => {
        sock.onopen = res;
        sock.onerror = rej;
      });
      return sock;
    } catch {
      await sleep(500);
    }
  }
  throw new Error("Could not connect to Firefox");
}

let context;
const evaluate = async (expression) => {
  const r = await send("script.evaluate", { expression, target: { context }, awaitPromise: true });
  return r.result?.value;
};
const bodyText = () => evaluate("document.body.innerText");
async function waitForText(pattern, timeoutMs) {
  const start = Date.now();
  for (;;) {
    const text = await bodyText();
    if (pattern.test(text)) return text;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${pattern}. Page says:\n${text}`);
    await sleep(250);
  }
}
async function shot(name) {
  const { data } = await send("browsingContext.captureScreenshot", { context });
  const file = join(outDir, `${name}.png`);
  writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`  screenshot: ${file}`);
}
const clickMic = () => evaluate(`document.querySelector('button[aria-pressed]').click()`);

const steps = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    await fn();
    steps.push([name, "PASS", Date.now() - t0]);
    console.log(`PASS  ${name}`);
  } catch (err) {
    steps.push([name, "FAIL", Date.now() - t0]);
    console.log(`FAIL  ${name}\n      ${String(err.message).split("\n").join("\n      ")}`);
    throw err;
  }
};

let failed = false;
try {
  ws = await connect();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.type === "error" ? rej(new Error(`${msg.error}: ${msg.message}`)) : res(msg.result);
    }
  };
  await send("session.new", { capabilities: {} });
  context = (await send("browsingContext.getTree", {})).contexts[0].context;
  await send("browsingContext.setViewport", { context, viewport: { width: 1280, height: 800 } });

  await step("pairing link pairs the tablet and the secret leaves the address bar", async () => {
    await send("browsingContext.navigate", { context, url: pairingUrl, wait: "complete" });
    await waitForText(/Online/, 15000);
    const hash = await evaluate("location.hash");
    if (hash) throw new Error(`fragment still present: ${hash}`);
    await shot("1-online");
  });

  await step("reload reuses the session and reconnects", async () => {
    await send("browsingContext.reload", { context, wait: "complete" });
    await waitForText(/Online/, 15000);
  });

  await step("mic records (fake microphone), shows LISTENING, then uploads", async () => {
    await clickMic();
    await waitForText(/Listening/, 5000);
    await shot("2-listening");
    await sleep(2000);
    await clickMic();
  });

  // Firefox's fake microphone is a test tone, not speech: the honest outcome is "didn't catch that".
  // Infrastructure errors (service unavailable, not set up) fail this step.
  await step("full pipeline answers the recording honestly (tone in → 'didn't catch that' or an answer)", async () => {
    await waitForText(/didn't catch|didn't hear|too short|Done|ASSISTANT|not available|not set up|could not|went wrong/i, 60000);
    // Only the error message counts (the error screen's heading is always "Something went wrong").
    const message = await evaluate(`document.querySelector('[role="alert"] p')?.innerText ?? ""`);
    await shot("3-result");
    console.log(`      outcome: ${message || "answer shown"}`);
    if (/not available|not set up|could not be read|try again\.$/i.test(message) && !/didn't|too short/i.test(message)) {
      throw new Error(`infrastructure error shown: ${message}`);
    }
  });
} catch {
  failed = true;
} finally {
  await send("session.end").catch(() => {});
  ws?.close();
  ff.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
}
console.log(`\n${steps.filter((s) => s[1] === "PASS").length}/${steps.length} steps passed`);
process.exit(failed ? 1 : 0);
