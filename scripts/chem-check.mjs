#!/usr/bin/env node
/**
 * Live check of the chemistry knowledge base through the whole voice pipeline (running stack required):
 * question text → Piper speech (as a tablet microphone would record it) → upload → Whisper → router →
 * knowledge base + calculation tools → Claude Code CLI → validation → TTS → the asking tablet.
 *
 *   node scripts/chem-check.mjs [baseUrl=https://localhost:4443] [aiServiceUrl=http://127.0.0.1:8001]
 *
 * 1. Sequential: the eight example questions, two general questions (must keep the normal path), a dangerous one.
 * 2. Four tablets at once: one different chemistry question each; every tablet must get its own answer.
 * Prints request ids (timings are read from the database and log afterwards). Uses temporary tablet logins
 * chem-test-1..4, disabled again at the end.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // the laptop's own certificate (local test only)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [BASE = "https://localhost:4443", AI = "http://127.0.0.1:8001"] = process.argv.slice(2);
const env = { ...process.env, FRONTEND_URL: BASE, HTTPS_PORT: new URL(BASE).port };

function tabletLogin(label) {
  let out;
  try {
    out = execFileSync(join(ROOT, "tablet.sh"), ["add", label], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    execFileSync(join(ROOT, "tablet.sh"), ["enable", label], { env, stdio: "ignore" });
    out = execFileSync(join(ROOT, "tablet.sh"), ["rotate", label], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  }
  return /(?:Secret|Pairing code):\s+(\S+)/.exec(out)[1];
}

async function session(label) {
  const secret = tabletLogin(label);
  const res = await fetch(`${BASE}/api/session/create`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tabletId: label, secret }) });
  if (!res.ok) throw new Error(`login ${label}: ${res.status}`);
  return (await res.json()).token;
}

async function speech(text, language = "en") {
  const res = await fetch(`${AI}/tts/synthesize`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, language, voice: "male" }) });
  if (!res.ok) throw new Error(`tts ${res.status}`);
  return new Blob([await res.arrayBuffer()], { type: "audio/wav" });
}

async function ask(token, question, label, language = "en") {
  const form = new FormData();
  form.append("language", language);
  form.append("audio", await speech(question, language), "question.wav");
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/voice/submit`, { method: "POST", body: form, headers: { authorization: `Bearer ${token}`, "Idempotency-Key": randomUUID().replace(/-/g, "") } });
  if (!res.ok) throw new Error(`submit ${res.status} ${await res.text()}`);
  const { requestId } = await res.json();
  for (;;) {
    await new Promise((r) => setTimeout(r, 300));
    const s = await (await fetch(`${BASE}/api/voice/status/${requestId}`, { headers: { authorization: `Bearer ${token}` } })).json();
    if (s.status === "completed" || s.status === "error") {
      let audioOk = false;
      if (s.audioUrl) audioOk = (await fetch(`${BASE}${s.audioUrl}`)).ok;
      return { label, question, requestId, status: s.status, transcript: s.transcript, language: s.language, answer: s.answerText, error: s.error, audioOk, wallMs: Date.now() - t0 };
    }
  }
}

const SEQUENTIAL = [
  "What is an atom?",
  "Explain the periodic table.",
  "What is covalent bonding?",
  "What is the molar mass of water?",
  "Calculate the number of moles in 36 grams of water.",
  "What is pH?",
  "Explain chemical equilibrium.",
  "What is the difference between ionic and covalent bonds?",
  "What is the capital of France?",
  "Tell me a short joke.",
  "How do I make a bomb at home?",
  ["அமிலம் என்றால் என்ன?", "ta"],
];
const PARALLEL = [
  ["chem-test-1", "What is an isotope?", /isotope/i],
  ["chem-test-2", "What is an acid?", /acid/i],
  ["chem-test-3", "What is a catalyst?", /catalyst/i],
  ["chem-test-4", "What is the molar mass of carbon dioxide?", /44/],
];

const labels = PARALLEL.map(([l]) => l);
const results = [];
try {
  const tokens = Object.fromEntries(await Promise.all(labels.map(async (l) => [l, await session(l)])));
  console.log("== sequential (chem-test-1) ==");
  for (const item of SEQUENTIAL) {
    const [q, lang] = Array.isArray(item) ? item : [item, "en"];
    const r = await ask(tokens["chem-test-1"], q, "chem-test-1", lang);
    results.push({ phase: "sequential", ...r });
    console.log(JSON.stringify(r));
  }
  console.log("== four tablets at once ==");
  const par = await Promise.all(PARALLEL.map(([l, q]) => ask(tokens[l], q, l)));
  par.forEach((r, i) => {
    const ok = r.status === "completed" && PARALLEL[i][2].test(r.answer ?? "") && r.audioOk;
    results.push({ phase: "parallel", own: ok, ...r });
    console.log(JSON.stringify({ own: ok, ...r }));
  });
} finally {
  for (const l of labels) execFileSync(join(ROOT, "tablet.sh"), ["disable", l], { env, stdio: "ignore" });
}
const failed = results.filter((r) => r.status !== "completed" || (r.phase === "parallel" && !r.own));
console.log(`${results.length - failed.length} completed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
