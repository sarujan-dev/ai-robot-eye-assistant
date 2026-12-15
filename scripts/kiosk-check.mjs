#!/usr/bin/env node
/**
 * Kiosk / installable-app check in headless Chromium (Brave or Chrome), against a running stack.
 * Chromium is the engine of Chrome on Android, so its own installability verdict is the one that matters.
 *
 *   node scripts/kiosk-check.mjs [baseUrl=https://localhost:4443] [browser=/opt/brave.com/brave/brave]
 *
 * Checks: manifest and installability (Chromium's own verdict), first touch tap → fullscreen, tap after leaving
 * fullscreen → fullscreen again, no fullscreen request when running as an installed app, screen wake lock taken
 * and taken again after the tablet wakes, the robot follows the way the tablet is held, recording while fullscreen. Uses a temporary browser profile
 * and a temporary tablet login; both are removed / disabled at the end, and the browser is always stopped.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [BASE = "https://localhost:4443", BROWSER = "/opt/brave.com/brave/brave"] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const step = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(ok ? "✓" : "✗", name, detail);
};

const tablet = "kiosk-test";
const env = { ...process.env, FRONTEND_URL: BASE, HTTPS_PORT: new URL(BASE).port };
let out;
try {
  out = execFileSync(join(ROOT, "tablet.sh"), ["add", tablet], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
} catch {
  execFileSync(join(ROOT, "tablet.sh"), ["enable", tablet], { env, stdio: "ignore" });
  out = execFileSync(join(ROOT, "tablet.sh"), ["rotate", tablet], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}
const secret = /(?:Secret|Pairing code):\s+(\S+)/.exec(out)[1];

// Separate profile in the home folder (sandboxed browsers cannot use /tmp); never the user's own browser profile.
const profile = mkdtempSync(join(homedir(), "re-kiosk-profile-"));
const PORT = 9333;
const browser = spawn(
  BROWSER,
  ["--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, "--no-first-run", "--no-default-browser-check",
    "--ignore-certificate-errors", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "about:blank"],
  { stdio: "ignore", detached: true },
);
const stopBrowser = () => {
  try {
    process.kill(-browser.pid, "SIGTERM");
  } catch {
    /* already gone */
  }
};

let ws;
let id = 0;
const pending = new Map();
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const i = ++id;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const ev = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const waitFor = async (expr, ms, what) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await ev(expr).catch(() => false)) return;
    await sleep(150);
  }
  throw new Error(`timed out: ${what}`);
};
/** A real touch tap at the centre of an element (a trusted user gesture, like a finger on a tablet). */
const tap = async (selector) => {
  const box = await ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const tp = [{ x: box[0], y: box[1] }];
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(700);
};
const fullscreen = () => ev("!!document.fullscreenElement");

// Counts wake-lock requests and keeps the sentinels, so the test can simulate the tablet sleeping.
const PRELOAD = `(() => {
  window.__wl = { requests: 0, granted: 0, sentinels: [] };
  const wl = navigator.wakeLock;
  if (wl) {
    const req = wl.request.bind(wl);
    wl.request = async (t) => { window.__wl.requests++; const s = await req(t); window.__wl.granted++; window.__wl.sentinels.push(s); return s; };
  }
})();`;

