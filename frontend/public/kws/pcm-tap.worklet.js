/**
 * Microphone tap for the wake-word detector. Runs on the browser's audio thread.
 * Collects 100 ms of samples and sends them straight to the wake-word worker (through a MessagePort), only while
 * enabled. Audio never goes anywhere else: no network, no main thread.
 */
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.out = null;
    this.size = Math.round(sampleRate / 10);
    this.buf = new Float32Array(this.size);
    this.fill = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === "port") this.out = m.port;
      if (m.type === "enable") {
        this.enabled = m.on;
        this.fill = 0;
      }
    };
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch || !this.enabled || !this.out) return true;
    let i = 0;
    while (i < ch.length) {
      const n = Math.min(ch.length - i, this.size - this.fill);
      this.buf.set(ch.subarray(i, i + n), this.fill);
      this.fill += n;
      i += n;
      if (this.fill === this.size) {
        const chunk = this.buf;
        this.out.postMessage(chunk, [chunk.buffer]);
        this.buf = new Float32Array(this.size);
        this.fill = 0;
      }
    }
    return true;
  }
}
registerProcessor("pcm-tap", PcmTap);
