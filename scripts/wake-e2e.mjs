#!/usr/bin/env node
/**
 * End-to-end test of the hands-free assistant in real headless Firefox against the running HTTPS stack (./start.sh).
 *
 * The microphone is simulated: getUserMedia returns a Web Audio stream (quiet background noise) into which this
 * script plays WAV clips at chosen moments. Everything after the microphone is real: the on-device wake-word
 * engine (WebAssembly worker), the greeting, silence detection, upload, Whisper, Claude, Piper and playback.
 * Times come from the page's own clock (window.__robotDiag), so latencies are measured inside the browser.
 *
 *   node scripts/wake-e2e.mjs single   <clipsDir> <outJson> [tablet=wake-1] [language=auto]
 *   node scripts/wake-e2e.mjs falsewake <clipsDir> <outJson>
 *   node scripts/wake-e2e.mjs multi    <clipsDir> <outJson> <n>
 *   node scripts/wake-e2e.mjs disconnect <clipsDir> <outJson>   (stop and restart the backend when told)
 *
 * Tablets are created/rotated with ./tablet.sh. Firefox cannot import the local CA here, so the test profile is
 * told to accept the laptop's certificate (acceptInsecureCerts); certificate trust itself is checked with curl.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [mode, clipsDir, outFile, arg4, arg5] = process.argv.slice(2);
if (!mode || !clipsDir || !outFile) {
  console.error("usage: node scripts/wake-e2e.mjs <single|falsewake|multi|disconnect> <clipsDir> <outJson> [...]");
  process.exit(2);
}
const BASE = process.env.APP_URL ?? "https://localhost:4443";
const clips = JSON.parse(readFileSync(join(clipsDir, "clips.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function pairingLink(tablet) {
  const run = (cmd) =>
    execFileSync(join(ROOT, "tablet.sh"), [cmd, tablet], { env: { ...process.env, FRONTEND_URL: BASE }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let out;
  try {
    out = run("add");
  } catch {
    out = run("rotate");
  }
  const m = /https:\/\/\S+#pair=\S+/.exec(out);
  if (!m) throw new Error(`no pairing link for ${tablet}`);
  return m[0];
}

/** Injected before the app loads: a controllable fake microphone and the tablet's language preference. */
const PRELOAD = (language) => `() => {
  try { ${language ? `localStorage.setItem("robot-eye.language", ${JSON.stringify(language)});` : ""} } catch {}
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
    play(name) {
      const buf = cache.get(name);
      const src = ctx.createBufferSource(); src.buffer = buf; src.connect(dest);
      const startedAt = performance.timeOrigin + performance.now();
      src.start();
      return { startedAt, durationMs: buf.duration * 1000 };
    },
  };
  // A fresh stream per call, like a real browser (the app stops the tracks it opened).
  navigator.mediaDevices.getUserMedia = async () => { await ctx.resume(); return new MediaStream(dest.stream.getAudioTracks().map((t) => t.clone())); };
}`;

let portSeq = 9260;
class Tablet {
  constructor(name, language) {
    this.name = name;
    this.language = language;
    this.port = portSeq++;
  }

