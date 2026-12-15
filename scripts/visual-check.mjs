#!/usr/bin/env node
/**
 * Live check of visual chemistry lessons on real (headless) tablet browsers, through the whole running stack:
 * each browser's microphone plays a spoken question (Piper voice, as a student would ask it) → the tablet app
 * records it, uploads it → Whisper → chemistry router + knowledge base → Claude lesson plan → validation → TTS
 * with step timings → the lesson replaces the eyes, steps follow the narration → the eyes return.
 *
 *   node scripts/visual-check.mjs [baseUrl=https://localhost:4443] [aiServiceUrl=http://127.0.0.1:8001] [browser=/opt/brave.com/brave/brave]
 *
 * Round 1: four tablets at once (three practical questions with animations, one plain chemistry question).
 * Round 2: two tablets at once; tablet A is interrupted with the microphone during its lesson, tablet B must
 * finish its own lesson undisturbed. Audio is muted. Uses temporary logins visual-test-1..4, disabled at the end.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // the laptop's own certificate (local test only)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [BASE = "https://localhost:4443", AI = "http://127.0.0.1:8001", BROWSER = "/opt/brave.com/brave/brave"] = process.argv.slice(2);
const env = { ...process.env, FRONTEND_URL: BASE, HTTPS_PORT: new URL(BASE).port };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(ok ? "✓" : "✗", name, detail);
};
const labels = new Set();
/** VISUAL_SCREENSHOTS=<folder>: saves a screenshot 1.5 s into every lesson step (for reviewing the drawings). */
const SHOTS = process.env.VISUAL_SCREENSHOTS;

function tabletSecret(label) {
  labels.add(label);
  let out;
  try {
    out = execFileSync(join(ROOT, "tablet.sh"), ["add", label], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    execFileSync(join(ROOT, "tablet.sh"), ["enable", label], { env, stdio: "ignore" });
    out = execFileSync(join(ROOT, "tablet.sh"), ["rotate", label], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  }
  return /(?:Secret|Pairing code):\s+(\S+)/.exec(out)[1];
}

/** The question as the tablet microphone would hear it: Piper speech, then 4 s of silence (16-bit PCM WAV). */
async function questionWav(text, dir, name) {
  const res = await fetch(`${AI}/tts/synthesize`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, language: "en", voice: "male" }) });
  if (!res.ok) throw new Error(`tts ${res.status}`);
  const wav = Buffer.from(await res.arrayBuffer());
  const rate = wav.readUInt32LE(24);
  const dataAt = wav.indexOf("data") + 8;
  const pcm = Buffer.concat([Buffer.alloc(rate * 2 * 0.6), wav.subarray(dataAt), Buffer.alloc(rate * 2 * 4)]);
  const head = Buffer.from(wav.subarray(0, 44));
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  const path = join(dir, `${name}.wav`);
  writeFileSync(path, Buffer.concat([head, pcm]));
  return path;
}

