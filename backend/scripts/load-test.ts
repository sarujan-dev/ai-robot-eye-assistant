/**
 * Multi-tablet load test against the RUNNING system (backend + AI service + Claude CLI): real recordings,
 * real transcription, real answers, real voice output.
 *
 * Each simulated tablet pairs, logs in, opens its own Socket.IO connection and uploads recordings exactly like
 * the browser does. In "burst" mode all tablets ask at the same moment, every round (the worst case).
 * Checks isolation: every event a tablet receives must belong to its own session, and a tablet cannot read
 * another tablet's request status.
 *
 *   npx tsx scripts/load-test.ts [--tablets 4] [--rounds 8] [--base http://localhost:4000] [--out file.json]
 *
 * Uses the evaluation clips in storage/eval (English and Tamil). Makes real Claude requests.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { io, type Socket } from "socket.io-client";

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]! : def;
};
const TABLETS = Number(arg("tablets", "4"));
const ROUNDS = Number(arg("rounds", "8"));
const BASE = arg("base", "http://localhost:4000");
const OUT = arg("out", "");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

type Ev = { name: string; data: Record<string, unknown>; at: number };
interface Tablet {
  label: string;
  token: string;
  sessionId: string;
  socket: Socket;
  events: Ev[];
}
interface Result {
  tablet: string;
  round: number;
  lang: string;
  requestId: string;
  ok: boolean;
  code?: string;
  queuePosition: number | null;
  waitMs: number; // submit → transcribing starts (time in the queue)
  sttMs: number; // transcribing → thinking
  llmMs: number; // thinking → generating-audio
  ttsMs: number; // generating-audio → completed
  totalMs: number; // submit → completed (what the visitor waits, after they stop talking)
  audioOk: boolean;
}

function pairTablet(label: string): { label: string; secret: string } {
  const run = (cmd: string) =>
    execFileSync("npx", ["tsx", "src/cli/tablet.ts", cmd, label], {
      cwd: join(ROOT, "backend"),
      env: { ...process.env, FRONTEND_URL: "http://localhost:3000" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  let out: string;
  try {
    out = run("add");
  } catch {
    out = run("rotate");
  }
  const m = /#pair=([^.\s]+)\.(\S+)/.exec(out);
  if (!m) throw new Error(`could not pair ${label}`);
  return { label: m[1]!, secret: m[2]! };
}

async function connect(label: string, secret: string): Promise<Tablet> {
  const res = await fetch(`${BASE}/api/session/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tabletId: label, secret }),
  });
  if (!res.ok) throw new Error(`login failed for ${label}: ${res.status}`);
  const body = (await res.json()) as { token: string; sessionId: string };
  const socket = io(BASE, { auth: { token: body.token }, transports: ["websocket"], reconnection: false, forceNew: true });
  const events: Ev[] = [];
  socket.onAny((name, data) => events.push({ name, data, at: Date.now() }));
  await new Promise<void>((ok, fail) => {
    socket.once("connect", () => ok());
    socket.once("connect_error", fail);
  });
  return { label, token: body.token, sessionId: body.sessionId, socket, events };
}

async function ask(t: Tablet, clip: { file: string; lang: string }, round: number): Promise<Result> {
  const audio = readFileSync(join(ROOT, "storage/eval", clip.file));
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "rec.wav");
  form.append("language", "auto");
  const key = `load-${t.label}-${round}-${Date.now()}`;
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/voice/submit`, { method: "POST", headers: { Authorization: `Bearer ${t.token}`, "Idempotency-Key": key }, body: form });
  const base = { tablet: t.label, round, lang: clip.lang, queuePosition: null, waitMs: 0, sttMs: 0, llmMs: 0, ttsMs: 0, totalMs: 0, audioOk: false };
  if (!res.ok) return { ...base, requestId: "", ok: false, code: `http_${res.status}` };
  const { requestId } = (await res.json()) as { requestId: string };

  const mine = (name: string) => t.events.find((e) => e.name === name && e.data.requestId === requestId);
  const deadline = Date.now() + 240_000;
  while (!mine("voice:completed") && !mine("voice:error") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  const at = (n: string) => mine(n)?.at ?? NaN;
  const done = mine("voice:completed");
  const err = mine("voice:error");
  const r: Result = {
    ...base,
    requestId,
    ok: Boolean(done),
    code: err ? String(err.data.code) : done ? undefined : "no_result",
    queuePosition: (mine("voice:queued")?.data.position as number | undefined) ?? 0,
    waitMs: at("voice:transcribing") - t0,
    sttMs: at("voice:thinking") - at("voice:transcribing"),
    llmMs: at("voice:generating-audio") - at("voice:thinking"),
    ttsMs: at("voice:completed") - at("voice:generating-audio"),
    totalMs: (done?.at ?? err?.at ?? Date.now()) - t0,
  };
  if (done && typeof done.data.audioUrl === "string") {
    const a = await fetch(new URL(done.data.audioUrl, BASE));
    const buf = Buffer.from(await a.arrayBuffer());
    r.audioOk = a.ok && buf.toString("ascii", 0, 4) === "RIFF" && buf.length > 10_000;
  }
  return r;
}

const pct = (xs: number[], p: number) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]! : NaN;
};
const mean = (xs: number[]) => {
  const v = xs.filter(Number.isFinite);
  return v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
};
const s1 = (ms: number) => (Number.isFinite(ms) ? (ms / 1000).toFixed(1) : "-");

async function main() {
  const manifest = JSON.parse(readFileSync(join(ROOT, "storage/eval/manifest.json"), "utf8")) as Array<{ file: string; lang: string }>;
  // English and Tamil clips (the languages whose recognition works); Sinhala is excluded until its model is fixed.
  // Clips over 12 s are left out: spoken questions to a tablet are short, and long clips would distort the timings.
  const wavSeconds = (file: string) => {
    const b = readFileSync(join(ROOT, "storage/eval", file));
    return b.toString("ascii", 0, 4) === "RIFF" ? (b.length - 44) / b.readUInt32LE(28) : Infinity;
  };
  const clips = manifest.filter((c) => (c.lang === "en" || c.lang === "ta") && wavSeconds(c.file) <= 12);
  console.log(`clips: ${clips.length} (${clips.filter((c) => c.lang === "en").length} en, ${clips.filter((c) => c.lang === "ta").length} ta), ` +
    `mean ${(clips.reduce((a, c) => a + wavSeconds(c.file), 0) / clips.length).toFixed(1)} s`);
  console.log(`${TABLETS} tablets × ${ROUNDS} rounds (burst: all tablets ask at the same moment) → ${BASE}`);

  const tablets: Tablet[] = [];
  for (let i = 1; i <= TABLETS; i++) {
    const { label, secret } = pairTablet(`load-${i}`);
    tablets.push(await connect(label, secret));
  }

  const results: Result[] = [];
  const started = Date.now();
  for (let round = 1; round <= ROUNDS; round++) {
    const rs = await Promise.all(tablets.map((t, i) => ask(t, clips[(round * TABLETS + i) % clips.length]!, round)));
    results.push(...rs);
    const order = [...rs].sort((a, b) => a.totalMs - b.totalMs);
    console.log(`round ${round}: ` + order.map((r) => `${r.tablet}=${s1(r.totalMs)}s${r.ok ? "" : `(${r.code})`}`).join("  "));
  }
  const wallS = (Date.now() - started) / 1000;

  // Isolation: every event a tablet received must carry its own session and tablet ID.
  const leaks = tablets.flatMap((t) =>
    t.events.filter((e) => e.data && (e.data.sessionId !== t.sessionId || e.data.tabletId !== t.label)).map((e) => `${t.label} got ${e.name} for ${String(e.data.tabletId)}`),
  );
  // Cross-tablet status reads must be refused.
  const foreign = results.find((r) => r.tablet !== tablets[0]!.label && r.requestId);
  const cross = foreign ? (await fetch(`${BASE}/api/voice/status/${foreign.requestId}`, { headers: { Authorization: `Bearer ${tablets[0]!.token}` } })).status : 0;

  const ok = results.filter((r) => r.ok);
  console.log(`\n${results.length} questions, ${ok.length} answered, ${results.length - ok.length} failed, wall time ${wallS.toFixed(0)} s`);
  console.log(`audio playable: ${ok.filter((r) => r.audioOk).length}/${ok.length}`);
  console.log(`isolation: ${leaks.length === 0 ? "no foreign events received" : `${leaks.length} LEAKS: ${leaks.slice(0, 3).join("; ")}`}; other tablet's status → HTTP ${cross}`);
  console.log("\n                     mean     p50     p95     max   (seconds)");
  for (const [name, key] of [["queue wait", "waitMs"], ["speech-to-text", "sttMs"], ["answer (Claude)", "llmMs"], ["voice (Piper)", "ttsMs"], ["TOTAL", "totalMs"]] as const) {
    const xs = ok.map((r) => r[key]);
    console.log(`${name.padEnd(18)} ${s1(mean(xs)).padStart(6)}  ${s1(pct(xs, 50)).padStart(6)}  ${s1(pct(xs, 95)).padStart(6)}  ${s1(Math.max(...xs)).padStart(6)}`);
  }
  console.log("\nTotal wait by arrival order within a burst (1 = served first):");
  for (let k = 0; k < TABLETS; k++) {
    const byRound = new Map<number, Result[]>();
    for (const r of ok) byRound.set(r.round, [...(byRound.get(r.round) ?? []), r]);
    const kth = [...byRound.values()].map((rs) => [...rs].sort((a, b) => a.waitMs - b.waitMs)[k]?.totalMs ?? NaN);
    console.log(`  ${k + 1}: mean ${s1(mean(kth))} s, max ${s1(Math.max(...kth.filter(Number.isFinite)))} s`);
  }
  const codes = results.filter((r) => !r.ok).map((r) => r.code);
  if (codes.length) console.log(`failures: ${codes.join(", ")}`);
  if (OUT) writeFileSync(OUT, JSON.stringify({ tablets: TABLETS, rounds: ROUNDS, wallS, results, leaks, crossStatus: cross }, null, 2));

  for (const t of tablets) t.socket.close();
}

void main();
