#!/usr/bin/env node
/**
 * Visual check of every robot-eye state, using the installed Firefox through WebDriver BiDi.
 * Requires the frontend dev server (`npm run dev` in frontend/) because it uses the dev-only simulator.
 *
 *   node scripts/ui-screenshots.mjs [outDir] [baseUrl]
 *
 * Note: the snap-packaged Firefox can only write inside $HOME, so the profile lives there.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const outDir = process.argv[2] ?? join(homedir(), "re-shots");
const base = process.argv[3] ?? "http://localhost:3000";
const PORT = 9230;
const STATES = ["idle", "listening", "uploading", "transcribing", "thinking", "generating_audio", "speaking", "completed", "error"];
const VIEWPORTS = [
  { name: "landscape", width: 1280, height: 800 },
  { name: "portrait", width: 800, height: 1280 },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(outDir, { recursive: true });
// Not a hidden directory: snap confinement blocks dot-folders in $HOME.
const profile = mkdtempSync(join(homedir(), "re-shots-profile-"));
const ff = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, `--remote-debugging-port=${PORT}`], { stdio: "ignore" });

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
      await new Promise((res, rej) => {
        ws.onopen = res;
        ws.onerror = rej;
      });
      return ws;
    } catch {
      await sleep(500);
    }
  }
  throw new Error("Could not connect to Firefox WebDriver BiDi");
}

try {
  const ws = await connect();
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.type === "error" ? rej(new Error(`${msg.error}: ${msg.message}`)) : res(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const msgId = ++id;
      pending.set(msgId, { res, rej });
      ws.send(JSON.stringify({ id: msgId, method, params }));
    });

  await send("session.new", { capabilities: {} });
  const { contexts } = await send("browsingContext.getTree", {});
  const context = contexts[0].context;

  for (const vp of VIEWPORTS) {
    await send("browsingContext.setViewport", { context, viewport: { width: vp.width, height: vp.height } });
    for (const lang of ["en", "ta", "si"]) {
      // Language preference is per tablet (localStorage); set it before loading.
      await send("browsingContext.navigate", { context, url: `${base}/?sim`, wait: "complete" });
      await send("script.evaluate", {
        expression: `localStorage.setItem("robot-eye.language", ${JSON.stringify(lang === "en" ? "auto" : lang)})`,
        target: { context },
        awaitPromise: false,
      });
      const states = lang === "en" ? STATES : ["idle", "thinking", "error"];
      for (const state of states) {
        await send("browsingContext.navigate", { context, url: `${base}/?sim&state=${state}`, wait: "complete" });
        await sleep(2500); // hydration, dynamic imports, and animations settle
        const { data } = await send("browsingContext.captureScreenshot", { context });
        const file = join(outDir, `${vp.name}-${lang}-${state}.png`);
        writeFileSync(file, Buffer.from(data, "base64"));
        console.log(file);
      }
    }
  }
  await send("session.end").catch(() => {});
  ws.close();
} finally {
  ff.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
}
