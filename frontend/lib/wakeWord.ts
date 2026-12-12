import { clientConfig } from "./config";

export interface WakeStats {
  /** Worker time spent detecting, and audio processed (ms), since the engine loaded. */
  busyMs: number;
  audioMs: number;
}

export class WakeWordError extends Error {
  constructor(public readonly code: "kws_unavailable" | "kws_failed") {
    super(code);
  }
}

/**
 * The on-device "Hey Robot" detector: the sherpa-onnx keyword spotter (WebAssembly) in a Web Worker, fed by an
 * AudioWorklet tap on the microphone. Only detection events leave the worker; audio never leaves the tablet.
 */
export class WakeWordEngine {
  private worker: Worker | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private enabled = false;
  stats: WakeStats = { busyMs: 0, audioMs: 0 };
  loadMs = 0;

  constructor(
    private readonly handlers: { onWake: (at: number) => void; onError: (code: WakeWordError["code"]) => void },
  ) {}

  /** Downloads (first time; then cached) and starts the engine. Resolves when it is ready to listen. */
  load(timeoutMs = 90_000): Promise<void> {
    if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") {
      return Promise.reject(new WakeWordError("kws_unavailable"));
    }
    const worker = new Worker(`${clientConfig.wakeAssetsBase}wake-worker.js`);
    this.worker = worker;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new WakeWordError("kws_unavailable")), timeoutMs);
      let ready = false;
      worker.onmessage = (e: MessageEvent) => {
        const m = e.data;
        if (m.type === "ready") {
          ready = true;
          this.loadMs = m.loadMs;
          clearTimeout(timer);
          resolve();
        } else if (m.type === "wake") {
          this.enabled = false;
          this.handlers.onWake(m.at);
        } else if (m.type === "stats") {
          this.stats = { busyMs: m.busyMs, audioMs: m.audioMs };
        } else if (m.type === "error") {
          clearTimeout(timer);
          if (!ready) reject(new WakeWordError(m.code));
          else this.handlers.onError(m.code);
        }
      };
      worker.onerror = () => {
        clearTimeout(timer);
        if (!ready) reject(new WakeWordError("kws_unavailable"));
        else this.handlers.onError("kws_failed");
      };
      worker.postMessage({
        type: "init",
        baseUrl: new URL(clientConfig.wakeAssetsBase, window.location.href).href,
        keywords: clientConfig.wakeKeywords,
        threshold: clientConfig.wakeThreshold,
        boost: clientConfig.wakeBoost,
      });
    });
  }

  /** Connects the engine to a microphone source (again after the microphone is reopened). */
  async attach(ctx: AudioContext, source: MediaStreamAudioSourceNode): Promise<void> {
    if (!this.worker) throw new WakeWordError("kws_unavailable");
    this.detach();
    try {
      await ctx.audioWorklet.addModule(`${clientConfig.wakeAssetsBase}pcm-tap.worklet.js`);
    } catch {
      throw new WakeWordError("kws_unavailable");
    }
    const node = new AudioWorkletNode(ctx, "pcm-tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    const sink = ctx.createGain();
    sink.gain.value = 0; // keeps the tap running; outputs silence
    source.connect(node);
    node.connect(sink).connect(ctx.destination);
    const channel = new MessageChannel();
    node.port.postMessage({ type: "port", port: channel.port1 }, [channel.port1]);
    this.worker.postMessage({ type: "audio-port", sampleRate: ctx.sampleRate }, [channel.port2]);
    this.node = node;
    this.sink = sink;
    if (this.enabled) this.setEnabled(true, true);
  }

  /** Listen for the wake word (true) or ignore all audio (false). Re-enabling starts from a clean slate. */
  setEnabled(on: boolean, force = false): void {
    if (this.enabled === on && !force) return;
    this.enabled = on;
    this.node?.port.postMessage({ type: "enable", on });
    this.worker?.postMessage({ type: "enable", on });
  }

  private detach() {
    this.node?.port.postMessage({ type: "enable", on: false });
    this.node?.disconnect();
    this.sink?.disconnect();
    this.node = null;
    this.sink = null;
  }

  dispose(): void {
    this.detach();
    this.worker?.terminate();
    this.worker = null;
  }
}
