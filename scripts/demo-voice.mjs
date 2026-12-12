#!/usr/bin/env node
/**
 * Visual demo with real speech: headless Firefox plays recorded clips into the app's microphone input
 * (getUserMedia is replaced by a Web Audio stream of the clip). Everything after the microphone is the
 * real application: recorder, silence detection, upload, backend, Whisper, Socket.IO, UI.
 *
 *   node scripts/demo-voice.mjs "<pairing link>" <outDir> <clip1> [clip2 ...]
 *
 * Requires the AI service, backend and frontend to be running.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const [pairingUrl, outDir, ...clips] = process.argv.slice(2);
if (!pairingUrl || !outDir || clips.length === 0) {
  console.error("usage: node scripts/demo-voice.mjs <pairingUrl> <outDir> <clip...>");
  process.exit(2);
}
const PORT = Number(process.env.BIDI_PORT ?? 9232);
/** BARGE_IN=1: interrupt the first spoken answer by tapping the microphone, check it stops, then end. */
const BARGE_IN = process.env.BARGE_IN === "1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(outDir, { recursive: true });

const profile = mkdtempSync(join(homedir(), "re-demo-profile-"));
writeFileSync(
  join(profile, "user.js"),
  ['user_pref("media.navigator.permission.disabled", true);', 'user_pref("media.autoplay.default", 0);', 'user_pref("media.autoplay.block-webaudio", false);'].join("\n"),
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
let context;
const evaluate = async (expression) => (await send("script.evaluate", { expression, target: { context }, awaitPromise: true })).result?.value;
const shot = async (file) => {
  const { data } = await send("browsingContext.captureScreenshot", { context });
  writeFileSync(file, Buffer.from(data, "base64"));
};

/** The status line under the eye, i.e. what the user sees as the current state. */
const statusText = () => evaluate(`document.querySelector('[aria-live="polite"]')?.innerText ?? ""`);

try {
  for (let i = 0; i < 60 && !ws; i++) {
    try {
      const s = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
      await new Promise((res, rej) => ((s.onopen = res), (s.onerror = rej)));
      ws = s;
    } catch {
      await sleep(500);
    }
  }
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    msg.type === "error" ? p.rej(new Error(`${msg.error}: ${msg.message}`)) : p.res(msg.result);
  };
  // ACCEPT_TEST_CERT=1: only for testing the HTTPS build in a throwaway profile that cannot import the CA.
  await send("session.new", { capabilities: process.env.ACCEPT_TEST_CERT === "1" ? { alwaysMatch: { acceptInsecureCerts: true } } : {} });
  context = (await send("browsingContext.getTree", {})).contexts[0].context;
  await send("browsingContext.setViewport", { context, viewport: { width: 1280, height: 800 } });
  await send("browsingContext.navigate", { context, url: pairingUrl, wait: "complete" });
  for (let i = 0; i < 60 && !/Online/.test(await evaluate("document.body.innerText")); i++) await sleep(250);

  for (const [n, clip] of clips.entries()) {
    const tag = `${n + 1}-${basename(clip).split(".")[0].slice(0, 12)}`;
    await send("browsingContext.reload", { context, wait: "complete" });
    for (let i = 0; i < 60 && !/Online/.test(await evaluate("document.body.innerText")); i++) await sleep(250);

    // Replace the microphone with the clip (plus trailing silence, so silence detection ends the recording).
    const b64 = readFileSync(clip).toString("base64");
    await evaluate(`(() => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), c => c.charCodeAt(0));
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = new AudioContext();
        const buf = await ctx.decodeAudioData(bytes.buffer.slice(0));
        const src = ctx.createBufferSource(); src.buffer = buf;
        const dest = ctx.createMediaStreamDestination(); src.connect(dest);
        src.start(ctx.currentTime + 0.3);
        window.__clipSeconds = buf.duration;
        return dest.stream;
      };
      return true;
    })()`);

    console.log(`\n▶ ${basename(clip)}`);
    const t0 = Date.now();
    await evaluate(`document.querySelector('button[aria-pressed]').click()`);
    const seen = new Set();
    let last = "";
    while (Date.now() - t0 < 120_000) {
      const status = (await statusText()).trim();
      if (status && status !== last) {
        last = status;
        const secs = ((Date.now() - t0) / 1000).toFixed(1);
        console.log(`  ${secs.padStart(5)}s  ${status}`);
        if (!seen.has(status)) {
          seen.add(status);
          await shot(join(outDir, `${tag}-${seen.size}.png`));
        }
      }
      // Done when the eye reaches a final state (the eye's data-state is the app's own state machine).
      const eye = await evaluate(`document.querySelector('svg[data-state]')?.dataset.state ?? ""`);
      if (BARGE_IN && eye === "speaking") {
        // Interrupt check: tap the microphone while the answer is playing.
        await evaluate(`(() => {
          window.__pauses = 0;
          const orig = HTMLMediaElement.prototype.pause;
          HTMLMediaElement.prototype.pause = function () { window.__pauses++; return orig.call(this); };
          return true;
        })()`);
        await sleep(1500); // let it speak for a moment
        await evaluate(`document.querySelector('button[aria-pressed]').click()`);
        await sleep(600);
        const after = await evaluate(`document.querySelector('svg[data-state]')?.dataset.state ?? ""`);
        const pauses = await evaluate("window.__pauses");
        await shot(join(outDir, `${tag}-barge-in.png`));
        console.log(`  barge-in: eye ${after} after tapping during speech; audio pause() called ${pauses}x`);
        console.log(after === "listening" && pauses > 0 ? "  BARGE-IN OK" : "  BARGE-IN FAILED");
        await evaluate(`document.querySelector('button[aria-pressed]').click()`); // stop the new recording
        break;
      }
      if (["completed", "error"].includes(eye) || (eye === "idle" && seen.size > 2)) {
        await sleep(400);
        await shot(join(outDir, `${tag}-final.png`));
        // The transcript paragraph is the one whose first child is the "You" label span; read the text after it.
        const heard = JSON.parse(await evaluate(`JSON.stringify([...document.querySelectorAll('div[lang] > p')].map(p => p.lastChild?.textContent ?? ""))`) || "[]")[0] ?? "";
        // Transcript and answer paragraphs sit in the caption block, which carries a lang attribute.
        const caps = await evaluate(`JSON.stringify([...document.querySelectorAll('div[lang] > p')].map(p => p.lastChild?.textContent ?? ""))`);
        const [, answer = ""] = JSON.parse(caps || "[]");
        const err = await evaluate(`document.querySelector('[role="alert"] p')?.innerText ?? ""`);
        console.log(`  heard:   ${heard.trim()}`);
        console.log(err ? `  error:   ${err}` : `  answer:  ${answer.trim()}`);
        break;
      }
      await sleep(150);
    }
  }
} finally {
  await send("session.end").catch(() => {});
  ws?.close();
  ff.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
}
