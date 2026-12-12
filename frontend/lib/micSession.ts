import { getAudioContext } from "./audioContext";
import { rms } from "./silence";

export class MicError extends Error {
  constructor(public readonly code: "mic_denied" | "mic_unavailable" | "insecure_context") {
    super(code);
  }
}

/**
 * The microphone stream kept open while the assistant is enabled. Audio from it goes to the on-device wake-word
 * detector and, after "Hey Robot", to the question recorder: nothing is uploaded while waiting for the wake word.
 */
export class MicSession {
  readonly ctx: AudioContext;
  readonly source: MediaStreamAudioSourceNode;
  private readonly analyser: AnalyserNode;
  private readonly buf: Float32Array<ArrayBuffer>;
  private closed = false;
  private lostListeners = new Set<(reason: "mic_lost") => void>();

  private constructor(readonly stream: MediaStream) {
    this.ctx = getAudioContext();
    this.source = this.ctx.createMediaStreamSource(stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.source.connect(this.analyser); // analysis only: never routed to the speakers
    this.buf = new Float32Array(this.analyser.fftSize);
    for (const track of stream.getAudioTracks()) {
      // Permission revoked, device unplugged, or the browser stopped capture.
      track.addEventListener("ended", () => this.emitLost());
    }
  }

  static async open(): Promise<MicSession> {
    if (!window.isSecureContext) throw new MicError("insecure_context");
    if (!navigator.mediaDevices?.getUserMedia) throw new MicError("mic_unavailable");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      return new MicSession(stream);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      throw new MicError(name === "NotAllowedError" || name === "SecurityError" ? "mic_denied" : "mic_unavailable");
    }
  }

  /** Current input level, RMS 0–1. */
  level(): number {
    this.analyser.getFloatTimeDomainData(this.buf);
    return rms(this.buf);
  }

  /** True only if the microphone is really delivering audio and the audio engine is running. */
  get live(): boolean {
    return !this.closed && this.ctx.state === "running" && this.stream.getAudioTracks().some((t) => t.readyState === "live" && t.enabled);
  }

  onLost(listener: (reason: "mic_lost") => void): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }

  private emitLost() {
    if (this.closed) return;
    this.lostListeners.forEach((l) => l("mic_lost"));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.source.disconnect();
    this.stream.getTracks().forEach((t) => t.stop());
    this.lostListeners.clear();
  }
}
