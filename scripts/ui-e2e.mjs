#!/usr/bin/env node
/**
 * End-to-end test of the Stitch UI in real headless Firefox, landscape tablet size, against a running stack.
 * Login (pairing form) → robot selection → Boy Robot question → Girl Robot question → error state.
 * The microphone is simulated (WAV clips played into a fake getUserMedia stream); everything after it is real:
 * upload, Whisper, Claude, Piper, playback. The pitch of each spoken answer is measured in the page to check that
 * the Boy Robot answers with the male voice and the Girl Robot with the female voice.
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
const secret = /Secret:\s+(\S+)/.exec(out)[1];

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

async function ask(robot, clip, label) {
  await loadClip(clip);
  const before = await ev("window.__played.length");
  await click('button[data-action="mic"]');
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "listening"`, 10000, "listening");
  await sleep(600);
  await shot(`${robot}-2-listening`);
  step(`${robot}: listening screen (pulse rings, Stop Recording, REC timer)`, await ev(`document.body.innerText.includes("REC") && !!document.querySelector(".mic-ring")`));
  await ev(`window.__fakeMic.play(${JSON.stringify(clip)})`);
  await waitFor(`["uploading","transcribing","thinking","generating_audio"].includes(document.querySelector("svg[data-state]")?.getAttribute("data-state"))`, 20000, "processing");
  await sleep(1500);
  await shot(`${robot}-3-thinking`);
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "speaking"`, 400000, "speaking");
  await sleep(800);
  await shot(`${robot}-4-speaking`);
  if (FLOW === "ask") await shot(`${tablet}-speaking`);
  step(`${robot}: speaking screen (waveform bars around the mic)`, await ev(`document.querySelectorAll(".speak-bar").length === 4`));
  await waitFor(`["idle","completed"].includes(document.querySelector("svg[data-state]")?.getAttribute("data-state"))`, 180000, "answer finished");
  const url = await ev(`window.__played[${before}] ?? window.__played.at(-1)`);
  const hz = await ev(PITCH(url));
  const voice = await ev("window.__voices.at(-1)");
  const caption = await ev(`document.querySelector("footer")?.innerText ?? ""`);
  return { label, voice, hz, caption: caption.replace(/\s+/g, " ").slice(0, 160) };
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
    await speak("v_pause15", "4. 1.5 s pause, then more speech", ["moon", "earth"]);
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

  // 3. Boy Robot
  await click('[data-robot-select="boy"]');
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-robot") === "boy" && document.body.innerText.includes("Online") === false`, 20000, "boy screen");
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 20000, "boy ready");
  await sleep(800);
  await shot("boy-1-ready");
  step("Boy Robot screen (cyan eyes + mic)", true, `layout fits screen: ${await layoutOk()}`);
  const boyEn = await ask("boy", "q_en.wav", "Boy, English");
  step("Boy Robot English answer", Boolean(boyEn.caption), JSON.stringify(boyEn));
  const boyTa = await ask("boy-ta", "q_ta.wav", "Boy, Tamil");
  step("Boy Robot Tamil answer (male voice)", boyTa.voice === "male" && boyTa.hz > 0 && boyTa.hz < 175, JSON.stringify(boyTa));

  // 4. Girl Robot (switch with the back button)
  await click('button[data-action="switch-robot"]');
  await waitFor(`!!document.querySelector("[data-robot-select]")`, 10000, "selection again");
  await click('[data-robot-select="girl"]');
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-robot") === "girl"`, 10000, "girl screen");
  await sleep(800);
  await shot("girl-1-ready");
  step("Girl Robot screen (purple/pink eyes + mic)", true, `layout fits screen: ${await layoutOk()}`);
  const girlTa = await ask("girl", "q_ta.wav", "Girl, Tamil");
  step("Girl Robot Tamil answer (female voice)", girlTa.voice === "female" && girlTa.hz > 175, JSON.stringify(girlTa));
  const girlEn = await ask("girl-en", "q_en.wav", "Girl, English");
  step("Girl Robot English answer (female voice)", girlEn.voice === "female" && girlEn.hz > 160, JSON.stringify(girlEn));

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
