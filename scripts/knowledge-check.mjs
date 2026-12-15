#!/usr/bin/env node
/**
 * Live check of the tourism and National Budget 2027 collections through the whole voice pipeline (running stack
 * required): question text → Piper speech → upload → Whisper → router → collection → Claude Code CLI → figure and
 * citation check → TTS → the asking tablet.
 *
 *   node scripts/knowledge-check.mjs [baseUrl=https://localhost:4443] [aiServiceUrl=http://127.0.0.1:8001]
 *
 * 1. Sequential: tourism, budget, missing information, an unpublished document, a 2026-vs-2027 question, a
 *    question needing two documents, Tamil, and chemistry/general questions that must keep their own path.
 * 2. Four tablets at once: tourism, budget, chemistry and general; every tablet must get its own answer.
 * Uses temporary tablet logins know-test-1..4, disabled again at the end.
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

async function ask(token, question, label, language = "en", voice = undefined) {
  const form = new FormData();
  form.append("language", language);
  if (voice) form.append("voice", voice);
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
      if (s.audioUrl) {
        const audio = await fetch(`${BASE}${s.audioUrl}`);
        audioOk = audio.ok;
        // KNOWLEDGE_SAVE_AUDIO=<folder>: keep the spoken answers (e.g. to measure the voice's pitch).
        if (audio.ok && process.env.KNOWLEDGE_SAVE_AUDIO) {
          const { writeFileSync } = await import("node:fs");
          writeFileSync(join(process.env.KNOWLEDGE_SAVE_AUDIO, `${requestId}.wav`), Buffer.from(await audio.arrayBuffer()));
        }
      }
      return { label, voice: voice ?? null, question, requestId, status: s.status, transcript: s.transcript, language: s.language, answer: s.answerText, error: s.error, audioOk, wallMs: Date.now() - t0 };
    }
  }
}

const SEQUENTIAL = [
  "What are the famous tourist attractions in Trincomalee?",
  "Tell me about historical places in Batticaloa.",
  "What nature and wildlife attractions are there in Ampara?",
  "What is Sri Lanka's National Budget 2027?",
  "How much is allocated for education in the 2027 budget?",
  "What are the healthcare allocations in the 2027 budget?",
  "What are the tax related proposals in the 2027 budget?",
  "What is the budget deficit for 2027?",
  "How much does the 2027 budget give to the Eastern Province?",
  "What does the Medium Term Debt Management Strategy 2027 to 2031 say?",
  "What was the education budget in 2026?",
  "Compare total government revenue and total expenditure in the 2027 budget.",
  "What is the entrance fee for Pigeon Island National Park?",
  ["திருகோணமலையில் பார்க்க வேண்டிய இடங்கள் என்ன?", "ta"],
  "What is an atom?",
  "What is the capital of France?",
];
// KNOWLEDGE_QUESTIONS=<file>: one question per line ("ta<TAB>question" for another language, "en<TAB>question<TAB>mira"
// to ask a robot) instead of the list above.
if (process.env.KNOWLEDGE_QUESTIONS) {
  const { readFileSync } = await import("node:fs");
  SEQUENTIAL.length = 0;
  for (const line of readFileSync(process.env.KNOWLEDGE_QUESTIONS, "utf8").split("\n").filter((l) => l.trim())) {
    const [a, b, c] = line.split("\t");
    SEQUENTIAL.push(b ? [b, a, c] : a);
  }
}
const PARALLEL = [
  // [tablet, question, what its own answer must contain, robot]
  ["know-test-1", "When is the best time to visit Arugam Bay?", /arugam|surf|april|may|september|october/i, "mira"],
  ["know-test-2", "What is the total expenditure in the 2027 budget?", /expenditure|billion|trillion/i, "mira"],
  ["know-test-3", "What is an isotope?", /isotope/i, "cara"],
  ["know-test-4", "Who is the president of the United States?", /help you with Sri Lanka's National Budget 2027 and Eastern Province tourism only/, "mira"],
];

const labels = PARALLEL.map(([l]) => l);
const results = [];
try {
  const tokens = Object.fromEntries(await Promise.all(labels.map(async (l) => [l, await session(l)])));
  console.log("== sequential (know-test-1) ==");
  for (const item of SEQUENTIAL) {
    const [q, lang, voice] = Array.isArray(item) ? item : [item, "en"];
    const r = await ask(tokens["know-test-1"], q, "know-test-1", lang, voice);
    results.push({ phase: "sequential", ...r });
    console.log(JSON.stringify(r));
  }
  console.log("== four tablets at once ==");
  const par = await Promise.all(PARALLEL.map(([l, q, , v]) => ask(tokens[l], q, l, "en", v)));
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