  async open() {
    this.profile = mkdtempSync(join(homedir(), "re-wake-profile-"));
    writeFileSync(
      join(this.profile, "user.js"),
      ['user_pref("media.navigator.permission.disabled", true);', 'user_pref("media.autoplay.default", 0);', 'user_pref("media.autoplay.block-webaudio", false);'].join("\n"),
    );
    this.ff = spawn("firefox", ["--headless", "--no-remote", "--profile", this.profile, `--remote-debugging-port=${this.port}`], { stdio: "ignore" });
    this.id = 0;
    this.pending = new Map();
    for (let i = 0; i < 60 && !this.ws; i++) {
      try {
        const s = new WebSocket(`ws://127.0.0.1:${this.port}/session`);
        await new Promise((res, rej) => ((s.onopen = res), (s.onerror = rej)));
        this.ws = s;
      } catch {
        await sleep(500);
      }
    }
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      msg.type === "error" ? p.rej(new Error(`${msg.error}: ${msg.message}`)) : p.res(msg.result);
    };
    await this.send("session.new", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
    this.context = (await this.send("browsingContext.getTree", {})).contexts[0].context;
    await this.send("script.addPreloadScript", { functionDeclaration: PRELOAD(this.language) });
    await this.send("browsingContext.navigate", { context: this.context, url: pairingLink(this.name), wait: "complete" });
    if (mode === "button") {
      await this.waitFor(() => this.eval(`Boolean(document.querySelector('button[data-action="mic"]')) && document.body.innerText.includes("Online")`), 30000, "speak button");
      log(`${this.name}: speak-button mode ready`);
      return;
    }
    await this.waitFor(() => this.eval(`Boolean(document.querySelector('button[data-action="enable"]'))`), 30000, "app loaded");
    // The one Enable tap, as a user gesture.
    await this.send("script.evaluate", {
      expression: `document.querySelector('button[data-action="enable"]').click()`,
      target: { context: this.context },
      awaitPromise: false,
      userActivation: true,
    });
    await this.waitState("waiting_wake", 120000);
    const wake = await this.eval("window.__robotDiag.wake");
    log(`${this.name}: hands-free ready (wake engine loaded in ${wake?.loadMs} ms)`);
  }

  send(method, params = {}) {
    return new Promise((res, rej) => {
      const i = ++this.id;
      this.pending.set(i, { res, rej });
      this.ws.send(JSON.stringify({ id: i, method, params }));
    });
  }

  async eval(expression) {
    const r = await this.send("script.evaluate", { expression, target: { context: this.context }, awaitPromise: true, resultOwnership: "none" });
    if (r.type === "exception") throw new Error(`page exception: ${JSON.stringify(r.exceptionDetails?.text)}`);
    return deserialize(r.result);
  }

  async waitFor(fn, timeoutMs, what) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (await fn()) return true;
      await sleep(150);
    }
    throw new Error(`${this.name}: timed out waiting for ${what}`);
  }

  state() {
    return this.eval(`document.querySelector("svg[data-state]")?.getAttribute("data-state")`);
  }

  waitState(state, timeoutMs = 60000) {
    return this.waitFor(async () => (await this.state()) === state, timeoutMs, `state ${state}`);
  }

  async load(file) {
    const b64 = readFileSync(join(clipsDir, file)).toString("base64");
    await this.eval(`window.__fakeMic.load(${JSON.stringify(file)}, ${JSON.stringify(b64)})`);
  }

  async play(file) {
    await this.load(file);
    return this.eval(`window.__fakeMic.play(${JSON.stringify(file)})`);
  }

  diagSince(t) {
    return this.eval(`JSON.stringify(window.__robotDiag.events.filter((e) => e.t >= ${t}))`).then((s) => JSON.parse(s));
  }

  captions() {
    return this.eval(`[...document.querySelectorAll("div[lang] > p")].map((p) => p.innerText).join(" | ")`);
  }

  async close() {
    await this.send("session.end").catch(() => {});
    this.ws?.close();
    this.ff?.kill();
    await sleep(500);
    if (this.profile) rmSync(this.profile, { recursive: true, force: true });
  }
}

/** BiDi remote values → plain JS (enough for strings, numbers, booleans, objects, arrays). */
function deserialize(v) {
  if (!v) return undefined;
  switch (v.type) {
    case "string":
    case "number":
    case "boolean":
      return v.value;
    case "null":
    case "undefined":
      return null;
    case "array":
      return v.value.map(deserialize);
    case "object":
      return Object.fromEntries(v.value.map(([k, val]) => [typeof k === "string" ? k : deserialize(k), deserialize(val)]));
    default:
      return v.value;
  }
}

const first = (events, name, after = 0) => events.find((e) => e.name === name && e.t >= after);

/**
 * One full conversation: say the wake word (up to 3 tries with different recordings), wait for the greeting to
 * end, ask the question, and follow it to the end. Returns the measured timings.
 */
