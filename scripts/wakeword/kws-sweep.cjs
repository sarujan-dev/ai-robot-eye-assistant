// Wake-word evaluation on the dataset made by make_kws_data.py, with one (threshold, boost) setting.
// Usage: node kws-sweep.cjs <modelDir> <dataDir> <threshold> <boost> [tokens="▁HE Y ▁RO B O T"]
const fs = require("fs"), path = require("path");
const sherpa = require(process.env.SHERPA_NPM_DIR ?? path.join(__dirname, "npm-sherpa/package/index.js"));
const [modelDir, dataDir, threshold, boost, tokens = "▁HE Y ▁RO B O T"] = process.argv.slice(2);
const kw = tokens.split("|").map((t) => `${t.trim()} @HEY_ROBOT`).join("\n");
const kws = sherpa.createKws({
  modelConfig: { transducer: {
      encoder: `${modelDir}/encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx`,
      decoder: `${modelDir}/decoder-epoch-12-avg-2-chunk-16-left-64.onnx`,
      joiner: `${modelDir}/joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx` },
    tokens: `${modelDir}/tokens.txt`, numThreads: 1 },
  maxActivePaths: 4, numTrailingBlanks: 1,
  keywordsScore: Number(boost), keywordsThreshold: Number(threshold),
  keywordsBuf: kw, keywordsBufSize: Buffer.byteLength(kw),
});
const m = JSON.parse(fs.readFileSync(path.join(dataDir, "manifest.json"), "utf8"));
function run(file) {
  const w = sherpa.readWaveFromBinaryData(fs.readFileSync(path.join(dataDir, file)));
  const all = new Float32Array(w.samples.length + 8000); all.set(w.samples);
  const st = kws.createStream(); const hits = []; const chunk = 1600;
  for (let i = 0; i < all.length; i += chunk) {
    st.acceptWaveform(16000, all.subarray(i, i + chunk));
    while (kws.isReady(st)) { kws.decode(st); if (kws.getResult(st).keyword) { hits.push((i + chunk) / 16000); kws.reset(st); } }
  }
  st.free(); return { hits, durS: w.samples.length / 16000 };
}
const t0 = process.cpuUsage(); let audioS = 0;
const pos = m.pos.map((p) => { const r = run(p.file); audioS += r.durS;
  const good = r.hits.filter((t) => t >= p.endS - 0.3 && t <= p.endS + 2.0);
  return { ...p, detected: good.length > 0, latency: good.length ? good[0] - p.endS : null, extra: r.hits.length - Math.min(1, good.length) }; });
const neg = m.neg.map((n) => { const r = run(n.file); audioS += r.durS; return { ...n, fa: r.hits.length }; });
const cpu = process.cpuUsage(t0); const cpuS = (cpu.user + cpu.system) / 1e6;
const rate = (xs) => xs.length ? +(100 * xs.filter((x) => x.detected).length / xs.length).toFixed(1) : null;
const lat = pos.filter((p) => p.latency !== null).map((p) => p.latency).sort((a, b) => a - b);
const negMin = neg.reduce((s, n) => s + n.durationS, 0) / 60;
const out = {
  threshold: +threshold, boost: +boost, tokens,
  detection: { all: rate(pos), en: rate(pos.filter((p) => p.lang === "en")), ta: rate(pos.filter((p) => p.lang === "ta")), si: rate(pos.filter((p) => p.lang === "si")),
    clean: rate(pos.filter((p) => p.cond === "clean")), white15: rate(pos.filter((p) => p.cond === "white15")), babble10: rate(pos.filter((p) => p.cond === "babble10")) },
  latencyS: lat.length ? { mean: +(lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(2), p50: +lat[Math.floor(lat.length * 0.5)].toFixed(2), p95: +lat[Math.floor(lat.length * 0.95)].toFixed(2) } : null,
  extraTriggersInPositives: pos.reduce((s, p) => s + p.extra, 0),
  falseActivations: { total: neg.reduce((s, n) => s + n.fa, 0), negativeMinutes: +negMin.toFixed(1),
    soundAlike: neg.filter((n) => n.kind === "sound-alike" && n.fa).map((n) => `${n.text}(x${n.fa})`),
    speech: neg.filter((n) => n.kind !== "sound-alike").reduce((s, n) => s + n.fa, 0) },
  cpu: { realTimeFactor: +(cpuS / audioS).toFixed(3), audioMinutes: +(audioS / 60).toFixed(1) },
};
console.log(JSON.stringify(out));
kws.free();