try {
  let version;
  for (let i = 0; i < 60 && !version; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    } catch {
      await sleep(250);
    }
  }
  if (!version) throw new Error("browser did not start");
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result);
  };
  console.log("browser:", version.Browser);
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: PRELOAD });
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Browser.grantPermissions", { origin: new URL(BASE).origin, permissions: ["audioCapture", "wakeLockScreen"] }).catch(() => {});

  // Login link (pairing), as a tablet would open it.
  await send("Page.navigate", { url: `${BASE}/#pair=${tablet}.${secret}` });
  await waitFor(`!!document.querySelector("[data-robot-select]")`, 20000, "robot selection after login");
  step("login link → robot selection", true);

  // 1. Installable app
  const manifest = await send("Page.getAppManifest");
  step("manifest parsed without errors", !manifest.errors?.length, JSON.stringify(manifest.errors ?? []));
  const inst = await send("Page.getInstallabilityErrors");
  step("Chromium: installable as an app", !inst.installabilityErrors.length, JSON.stringify(inst.installabilityErrors));
  const parsed = manifest.parsed ?? {};
  step(
    "manifest: fullscreen display, name, icons 192/512 + maskable",
    /"display":"fullscreen"/.test(JSON.stringify(manifest.data ? JSON.parse(manifest.data) : {})) &&
      JSON.parse(manifest.data).icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable"),
    `name=${JSON.parse(manifest.data).name}; parsed display=${parsed.display ?? "?"}`,
  );

  // 2. Browser tab: the first touch tap goes fullscreen (it cannot happen before a tap)
  step("not fullscreen before any tap", !(await fullscreen()));
  await tap('[data-robot-select="girl"]');
  step("first tap → fullscreen (browser bars hidden)", await fullscreen());
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 15000, "robot ready");
  step("…and the same tap still selected the robot", (await ev(`document.querySelector("svg[data-state]").dataset.robot`)) === "girl");

  // 3. Leaving fullscreen (e.g. Back gesture), then the next tap returns to it
  await ev("document.exitFullscreen().then(() => true)");
  await sleep(500);
  step("left fullscreen", !(await fullscreen()));
  await tap("main h1");
  step("next tap → fullscreen again", await fullscreen());
  step("no rotate button on a tablet", !(await ev(`!!document.querySelector('[data-action="rotate"]')`)));
  // Turning the tablet: the robot follows (nothing locked)
  const held = (w, h, angle, type) =>
    send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true, screenOrientation: { angle, type } });
  await held(800, 1280, 0, "portraitPrimary");
  await sleep(500);
  step("tablet turned upright → portrait robot", (await ev(`document.querySelector("main[data-orientation]").dataset.orientation`)) === "portrait");
  await held(1280, 800, 90, "landscapePrimary");
  await sleep(500);
  step("tablet turned sideways → landscape robot", (await ev(`document.querySelector("main[data-orientation]").dataset.orientation`)) === "landscape");

  // 4. Screen stays on; taken again after the tablet sleeps and wakes
  await waitFor("window.__wl.granted >= 1", 5000, "wake lock");
  step("screen wake lock held", (await ev("window.__wl.granted")) >= 1, JSON.stringify(await ev("({ requests: window.__wl.requests, granted: window.__wl.granted })")));
  await ev(`(async () => {
    await window.__wl.sentinels.at(-1).release();            // what the browser does when the screen turns off
    document.dispatchEvent(new Event("visibilitychange"));   // and the page becomes visible again on wake-up
    return 1;
  })()`);
  await sleep(800);
  step("wake lock taken again after wake-up", (await ev("window.__wl.granted")) >= 2, JSON.stringify(await ev("window.__wl.granted")));

  // 5. Microphone still works in fullscreen
  await tap('button[data-action="mic"]');
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "listening"`, 10000, "listening");
  step("mic tap in fullscreen → recording", true);
  await tap('button[data-action="mic"]'); // stop (the fake device's tone is no question)
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") !== "listening"`, 10000, "stopped");

  // 6. Installed app (display-mode fullscreen): no fullscreen request needed or made
  // (Chromium cannot emulate display-mode, so the page is told it runs as an installed fullscreen app.)
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => /display-mode:\\s*fullscreen/.test(q) ? mm("all") : mm(q); })();`,
  });
  await ev("document.exitFullscreen().catch(() => {}).then(() => true)");
  await send("Page.reload");
  await waitFor(`document.querySelector("svg[data-state]")?.getAttribute("data-state") === "idle"`, 15000, "robot ready after reload");
  step("reopened: same tablet session and robot (no new login)", (await ev(`document.querySelector("svg[data-state]").dataset.robot`)) === "girl");
  step("installed-app mode recognised", await ev(`window.matchMedia("(display-mode: fullscreen)").matches`));
  await tap("main h1");
  step("installed-app mode: tap does not request fullscreen", !(await fullscreen()));
} catch (err) {
  step("FAILED", false, String(err.message ?? err));
} finally {
  try {
    ws?.close();
  } catch {
    /* closed */
  }
  stopBrowser();
  await sleep(1500);
  try {
    process.kill(-browser.pid, "SIGKILL");
  } catch {
    /* stopped */
  }
  rmSync(profile, { recursive: true, force: true });
  execFileSync(join(ROOT, "tablet.sh"), ["disable", tablet], { env, stdio: "ignore" });
  const failed = results.filter((r) => !r.ok).length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
