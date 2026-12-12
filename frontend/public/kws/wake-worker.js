/**
 * Wake-word worker: runs the sherpa-onnx keyword spotter (WebAssembly) on microphone audio, entirely on the tablet.
 * Messages in:  {type:"init", baseUrl, keywords, threshold, boost}  {type:"audio-port"} (+port)  {type:"enable", on}
 * Messages out: {type:"ready", loadMs}  {type:"wake", keyword, at}  {type:"stats", busyMs, audioMs}  {type:"error", code}
 * `at` is an absolute time (performance.timeOrigin + now) comparable with the page's clock.
 */
"use strict";
let kws = null;
let stream = null;
let enabled = false;
let busyMs = 0;
let audioMs = 0;
let audioPort = null;
let rate = 0;
const now = () => performance.timeOrigin + performance.now();
const fail = (code) => {
  enabled = false;
  self.postMessage({ type: "error", code });
};

function freshStream() {
  try {
    if (stream) stream.free();
  } catch {}
  stream = kws.createStream();
}

function feed(samples) {
  if (!enabled || !kws || !stream) return;
  const t0 = performance.now();
  try {
    stream.acceptWaveform(rate, samples);
    while (kws.isReady(stream)) {
      kws.decode(stream);
      const r = kws.getResult(stream);
      if (r.keyword) {
        enabled = false; // one detection per activation; the page re-enables after the conversation
        kws.reset(stream);
        self.postMessage({ type: "wake", keyword: r.keyword, at: now() });
        break;
      }
    }
  } catch {
    fail("kws_failed");
  }
  busyMs += performance.now() - t0;
  audioMs += (samples.length / rate) * 1000;
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "init") {
    const t0 = performance.now();
    self.Module = {
      locateFile: (path) => m.baseUrl + path,
      print: () => {},
      printErr: () => {},
      onAbort: () => fail("kws_failed"),
      onRuntimeInitialized: () => {
        try {
          kws = createKws(self.Module, {
            featConfig: { samplingRate: 16000, featureDim: 80 },
            modelConfig: {
              transducer: {
                encoder: "./encoder-epoch-12-avg-2-chunk-16-left-64.onnx",
                decoder: "./decoder-epoch-12-avg-2-chunk-16-left-64.onnx",
                joiner: "./joiner-epoch-12-avg-2-chunk-16-left-64.onnx",
              },
              tokens: "./tokens.txt",
              provider: "cpu",
              modelType: "",
              numThreads: 1,
              debug: 0,
              modelingUnit: "cjkchar",
              bpeVocab: "",
            },
            maxActivePaths: 4,
            numTrailingBlanks: 1,
            keywordsScore: m.boost,
            keywordsThreshold: m.threshold,
            keywords: m.keywords, // this build reads the keyword list itself from this field
          });
          freshStream();
          self.postMessage({ type: "ready", loadMs: Math.round(performance.now() - t0) });
        } catch {
          fail("kws_failed");
        }
      },
    };
    try {
      importScripts(m.baseUrl + "sherpa-onnx-kws.js", m.baseUrl + "sherpa-onnx-wasm-kws-main.js");
    } catch {
      fail("kws_unavailable");
    }
    setInterval(() => self.postMessage({ type: "stats", busyMs, audioMs }), 5000);
  } else if (m.type === "audio-port") {
    if (audioPort) audioPort.close();
    audioPort = e.ports[0];
    rate = m.sampleRate;
    audioPort.onmessage = (ev) => feed(ev.data);
  } else if (m.type === "enable") {
    if (m.on && kws) freshStream(); // start clean: nothing heard before this moment can trigger
    enabled = Boolean(m.on && kws);
  }
};
