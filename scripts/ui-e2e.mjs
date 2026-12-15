#!/usr/bin/env node
/**
 * End-to-end test of the Stitch UI in real headless Firefox, landscape tablet size, against a running stack.
 * Login (pairing form) → robot selection → Boy Robot question → Girl Robot question → error state.
 * The microphone is simulated (WAV clips played into a fake getUserMedia stream); everything after it is real:
 * upload, Whisper, Claude, Piper, playback. The pitch of each spoken answer is measured in the page to check that
 * Cara (first card) and Mira (second card) both answer with female voices, each with its own name on screen.
 *
 *   node scripts/ui-e2e.mjs <clipsDir with q_en.wav q_ta.wav tone.wav> <screenshotDir> [baseUrl] [width] [height]
 *
 * One-question mode (several can run at once, one per simulated tablet):
 *   UI_FLOW=ask UI_TABLET=ui-test-2 UI_PORT=9272 UI_ROBOT=girl UI_CLIP=q_ai.wav node scripts/ui-e2e.mjs ...
 *
 * Automatic-stop mode (clips + manifest.json with each clip's speech end, from a clip generator):
 *   UI_FLOW=vad node scripts/ui-e2e.mjs <vadClipsDir> <screenshotDir> [baseUrl]
 *   Measures the time from the end of speech to the automatic stop, checks pauses do not cut the question,
 *   and that silence and steady background noise never upload anything.
 *
 * Rotation mode: UI_FLOW=rotate node scripts/ui-e2e.mjs <clipsDir> <screenshotDir> [baseUrl] [width] [height]
 *   UI_NO_ORIENTATION_API=1 removes screen.orientation.lock (browsers without it).
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [clipsDir, shotDir, BASE = "https://localhost:4443", W = "1280", H = "800"] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = { steps: [] };
const step = (name, ok, detail = "") => {
  results.steps.push({ name, ok, detail });
  log(ok ? "✓" : "✗", name, detail);
};

// A fresh tablet login (ID + code) for the test.
const FLOW = process.env.UI_FLOW ?? "full";
const tablet = process.env.UI_TABLET ?? "ui-test";
const DEBUG_PORT = process.env.UI_PORT ?? "9271";
let out;
const env = { ...process.env, FRONTEND_URL: BASE, HTTPS_PORT: new URL(BASE).port };
try {
  out = execFileSync(join(ROOT, "tablet.sh"), ["add", tablet], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
} catch {
  execFileSync(join(ROOT, "tablet.sh"), ["enable", tablet], { env, stdio: "ignore" });
  out = execFileSync(join(ROOT, "tablet.sh"), ["rotate", tablet], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}
const secret = /(?:Secret|Pairing code):\s+(\S+)/.exec(out)[1];

const PRELOAD = `() => {
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.002;
  const noise = ctx.createBufferSource(); noise.buffer = noiseBuf; noise.loop = true; noise.connect(dest); noise.start();
  const cache = new Map();
  window.__fakeMic = {
    async load(name, b64) {
      if (cache.has(name)) return;
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      cache.set(name, await ctx.decodeAudioData(bin.buffer));
    },
    play(name) { const s = ctx.createBufferSource(); s.buffer = cache.get(name); s.connect(dest); s.start(); window.__clipStart = performance.now(); return cache.get(name).duration * 1000; },
    noise(gain) {
      if (window.__noise) { window.__noise.stop(); window.__noise = null; }
      if (!gain) return;
      const b = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), x = b.getChannelData(0);
      for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * gain;
      const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(dest); s.start(); window.__noise = s;
    },
  };
  navigator.mediaDevices.getUserMedia = async () => { await ctx.resume(); return new MediaStream(dest.stream.getAudioTracks().map((t) => t.clone())); };
  window.__errors = [];
  addEventListener("error", (e) => window.__errors.push(String(e.message)));
  addEventListener("unhandledrejection", (e) => window.__errors.push(String(e.reason)));
  if (${JSON.stringify(process.env.UI_NO_ORIENTATION_API === "1")} && window.ScreenOrientation) {
    Object.defineProperty(ScreenOrientation.prototype, "lock", { value: undefined, configurable: true });
  }
  // Every robot state change, with its time.
  window.__states = [];
  new MutationObserver((list) => {
    for (const m of list) if (m.attributeName === "data-state") window.__states.push([m.target.getAttribute("data-state"), performance.now()]);
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-state"] });
  // The microphone's copy of the state: counted only while no eyes are shown (a picture lesson).
  new MutationObserver((list) => {
    for (const m of list) if (!document.querySelector("svg[data-state]") && m.target.matches?.('button[data-action="mic"]')) window.__states.push([m.target.dataset.eye, performance.now()]);
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-eye"] });
  // Record which voice each question asked for (form field "voice").
  window.__voices = [];
  const f = window.fetch;
  window.fetch = (input, init) => {
    if (String(input).includes("/api/voice/submit") && init && init.body instanceof FormData) window.__voices.push(init.body.get("voice"));
    return f(input, init);
  };
  // Remember the last answer audio URL the app played.
  const play = HTMLMediaElement.prototype.play;
  window.__played = [];
  window.__ended = 0;
  HTMLMediaElement.prototype.play = function () {
    if (this.src && !this.src.startsWith("data:")) {
      window.__played.push(this.src);
      if (!this.__watched) { this.__watched = true; this.addEventListener("ended", () => window.__ended++); }
    }
    return play.call(this);
  };
}`;

/** Median pitch (Hz) of an audio URL, measured in the page (autocorrelation over voiced frames). */
const PITCH = (url) => `(async () => {
  const buf = await (await fetch(${JSON.stringify(url)})).arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, 16000);
  const a = await ctx.decodeAudioData(buf);
  const x = a.getChannelData(0), sr = a.sampleRate, n = Math.round(0.04 * sr), out = [];
  for (let i = 0; i + n < x.length; i += n >> 1) {
    let m = 0; for (let k = 0; k < n; k++) m += x[i + k]; m /= n;
    let e = 0; for (let k = 0; k < n; k++) e += (x[i + k] - m) ** 2;
    if (Math.sqrt(e / n) < 0.02) continue;
    const lo = Math.floor(sr / 400), hi = Math.floor(sr / 70);
    let best = 0, bk = 0;
    for (let lag = lo; lag < hi; lag++) { let s = 0; for (let k = 0; k + lag < n; k++) s += (x[i + k] - m) * (x[i + k + lag] - m); if (s > best) { best = s; bk = lag; } }
    if (best > 0.3 * e && bk) out.push(sr / bk);
  }
  out.sort((p, q) => p - q);
  return Math.round(out[out.length >> 1] || 0);
})()`;