async function openTablet(label, question, port) {
  const secret = tabletSecret(label);
  const profile = mkdtempSync(join(homedir(), "re-visual-profile-")); // sandboxed browsers cannot read /tmp
  const wav = await questionWav(question, profile, "q");
  const browser = spawn(
    BROWSER,
    ["--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check", "--mute-audio",
      "--ignore-certificate-errors", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`,
      "--autoplay-policy=no-user-gesture-required", "about:blank"],
    { stdio: "ignore", detached: true },
  );
  const kill = async () => {
    try { process.kill(-browser.pid, "SIGTERM"); } catch { /* gone */ }
    await sleep(1200);
    try { process.kill(-browser.pid, "SIGKILL"); } catch { /* stopped */ }
    rmSync(profile, { recursive: true, force: true });
  };
  try {
    return await connect();
  } catch (err) {
    await kill();
    throw err;
  }
  async function connect() {
  let version;
  for (let i = 0; i < 80 && !version; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    } catch {
      await sleep(250);
    }
  }
  if (!version) throw new Error(`${label}: browser did not start`);
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expr, ms, what) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await ev(expr).catch(() => false)) return Date.now() - t0;
      await sleep(120);
    }
    throw new Error(`${label}: timed out: ${what}`);
  };
  const tap = async (selector) => {
    const box = await ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box[0], y: box[1] }] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: true, screenOrientation: { angle: 90, type: "landscapePrimary" } });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Browser.grantPermissions", { origin: new URL(BASE).origin, permissions: ["audioCapture"] }).catch(() => {});
  await send("Page.navigate", { url: `${BASE}/#pair=${label}.${secret}` });
  await waitFor(`!!document.querySelector("[data-robot-select]")`, 20000, "robot selection");
  for (let i = 0; i < 10 && !(await ev(`!!document.querySelector("svg[data-state]")`)); i++) {
    await sleep(700); // let the page finish starting before the tap, as a person would
    await tap('[data-robot-select="boy"]').catch(() => {});
  }
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 15000, "robot ready");
  await sleep(500);
  const close = async () => {
    try { ws.close(); } catch { /* closed */ }
    await kill();
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(SHOTS, `${label}-${name}.png`), Buffer.from(data, "base64"));
  };
  return { label, question, ev, waitFor, tap, close, shot };
  }
}