async function conversation(tab, question, opts = {}) {
  const t0 = await tab.eval("performance.timeOrigin + performance.now()");
  const r = { tablet: tab.name, question: question.file, questionLang: question.lang, wakeAttempts: 0 };
  let wakeClip;
  for (let attempt = 0; attempt < 3; attempt++) {
    wakeClip = clips.wake[(opts.wakeIndex ?? 0) + attempt] ?? clips.wake[attempt];
    r.wakeAttempts++;
    const played = await tab.play(wakeClip.file);
    const phraseEnd = played.startedAt + wakeClip.endS * 1000;
    try {
      await tab.waitFor(async () => (await tab.state()) !== "waiting_wake", wakeClip.endS * 1000 + 4000, "wake");
      const ev = await tab.diagSince(t0);
      const wake = ev.find((e) => e.name === "wake");
      r.wakeLatencyMs = Math.round(wake.at - phraseEnd);
      break;
    } catch {
      r.wakeMisses = (r.wakeMisses ?? 0) + 1;
      log(`${tab.name}: wake clip ${wakeClip.file} not detected (miss ${r.wakeMisses})`);
    }
  }
  if (r.wakeLatencyMs === undefined) {
    r.outcome = "wake_not_detected";
    return r;
  }

  let qPlayed;
  if (opts.bargeIn) {
    await tab.waitFor(async () => (await tab.diagSince(t0)).some((e) => e.name === "greeting_start"), 15000, "greeting start");
    await sleep(300);
    qPlayed = await tab.play(question.file);
  } else if (opts.offline) {
    qPlayed = null; // the robot must say at once that the server is unavailable, without recording
    await tab.waitState("error", 10000);
  } else if (opts.silent) {
    qPlayed = null;
  } else {
    await tab.waitFor(async () => (await tab.diagSince(t0)).some((e) => e.name === "recording_start"), 20000, "recording start");
    await sleep(200);
    qPlayed = await tab.play(question.file);
  }

  // Follow the conversation until the robot is waiting for the wake word again (or reports an error).
  await tab.waitFor(
    async () => {
      const s = await tab.state();
      return s === "waiting_wake" || s === "error" || s === "paused" || s === "idle";
    },
    opts.timeoutMs ?? 240000,
    "end of conversation",
  );
  const endState = await tab.state();
  r.captions = await tab.captions();
  if (endState === "error") {
    r.error = await tab.eval(`document.querySelector('[role="alert"] p')?.innerText ?? ""`);
    await tab.waitState("waiting_wake", 20000).catch(() => {});
  }
  const ev = await tab.diagSince(t0);
  const at = (name) => first(ev, name)?.t;
  const greetStart = at("greeting_start");
  const greetEnd = at("greeting_end");
  r.greeting = greetStart ? "played" : ev.some((e) => e.name === "greeting_unavailable") ? "text only" : "none";
  r.bargeIn = ev.some((e) => e.name === "greeting_barge_in");
  if (greetStart && greetEnd) r.greetingMs = Math.round(greetEnd - greetStart);
  const recStop = first(ev, "recording_stop");
  r.recordingStopReason = recStop?.reason;
  if (qPlayed && recStop) r.speechEndLatencyMs = Math.round(recStop.t - (qPlayed.startedAt + qPlayed.durationMs));
  const up = at("state:uploading");
  const tr = at("event:voice:transcribing");
  const th = at("event:voice:thinking");
  const ga = at("event:voice:generating-audio");
  const done = at("event:voice:completed");
  const speak = at("state:speaking");
  const back = ev.filter((e) => e.name === "state:waiting_wake").at(-1)?.t;
  if (up && tr) r.queueWaitMs = Math.round(tr - up);
  if (tr && th) r.sttMs = Math.round(th - tr);
  if (th && ga) r.claudeMs = Math.round(ga - th);
  if (ga && done) r.ttsMs = Math.round(done - ga);
  if (recStop && speak) r.totalMs = Math.round(speak - recStop.t); // end of question → robot starts speaking
  if (speak && back) r.speakingThenWaitingMs = Math.round(back - speak);
  r.notice = ev.some((e) => e.name === "recording_stop" && !e.heardSpeech) ? "no_question" : undefined;
  r.outcome = endState === "error" || opts.offline ? (ev.some((e) => e.name === "state:error") ? "error" : "no_error_shown") : speak ? "answered" : opts.silent ? "no_question" : "no_answer";
  r.returnedToWaiting = (await tab.state()) === "waiting_wake";
  log(`${tab.name}: ${question.file} → ${r.outcome}; wake ${r.wakeLatencyMs} ms; speech-end ${r.speechEndLatencyMs} ms; queue ${r.queueWaitMs}; STT ${r.sttMs}; Claude ${r.claudeMs}; TTS ${r.ttsMs}; total ${r.totalMs} ms; back to waiting: ${r.returnedToWaiting}`);
  if (r.captions) log(`   captions: ${r.captions.slice(0, 220)}`);
  return r;
}