const profile = mkdtempSync(join(homedir(), "re-ui-profile-"));
writeFileSync(join(profile, "user.js"), ['user_pref("media.navigator.permission.disabled", true);', 'user_pref("media.autoplay.default", 0);'].join("\n"));
const ff = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, `--remote-debugging-port=${DEBUG_PORT}`], { stdio: "ignore" });
let ws;
for (let i = 0; i < 60 && !ws; i++) {
  try {
    const s = new WebSocket(`ws://127.0.0.1:${DEBUG_PORT}/session`);
    await new Promise((res, rej) => ((s.onopen = res), (s.onerror = rej)));
    ws = s;
  } catch {
    await sleep(500);
  }
}
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  msg.type === "error" ? p.rej(new Error(`${msg.error}: ${msg.message}`)) : p.res(msg.result);
};
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const des = (v) => (!v ? undefined : v.type === "array" ? v.value.map(des) : v.type === "object" ? Object.fromEntries(v.value.map(([k, x]) => [k, des(x)])) : v.type === "null" || v.type === "undefined" ? null : v.value);
let context;
const ev = async (expression, gesture = false) => {
  const r = await send("script.evaluate", { expression, target: { context }, awaitPromise: true, userActivation: gesture });
  if (r.type === "exception") throw new Error(r.exceptionDetails?.text);
  return des(r.result);
};
const waitFor = async (expr, ms, what) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await ev(expr).catch(() => false)) return true;
    await sleep(200);
  }
  throw new Error(`timed out: ${what}`);
};
const state = () => ev(`document.querySelector("svg[data-state]")?.getAttribute("data-state") ?? null`);
const shot = async (name) => {
  const r = await send("browsingContext.captureScreenshot", { context });
  writeFileSync(join(shotDir, `${name}.png`), Buffer.from(r.data, "base64"));
};
const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click(), 1`, true);
const loadClip = async (f) => ev(`window.__fakeMic.load(${JSON.stringify(f)}, ${JSON.stringify(readFileSync(join(clipsDir, f)).toString("base64"))})`);
/** Layout check: nothing scrolls, everything is inside the screen. */
const layoutOk = () => ev(`document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1`);

/** The robot's state: on the eyes, or on the microphone button while a picture lesson replaces the eyes. */
const EYE = `(document.querySelector("svg[data-state]")?.getAttribute("data-state") ?? document.querySelector('button[data-action="mic"]')?.dataset.eye)`;

async function ask(robot, clip, label) {
  await loadClip(clip);
  const before = await ev("window.__played.length");
  await click('button[data-action="mic"]');
  await waitFor(`${EYE} === "listening"`, 10000, "listening");
  await sleep(600);
  await shot(`${robot}-2-listening`);
  step(`${robot}: listening screen (pulse rings, Stop Recording, REC timer)`, await ev(`document.body.innerText.includes("REC") && !!document.querySelector(".mic-ring")`));
  await ev(`window.__fakeMic.play(${JSON.stringify(clip)})`);
  await waitFor(`["uploading","transcribing","thinking","generating_audio"].includes(${EYE})`, 20000, "processing");
  await sleep(1500);
  await shot(`${robot}-3-thinking`);
  await waitFor(`${EYE} === "speaking"`, 400000, "speaking");
  await sleep(800);
  await shot(`${robot}-4-speaking`);
  if (FLOW === "ask") await shot(`${tablet}-speaking`);
  step(`${robot}: speaking screen (waveform bars around the mic)`, await ev(`document.querySelectorAll(".speak-bar").length === 4`));
  await waitFor(`["idle","completed"].includes(${EYE})`, 180000, "answer finished");
  const url = await ev(`window.__played[${before}] ?? window.__played.at(-1)`);
  const hz = await ev(PITCH(url));
  const voice = await ev("window.__voices.at(-1)");
  const caption = await ev(`document.querySelector("footer")?.innerText ?? ""`);
  return { label, voice, hz, caption: caption.replace(/\s+/g, " ").slice(0, 300) };
}

try {
  await send("session.new", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
  context = (await send("browsingContext.getTree", {})).contexts[0].context;
  await send("browsingContext.setViewport", { context, viewport: { width: Number(W), height: Number(H) } });
  await send("script.addPreloadScript", { functionDeclaration: PRELOAD });
  await send("browsingContext.navigate", { context, url: BASE + "/", wait: "complete" });

  // 1. Login
  await waitFor(`!!document.querySelector("form input")`, 20000, "login form");
  await sleep(500);
  await shot("0-login");
  step("login screen shown", true);
  await ev(`(() => {
    const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
    const [idEl, codeEl] = document.querySelectorAll("form input");
    set(idEl, ${JSON.stringify(tablet)}); set(codeEl, ${JSON.stringify(secret)});
    return 1;
  })()`);
  await click('form button[type="submit"]');

  // 2. Robot selection
  await waitFor(`!!document.querySelector("[data-robot-select]")`, 20000, "robot selection");
  await sleep(800);
  await shot("1-select");
  step("login → robot selection", true, `layout fits screen: ${await layoutOk()}`);

  if (FLOW === "rotate") {
    const GEOMETRY = `(() => {
      const main = document.querySelector("main[data-orientation]");
      const f = main.getBoundingClientRect();
      const sel = { back: '[data-action="switch-robot"]', name: "main h1", rotate: '[data-action="rotate"]', status: 'header [role="status"]',
        language: 'header [role="radiogroup"], header .tabular-nums', eyes: "svg[data-state]", mic: 'button[data-action="mic"]', footer: "main > footer" };
      const r = {}, outside = [], overlaps = [];
      for (const [k, q] of Object.entries(sel)) {
        const el = document.querySelector(q); if (!el) { outside.push(k + " missing"); continue; }
        const b = el.getBoundingClientRect(); r[k] = b;
        if (b.left < Math.max(0, f.left) - 1 || b.right > Math.min(innerWidth, f.right) + 1 || b.top < Math.max(0, f.top) - 1 || b.bottom > Math.min(innerHeight, f.bottom) + 1) outside.push(k);
      }
      const ks = Object.keys(r);
      for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
        const a = r[ks[i]], b = r[ks[j]];
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps.push(ks[i] + "/" + ks[j]);
      }
      const scroll = document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1;
      return { orientation: main.dataset.orientation, frame: [Math.round(f.width), Math.round(f.height)], eyesWidth: Math.round(r.eyes?.width ?? 0), outside, overlaps, scroll };
    })()`;
    const layout = async (label) => {
      await sleep(500); // the 280 ms layout transition
      const g = await ev(GEOMETRY);
      step(`${label}: ${g.orientation} layout ${g.frame.join("×")}, eyes ${g.eyesWidth}px`, !g.outside.length && !g.overlaps.length && !g.scroll, JSON.stringify({ outside: g.outside, overlaps: g.overlaps, scroll: g.scroll }));
      return g;
    };
    const rotate = async () => {
      await click('[data-action="rotate"]');
      await sleep(400);
    };
    const orientationNow = () => ev(`document.querySelector("main[data-orientation]").dataset.orientation`);
    const robotState = () => ev(`document.querySelector("svg[data-state]")?.getAttribute("data-state")`);

    await click('[data-robot-select="boy"]');
    await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 20000, "ready");
    await ev(`window.__marker = "same page"; 1`);
    const first = await layout(`start (device ${W}×${H})`);
    await shot(`rot-${W}x${H}-1-${first.orientation}`);

    // 1-2, 5: rotate while idle, both ways
    await rotate();
    const second = await layout("1. after rotate (idle)");
    await shot(`rot-${W}x${H}-2-${second.orientation}`);
    step("1. rotate switched the layout", second.orientation !== first.orientation, `${first.orientation} → ${second.orientation}`);
    await rotate();
    const third = await layout("2. rotate back");
    step("2. rotate back restored the layout", third.orientation === first.orientation);
    step("no reload, still signed in, same robot", (await ev(`window.__marker`)) === "same page" && !(await ev(`!!document.querySelector("form input")`)) && (await ev(`document.querySelector("svg[data-state]").dataset.robot`)) === "boy");

    // 6: rotate during recording: recording continues, then stops by itself and is answered
    await loadClip("v_pause15.wav");
    await click('button[data-action="mic"]');
    await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "listening"`, 10000, "listening");
    await ev(`window.__fakeMic.play("v_pause15.wav")`);
    await sleep(900);
    await rotate();
    await layout("6. rotated while recording");
    await shot(`rot-${W}x${H}-3-recording`);
    step("6. still recording after rotate", (await robotState()) === "listening");
    await sleep(1500);
    await rotate(); // and back, in the pause between the two sentences
    step("6. still recording after rotating back mid-pause", (await robotState()) === "listening");
    await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "speaking"`, 120000, "speaking");
    const heard = (await ev(`document.querySelector("footer p")?.innerText ?? ""`)).toLowerCase();
    step("6. whole question recorded and answered", heard.includes("moon") && heard.includes("earth"), heard);

    // 7: rotate while the robot speaks: playback continues to the end
    await sleep(600);
    const endedBefore = await ev("window.__ended");
    await rotate();
    await layout("7. rotated while speaking");
    await shot(`rot-${W}x${H}-4-speaking`);
    await sleep(1000);
    step("7. still speaking 1 s after rotate", (await robotState()) === "speaking");
    await waitFor(`["idle","completed"].includes(document.querySelector("svg[data-state]")?.getAttribute("data-state"))`, 120000, "answer finished");
    step("7. answer audio played to its end (not cut off)", (await ev("window.__ended")) === endedBefore + 1);

    // 5: persistence: reload keeps this tablet's choice
    const before = await orientationNow();
    await send("browsingContext.reload", { context, wait: "complete" });
    await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 20000, "ready after reload");
    step("saved orientation restored after reopening", (await orientationNow()) === before, before);
    const errors = await ev("window.__errors");
    step("no page errors", !errors.length, JSON.stringify(errors));
    throw Object.assign(new Error("done"), { done: true });
  }

  // The eyes carry the state; while a picture lesson replaces them, the microphone button does (data-eye).
  const stateIs = (...ss) => `${JSON.stringify(ss)}.includes(document.querySelector("svg[data-state]")?.getAttribute("data-state") ?? document.querySelector('button[data-action="mic"]')?.dataset.eye)`;
  const firstAfter = (s) => ev(`(() => { const i = window.__states.findIndex(([x]) => x === ${JSON.stringify(s)}); return i < 0 ? null : window.__states.slice(i + 1).find(([x]) => x !== ${JSON.stringify(s)}) ?? null; })()`);
  const hint = () => ev(`document.querySelector("[data-mic-hint]")?.innerText ?? ""`);

  if (FLOW === "controls") {
    // Microphone control: TAP TO SPEAK → STOP button → disabled while working → tap during the answer interrupts (Cara: the questions are chemistry).
    await click('[data-robot-select="boy"]');
    await waitFor(stateIs("idle"), 20000, "ready");
    await sleep(600);
    await shot("ctl-1-idle");
    step("idle: microphone shows TAP TO SPEAK", (await hint()) === "TAP TO SPEAK", await hint());

    await loadClip("v_long.wav");
    await ev(`window.__states.length = 0`);
    await click('button[data-action="mic"]');
    await waitFor(stateIs("listening"), 10000, "listening");
    const dur = await ev(`window.__fakeMic.play("v_long.wav")`);
    await sleep(600);
    await shot("ctl-2-listening");
    step("listening: the microphone is a STOP button with a recording indicator",
      await ev(`!!document.querySelector('button[data-action="mic"] [data-stop-icon]') && document.querySelector('button[data-action="mic"]').getAttribute("aria-pressed") === "true" && !!document.querySelector(".mic-ring")`) && (await hint()) === "TAP TO STOP",
      await hint());
    await sleep(2200); // mid-sentence
    const tStop = await ev("performance.now()");
    await click('button[data-action="mic"]');
    await waitFor(`!${stateIs("listening")}`, 5000, "recording to end");
    const after = await firstAfter("listening");
    const clipLeft = Math.round(dur - (tStop - (await ev("window.__clipStart"))));
    step(`manual STOP ended the recording ${Math.round(after[1] - tStop)} ms after the tap (speech still playing, ${clipLeft} ms left)`,
      ["uploading", "transcribing"].includes(after[0]) && after[1] - tStop < 500 && clipLeft > 1000, JSON.stringify(after));

    await waitFor(stateIs("transcribing", "thinking", "generating_audio"), 20000, "working");
    const uploads = await ev("window.__voices.length");
    await ev(`document.querySelector('button[data-action="mic"]').click(), 1`, true);
    await sleep(700);
    await shot("ctl-3-thinking");
    step("while working, tapping the microphone starts nothing",
      (await ev(`document.querySelector('button[data-action="mic"]').disabled`)) && (await ev("window.__voices.length")) === uploads && !(await ev(stateIs("listening"))));

    await waitFor(stateIs("speaking", "error"), 400000, "speaking");
    if (await ev(stateIs("error"))) throw new Error("answer failed: " + (await ev(`document.querySelector('[role="alert"]')?.innerText ?? ""`)));
    await sleep(1500);
    await shot("ctl-4-speaking");
    step("speaking: microphone shows TAP TO INTERRUPT", (await hint()) === "TAP TO INTERRUPT", await hint());
    const heardFirst = (await ev(`document.querySelector("footer p")?.innerText ?? ""`)).toLowerCase();
    await ev(`(() => { window.__pausedAt = 0; const p = HTMLMediaElement.prototype.pause; HTMLMediaElement.prototype.pause = function () { if (!window.__pausedAt) window.__pausedAt = performance.now(); return p.call(this); }; return 1; })()`);
    await loadClip("q_en.wav");
    await ev(`window.__states.length = 0`);
    const tInt = await ev("performance.now()");
    await click('button[data-action="mic"]');
    await waitFor(stateIs("listening"), 3000, "listening after interrupt");
    const listenAt = await ev(`window.__states.find(([x]) => x === "listening")?.[1] ?? 0`);
    const pausedAt = await ev("window.__pausedAt");
    const stillPlaying = await ev(`[...document.querySelectorAll("audio")].some((a) => !a.paused)`);
    step(`tapping during the answer stopped the voice after ${Math.round(pausedAt - tInt)} ms and listened after ${Math.round(listenAt - tInt)} ms`,
      pausedAt > 0 && pausedAt - tInt < 300 && listenAt - tInt < 1500 && !stillPlaying, `first answer was for: ${heardFirst.slice(0, 80)}`);
    await sleep(300);
    await ev(`window.__fakeMic.play("q_en.wav")`);
    await waitFor(`!${stateIs("listening")}`, 20000, "second question recorded");
    await waitFor(stateIs("speaking", "idle", "completed", "error"), 240000, "second answer");
    const heard2 = (await ev(`document.querySelector("footer p")?.innerText ?? ""`)).toLowerCase();
    step("the new question is answered right after the interruption", (await ev(stateIs("speaking", "idle", "completed"))) && heard2.includes("atom"), heard2.slice(0, 120));
    await waitFor(stateIs("idle", "completed"), 240000, "answer finished");
    const errors = await ev("window.__errors");
    step("no page errors", !errors.length, JSON.stringify(errors));
    throw Object.assign(new Error("done"), { done: true });
  }

  if (FLOW === "fit") {
    // Screen fit: every control inside the visible area, no scrolling, at several tablet sizes, with and without the
    // enclosure's margins (calibration). The eyes stay centred horizontally.
    const CHECK = `(() => {
      const st = getComputedStyle(document.documentElement);
      const px = (v, ref) => { const d = document.createElement("div"); d.style.cssText = "position:fixed;visibility:hidden;width:" + v; document.body.append(d); const w = d.getBoundingClientRect().width; d.remove(); return w; };
      const frame = document.querySelector("main") ? document.body.getBoundingClientRect() : null;
      const pad = getComputedStyle(document.body);
      const box = { left: parseFloat(pad.paddingLeft), top: parseFloat(pad.paddingTop), right: innerWidth - parseFloat(pad.paddingRight), bottom: innerHeight - parseFloat(pad.paddingBottom) };
      const sel = { back: '[data-action="switch-robot"]', name: "main h1", eyes: "svg[data-state]", mic: 'button[data-action="mic"]', hint: "[data-mic-hint]", footer: "main > footer", language: 'header [role="radiogroup"]' };
      const outside = [], at = {};
      for (const [k, q] of Object.entries(sel)) {
        const el = document.querySelector(q); if (!el) { outside.push(k + " missing"); continue; }
        const b = el.getBoundingClientRect(); at[k] = [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)];
        if (b.left < box.left - 1 || b.right > box.right + 1 || b.top < box.top - 1 || b.bottom > box.bottom + 1) outside.push(k);
      }
      const e = document.querySelector("svg[data-state]").getBoundingClientRect();
      const centreOff = Math.round((e.left + e.right) / 2 - (box.left + box.right) / 2);
      const scroll = document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1 || document.body.scrollHeight > document.body.clientHeight + 1;
      const bg = getComputedStyle(document.documentElement).backgroundColor + " / " + getComputedStyle(document.body).backgroundColor;
      return { box: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)], outside, scroll, centreOff, eyes: Math.round(e.width), bg, at };
    })()`;
    await click('[data-robot-select="boy"]');
    await waitFor(stateIs("idle"), 20000, "ready");
    const sizes = (process.env.UI_FIT_SIZES ?? "1280x800,1340x800,1024x600,1194x834,1920x1200,800x1280").split(",");
    for (const fit of [null, { top: 4, right: 3, bottom: 6, left: 3 }]) {
      await ev(fit ? `localStorage.setItem("robot.screenFit", ${JSON.stringify(JSON.stringify(fit))}), 1` : `localStorage.removeItem("robot.screenFit"), 1`);
      for (const size of sizes) {
        const [w, h] = size.split("x").map(Number);
        await send("browsingContext.setViewport", { context, viewport: { width: w, height: h } });
        await send("browsingContext.reload", { context, wait: "complete" });
        await waitFor(stateIs("idle"), 20000, "ready after resize");
        await sleep(700);
        const g = await ev(CHECK);
        const name = `fit-${size}${fit ? "-enclosure" : ""}`;
        await shot(name);
        step(`${size}${fit ? " with enclosure margins 4/3/6/3 %" : ""}: all controls visible, eyes ${g.eyes}px, ${g.centreOff} px off centre`,
          !g.outside.length && !g.scroll && Math.abs(g.centreOff) <= 2 && g.bg.split(" / ").every((c) => c === "rgb(8, 14, 29)"), JSON.stringify({ outside: g.outside, scroll: g.scroll, box: g.box, bg: g.bg }));
      }
    }
    await ev(`localStorage.removeItem("robot.screenFit"), 1`);
    // Calibration screen (a fresh page load, so it starts from no margins)
    await send("browsingContext.setViewport", { context, viewport: { width: 1280, height: 800 } });
    await send("browsingContext.reload", { context, wait: "complete" });
    await waitFor(stateIs("idle"), 20000, "ready");
    await ev(`location.hash = "fit", 1`);
    await waitFor(`!!document.querySelector("[data-screen-fit]")`, 10000, "calibration screen");
    for (const b of ["top+", "top+", "bottom+", "bottom+", "bottom+", "left+", "right+"]) await click(`[data-fit="${b}"]`);
    await sleep(300);
    await shot("fit-calibration");
    await click("[data-fit-save]");
    await sleep(300);
    const saved = await ev(`localStorage.getItem("robot.screenFit")`);
    const pad = await ev(`(() => { const p = getComputedStyle(document.body); return [p.paddingTop, p.paddingRight, p.paddingBottom, p.paddingLeft].map((v) => Math.round(parseFloat(v))); })()`);
    step("calibration: Save keeps the margins on the tablet and applies them at once", saved === JSON.stringify({ top: 1, right: 0.5, bottom: 1.5, left: 0.5 }) && pad[0] === 8 && pad[2] === 12 && !(await ev(`!!document.querySelector("[data-screen-fit]")`)), `${saved} padding ${pad}`);
    await ev(`localStorage.removeItem("robot.screenFit"), 1`);
    throw Object.assign(new Error("done"), { done: true });
  }

  if (FLOW === "vad") {
    const manifest = JSON.parse(readFileSync(join(clipsDir, "manifest.json"), "utf8"));
    await click('[data-robot-select="boy"]');
    await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 20000, "ready");
    const leftListening = async (ms) => {
      await waitFor(`(() => { const s = document.querySelector("svg[data-state]")?.getAttribute("data-state"); return s && s !== "listening"; })()`, ms, "recording to end");
      // The first state after listening (uploading can be too brief to see by polling).
      return ev(`(() => { const i = window.__states.findIndex(([s]) => s === "listening"); return window.__states.slice(i + 1).find(([s]) => s !== "listening"); })()`);
    };
    const tapAndListen = async () => {
      await ev(`window.__states.length = 0`);
      await click('button[data-action="mic"]');
      await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "listening"`, 10000, "listening");
      return ev(`window.__states.find(([s]) => s === "listening")?.[1] ?? performance.now()`);
    };
    const settle = () => waitFor(`["idle","completed","error"].includes(document.querySelector("svg[data-state]")?.getAttribute("data-state"))`, 240000, "answer finished");

    const speak = async (clip, label, mustHear) => {
      await loadClip(`${clip}.wav`);
      await tapAndListen();
      await sleep(400);
      await ev(`window.__fakeMic.play(${JSON.stringify(clip + ".wav")})`);
      const [next, at] = await leftListening(20000);
      const speechEnd = await ev(`window.__clipStart + ${manifest[clip].speechEndS * 1000}`);
      const stopDelay = Math.round(at - speechEnd);
      await settle();
      const heard = (await ev(`document.querySelector("footer p")?.innerText ?? ""`)).toLowerCase();
      const ok = ["uploading", "transcribing"].includes(next) && stopDelay >= 1800 && stopDelay <= 2500 && mustHear.every((w) => heard.includes(w));
      step(`${label}: auto-stop ${stopDelay} ms after speech ended`, ok, `next state: ${next}; heard: ${heard}`);
    };

    await speak("v_normal", "1-2. normal question", ["france"]);
    await speak("v_pause1", "3. 1 s pause, then more speech", ["moon", "earth"]);
    // "from" proves the part after the pause was recorded (Whisper sometimes hears "earth" as "birth").
    await speak("v_pause15", "4. 1.5 s pause, then more speech", ["moon", "from"]);
    await speak("v_multi", "5. three sentences, 0.7 s and 1.2 s pauses", ["question", "lanka", "largest"]);

    const silent = async (label) => {
      const uploads = await ev("window.__voices.length");
      const t0 = await tapAndListen();
      const [next, at] = await leftListening(15000);
      await sleep(500);
      const notice = await ev(`document.querySelector("footer")?.innerText ?? ""`);
      const uploaded = (await ev("window.__voices.length")) - uploads;
      step(`${label}: ended after ${((at - t0) / 1000).toFixed(1)} s, uploads: ${uploaded}`, next === "idle" && uploaded === 0, `state: ${next}; shown: ${notice.replace(/\s+/g, " ").slice(0, 120)}`);
    };
    await silent("6. silent after the tap");
    await shot("vad-silent");

    await ev(`window.__fakeMic.noise(0.025)`); // steady fan/traffic-like noise, RMS ~0.014
    await sleep(1500);
    await silent("7a. background noise only");
    await speak("v_normal", "7b. question over background noise", ["france"]);
    await ev(`window.__fakeMic.noise(0)`);
    throw Object.assign(new Error("done"), { done: true });
  }

  if (FLOW === "ask") {
    const robot = process.env.UI_ROBOT ?? "boy";
    await click(`[data-robot-select="${robot}"]`);
    await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 20000, "ready");
    const t0 = Date.now();
    const r = await ask(`${tablet}-${robot}`, process.env.UI_CLIP, `${tablet} ${robot}`);
    step(`${tablet}: answer received`, Boolean(r.caption), JSON.stringify({ ...r, totalMs: Date.now() - t0, caption: r.caption.slice(0, 400) }));
    throw Object.assign(new Error("done"), { done: true });
  }

  // 3. Cara (first card)
  await click('[data-robot-select="boy"]');
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-robot") === "boy" && document.body.innerText.includes("Online") === false`, 20000, "boy screen");
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 20000, "boy ready");
  await sleep(800);
  await shot("boy-1-ready");
  step("Cara screen (cyan eyes + mic, name shown)", await ev(`document.body.innerText.includes("Cara")`), `layout fits screen: ${await layoutOk()}`);
  const boyEn = await ask("boy", "q_en.wav", "Boy, English");
  step("Cara answers chemistry (female voice)", Boolean(boyEn.caption) && boyEn.voice === "cara" && boyEn.hz > 160 && !boyEn.caption.includes("please ask"), JSON.stringify(boyEn));
  const boyBudget = await ask("boy-budget", "q_en_budget.wav", "Boy, budget");
  step("Cara: a budget question is sent to Mira", boyBudget.voice === "cara" && boyBudget.caption.includes("please ask Mira."), JSON.stringify(boyBudget));
  const boyTa = await ask("boy-ta", "q_ta.wav", "Boy, Tamil");
  step("Cara: a Tamil question gets only the English-only sentence (female voice)", boyTa.voice === "cara" && boyTa.hz > 175 && boyTa.caption.includes("Sorry, I can only answer questions in English. Please ask me in English."), JSON.stringify(boyTa));

  // 4. Mira (switch with the back button)
  await click('button[data-action="switch-robot"]');
  await waitFor(`!!document.querySelector("[data-robot-select]")`, 10000, "selection again");
  await click('[data-robot-select="girl"]');
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-robot") === "girl"`, 10000, "girl screen");
  await sleep(800);
  await shot("girl-1-ready");
  step("Mira screen (blue eyes + mic, name shown)", await ev(`document.body.innerText.includes("Mira")`), `layout fits screen: ${await layoutOk()}`);
  const girlTa = await ask("girl", "q_ta.wav", "Girl, Tamil");
  step("Mira: a Tamil question gets only the English-only sentence (female voice)", girlTa.voice === "mira" && girlTa.hz > 175 && girlTa.caption.includes("Sorry, I can only answer questions in English. Please ask me in English."), JSON.stringify(girlTa));
  const girlEn = await ask("girl-en", "q_en.wav", "Girl, English");
  step("Mira: a chemistry question is sent to Cara (female voice)", girlEn.voice === "mira" && girlEn.hz > 160 && girlEn.caption.includes("For Chemistry, please ask Cara."), JSON.stringify(girlEn));
  const girlBudget = await ask("girl-budget", "q_en_budget.wav", "Girl, budget");
  step("Mira answers the 2027 budget from her documents (female voice)", girlBudget.voice === "mira" && girlBudget.hz > 160 && /health/i.test(girlBudget.caption) && !girlBudget.caption.includes("please ask"), JSON.stringify(girlBudget));

  // 5. Error state: a tone (not speech) gets past the tablet's silence check; speech recognition finds no words.
  await loadClip("tone.wav");
  await click('button[data-action="mic"]');
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "listening"`, 10000, "listening");
  await sleep(300);
  await ev(`window.__fakeMic.play("tone.wav")`);
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "error"`, 60000, "error");
  await sleep(600);
  await shot("girl-5-error");
  step("error state (red eyes, mic off, message)", true, (await ev(`document.querySelector('[role="alert"]')?.innerText ?? ""`)).replace(/\s+/g, " "));
} catch (err) {
  if (!err.done) step("FAILED", false, String(err.message ?? err));
  await shot("failure").catch(() => {});
} finally {
  await send("session.end").catch(() => {});
  ws.close();
  ff.kill();
  await sleep(800);
  rmSync(profile, { recursive: true, force: true });
  execFileSync(join(ROOT, "tablet.sh"), ["disable", tablet], { env, stdio: "ignore" });
  writeFileSync(join(shotDir, `results-${tablet}.json`), JSON.stringify(results, null, 1));
  process.exit(results.steps.every((s) => s.ok) ? 0 : 1);
}