/** Asks the question with the microphone and follows the answer; with `interruptAtStep`, taps the mic then. */
async function run(t, { expectLesson, interruptAtStep = null }) {
  const r = { label: t.label, question: t.question, steps: [], interrupted: false };
  await t.tap('button[data-action="mic"]');
  await t.waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "listening"`, 8000, "listening");
  // Recording ends by itself after the question (silence detection); then upload → answer → speaking.
  await t.waitFor(`["speaking"].includes(document.querySelector("svg[data-state]")?.getAttribute("data-state")) || !!document.querySelector("[data-lesson]")`, 120000, "answer playing");
  r.lesson = await t.ev(`document.querySelector("[data-lesson]")?.dataset.lesson ?? null`);
  r.eyesHidden = r.lesson ? !(await t.ev(`!!document.querySelector("svg[data-state]")`)) : null;
  r.title = await t.ev(`document.querySelector("[data-lesson] h2")?.textContent ?? null`);
  r.video = await t.ev(`!!document.querySelector("[data-lesson] video")`);
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    const s = await t.ev(`document.querySelector("[data-lesson]")?.dataset.step ?? null`);
    if (!s) break;
    if (r.steps.at(-1)?.id !== s) {
      r.steps.push({ id: s, atMs: Date.now() - t0 });
      const n = r.steps.length;
      setTimeout(() => void t.shot(`${String(n).padStart(2, "0")}-${s}`).catch(() => {}), 1500);
    }
    if (interruptAtStep !== null && r.steps.length - 1 >= interruptAtStep && !r.interrupted) {
      r.interrupted = true;
      const ti = Date.now();
      await t.tap('button[data-action="mic"]');
      await t.waitFor(`!document.querySelector("[data-lesson]") && document.querySelector("svg[data-state]")?.getAttribute("data-state") === "listening"`, 3000, "interrupted → listening");
      r.interruptMs = Date.now() - ti;
      break;
    }
    await sleep(150);
  }
  r.lessonMs = Date.now() - t0;
  if (!r.interrupted) await t.waitFor(`!document.querySelector("[data-lesson]") && ["idle", "completed"].includes(document.querySelector("svg[data-state]")?.getAttribute("data-state"))`, 150000, "eyes back");
  r.eyesBack = !r.interrupted;
  r.answer = await t.ev(`document.querySelector("footer p.short-clamp")?.textContent ?? ""`);
  r.transcript = await t.ev(`document.querySelector("footer p")?.textContent ?? ""`);
  r.diag = await t.ev(`(() => { const ev = window.__robotDiag.events; const at = (n) => ev.find((e) => e.name === n)?.t; const stop = at("recording_stop"); return {
      answerAfterStopMs: Math.round(at("event:voice:completed") - stop), speakingAfterStopMs: Math.round(at("state:speaking") - stop),
      lessonMountMs: ev.find((e) => e.name === "lesson_visible")?.mountMs ?? null, steps: ev.filter((e) => e.name === "lesson_step").length,
      videoFallback: ev.some((e) => e.name === "lesson_video_fallback") }; })()`);
  if (expectLesson === false) check(`${t.label}: "${t.question}" → spoken answer, no lesson`, !r.lesson, r.transcript);
  return r;
}

const report = (r, template) => {
  check(`${r.label}: "${r.question}" → lesson ${template}`, r.lesson === template, `heard ${r.transcript}; title "${r.title}"`);
  if (r.lesson !== template) return;
  check(`${r.label}: eyes hidden during the lesson`, r.eyesHidden === true);
  const ids = r.steps.map((s) => s.id);
  if (!r.interrupted) {
    check(`${r.label}: all steps shown in order, following the narration`, ids.length >= 4 && new Set(ids).size === ids.length, ids.map((s, i) => `${s}@${(r.steps[i].atMs / 1000).toFixed(1)}s`).join(" "));
    check(`${r.label}: eyes back after the lesson`, r.eyesBack);
  }
  console.log(`   timings: answer ${r.diag.answerAfterStopMs} ms after recording stopped; lesson on screen ${r.diag.speakingAfterStopMs} ms after; animation mount ${r.diag.lessonMountMs} ms; lesson ${(r.lessonMs / 1000).toFixed(1)} s`);
};

let tablets = [];
/** Opens several tablets; if one fails, the others are closed again (no stray browsers). */
async function openAll(list) {
  const settled = await Promise.allSettled(list.map(([l, q, port]) => openTablet(l, q, port)));
  const ok = settled.filter((s) => s.status === "fulfilled").map((s) => s.value);
  const bad = settled.find((s) => s.status === "rejected");
  if (bad) {
    await Promise.all(ok.map((t) => t.close()));
    throw bad.reason;
  }
  return ok;
}
try {
  console.log("Round 1: four tablets at once");
  const qs = [
    ["visual-test-1", "How does electrolysis of water work?", "electrolysis_water"],
    ["visual-test-2", "How does a titration work?", "acid_base_titration"],
    ["visual-test-3", "How is a covalent bond formed in methane?", "covalent_bonding"],
    ["visual-test-4", "What is an atom?", null],
  ];
  tablets = await openAll(qs.map(([l, q], i) => [l, q, 9341 + i]));
  const r1 = await Promise.all(tablets.map((t, i) => run(t, { expectLesson: qs[i][2] !== null })));
  r1.forEach((r, i) => (qs[i][2] ? report(r, qs[i][2]) : check(`${r.label}: "${r.question}" → spoken answer, no lesson`, !r.lesson, r.transcript)));
  const cov = r1[2];
  console.log(`   covalent lesson title: ${cov.title}`);
  await Promise.all(tablets.map((t) => t.close()));
  tablets = [];

  console.log("Round 2: interruption on one tablet while another tablet has its own lesson");
  tablets = await openAll([["visual-test-1", "What happens when electricity passes through water?", 9351], ["visual-test-2", "How are the atoms in carbon dioxide bonded?", 9352]]);
  const [a, b] = tablets;
  const [ra, rb] = await Promise.all([run(a, { expectLesson: true, interruptAtStep: 1 }), run(b, { expectLesson: true })]);
  check(`${ra.label}: "${ra.question}" → same electrolysis lesson (different wording)`, ra.lesson === "electrolysis_water", ra.transcript);
  check(`${ra.label}: mic during the lesson stops it at once and listens`, ra.interrupted && ra.interruptMs < 1500, `${ra.interruptMs} ms`);
  report(rb, "covalent_bonding");
  check(`${rb.label}: other tablet's lesson ran to the end`, rb.eyesBack && rb.steps.length >= 4);
} catch (err) {
  check("FAILED", false, String(err.message ?? err));
} finally {
  await Promise.all(tablets.map((t) => t.close()));
  for (const l of labels) execFileSync(join(ROOT, "tablet.sh"), ["disable", l], { env, stdio: "ignore" });
  const failed = results.filter((r) => !r.ok).length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