const results = { mode, startedAt: new Date().toISOString(), conversations: [] };
const tabs = [];
try {
  if (mode === "single") {
    const tab = new Tablet(arg4 ?? "wake-1", arg5 ?? null);
    tabs.push(tab);
    await tab.open();
    const q = (f) => clips.questions.find((x) => x.file.startsWith(f));
    const plan = [
      [q("q0"), {}],
      [q("q3"), {}],
      [q("q1"), {}],
      [clips.questions.find((x) => x.source === "human"), {}],
      [q("q2"), { bargeIn: true }],
      [q("q4"), {}],
      [q("q0"), { silent: true, timeoutMs: 40000 }],
    ];
    for (const [i, [question, opts]] of plan.entries()) {
      results.conversations.push({ ...(await conversation(tab, question, { ...opts, wakeIndex: i % clips.wake.length })), scenario: opts.bargeIn ? "speaks during greeting" : opts.silent ? "wake word, no question" : "normal" });
      await tab.waitState("waiting_wake", 30000).catch(() => {});
      await sleep(1500);
    }
    results.wakeEngine = await tab.eval("window.__robotDiag.wake");
  } else if (mode === "falsewake") {
    const tab = new Tablet("wake-fa", null);
    tabs.push(tab);
    await tab.open();
    const t0 = await tab.eval("performance.timeOrigin + performance.now()");
    let audioMs = 0;
    const wakes = [];
    for (const f of clips.negatives) {
      const p = await tab.play(f);
      audioMs += p.durationMs;
      const end = Date.now() + p.durationMs + 1500;
      while (Date.now() < end) {
        if ((await tab.state()) !== "waiting_wake") {
          wakes.push({ file: f });
          log(`FALSE WAKE during ${f}`);
          await tab.waitState("waiting_wake", 60000).catch(() => {});
        }
        await sleep(300);
      }
    }
    const ev = await tab.diagSince(t0);
    results.falseWake = { audioMinutes: +(audioMs / 60000).toFixed(1), wakes: ev.filter((e) => e.name === "wake").length, files: wakes };
    results.wakeEngine = await tab.eval("window.__robotDiag.wake");
    log(`false-wake test: ${results.falseWake.wakes} wakes in ${results.falseWake.audioMinutes} min of speech`);
  } else if (mode === "multi") {
    const n = Number(arg4 ?? 4);
    const langs = ["ta", "en", "en", "ta"]; // Sinhala speech recognition is a known limitation (docs/KNOWN_LIMITATIONS.md)
    for (let i = 0; i < n; i++) tabs.push(new Tablet(`wake-${i + 1}`, langs[i % langs.length]));
    for (const t of tabs) await t.open();
    const qFor = (t, round) => {
      const pool = clips.questions.filter((q) => q.lang === t.language);
      return pool[(round + tabs.indexOf(t)) % pool.length];
    };
    for (let round = 0; round < 2; round++) {
      log(`── round ${round + 1}: all ${n} tablets say the wake word at once`);
      const rs = await Promise.all(tabs.map((t, i) => conversation(t, qFor(t, round), { wakeIndex: (i + round) % clips.wake.length, timeoutMs: 400000 })));
      results.conversations.push(...rs.map((r) => ({ ...r, round: round + 1 })));
      await sleep(2000);
    }
  } else if (mode === "button") {
    // Speak-button mode (wake word off): tap the microphone, ask, silence ends the recording, answer.
    const tab = new Tablet("btn-test", null);
    tabs.push(tab);
    await tab.open();
    for (const q of [clips.questions[2], clips.questions[3]]) {
      const t0 = await tab.eval("performance.timeOrigin + performance.now()");
      await tab.send("script.evaluate", { expression: `document.querySelector('button[data-action="mic"]').click()`, target: { context: tab.context }, awaitPromise: false, userActivation: true });
      await tab.waitState("listening", 10000);
      await sleep(300);
      await tab.play(q.file);
      await tab.waitFor(async () => (await tab.diagSince(t0)).some((e) => e.name === "state:speaking"), 120000, "answer");
      await tab.waitState("idle", 120000);
      const ev = await tab.diagSince(t0);
      const r = { question: q.file, events: ev.map((e) => e.name).join(" "), captions: await tab.captions(), backToIdle: true };
      results.conversations.push(r);
      log(`${q.file}:`, r.events);
      log("captions:", r.captions.slice(0, 200));
    }
  } else if (mode === "tap") {
    // "Tap to ask" backup: no wake word, one tap, then the question.
    const tab = new Tablet("wake-tap", null);
    tabs.push(tab);
    await tab.open();
    const t0 = await tab.eval("performance.timeOrigin + performance.now()");
    await tab.send("script.evaluate", { expression: `document.querySelector('button[data-action="ask-now"]').click()`, target: { context: tab.context }, awaitPromise: false, userActivation: true });
    await tab.waitFor(async () => (await tab.diagSince(t0)).some((e) => e.name === "recording_start"), 20000, "recording start");
    await sleep(200);
    await tab.play(clips.questions[2].file);
    await tab.waitFor(async () => (await tab.diagSince(t0)).some((e) => e.name === "state:speaking"), 120000, "answer");
    await tab.waitState("waiting_wake", 120000);
    const ev = await tab.diagSince(t0);
    results.tap = { events: ev.map((e) => e.name).join(" "), captions: await tab.captions(), backToWaiting: true };
    log("tap to ask:", results.tap.events);
    log("captions:", results.tap.captions.slice(0, 200));
  } else if (mode === "disconnect") {
    const tab = new Tablet("wake-dc", null);
    tabs.push(tab);
    await tab.open();
    log("STEP 1: normal conversation");
    results.conversations.push({ ...(await conversation(tab, clips.questions[0])), scenario: "before disconnect" });
    log("STEP 2: backend goes away while the tablet waits for the wake word");
    writeFileSync(join(dirname(outFile), "disconnect.signal"), "stop");
    await tab.waitFor(async () => /Offline|Connecting/.test(await tab.eval("document.body.innerText")), 60000, "offline badge");
    results.offlineShown = true;
    const r = await conversation(tab, clips.questions[2], { timeoutMs: 60000, offline: true });
    results.conversations.push({ ...r, scenario: "wake word while server is down" });
    log("STEP 3: backend back; tablet must reconnect by itself");
    writeFileSync(join(dirname(outFile), "disconnect.signal"), "start");
    await tab.waitFor(async () => /Online/.test(await tab.eval("document.body.innerText")), 240000, "reconnected");
    results.reconnected = true;
    results.conversations.push({ ...(await conversation(tab, clips.questions[1])), scenario: "after reconnect" });
  }
} catch (err) {
  results.failure = String(err.message ?? err);
  log("FAILED:", results.failure);
  for (const t of tabs) {
    if (!t.ws) continue;
    const ev = await t.eval("JSON.stringify(window.__robotDiag.events.slice(-30))").catch(() => "[]");
    results.lastEvents = { ...(results.lastEvents ?? {}), [t.name]: JSON.parse(ev) };
    const t0 = JSON.parse(ev)[0]?.t ?? 0;
    log(`${t.name} last events:`, JSON.parse(ev).map((e) => `${e.name}@${Math.round(e.t - t0)}${e.reason ? "(" + e.reason + ")" : ""}`).join(" "));
  }
} finally {
  for (const t of tabs) await t.close();
  writeFileSync(outFile, JSON.stringify(results, null, 1));
  log("saved", outFile);
}
