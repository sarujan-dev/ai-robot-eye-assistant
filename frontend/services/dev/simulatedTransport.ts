/**
 * DEVELOPMENT ONLY. UI-testing simulator for Phase 2.
 *
 * - Loaded only when NODE_ENV=development and the URL has ?sim (see services/transport.ts).
 * - Emits the same event sequence the real backend will emit, with fixed delays.
 * - Texts are explicitly marked [SIMULATED]. No AI is involved.
 * - "Response audio" is a loopback of the user's own recording, so SPEAKING is driven by real audio levels.
 */
import type { Language, ServerEvent, TransportStatus } from "@/types/assistant";
import { TransportError, type AssistantTransport, type SubmitInput } from "../transport";

export type SimScenario = "success" | "queued" | "error";

let scenario: SimScenario = "success";
export function setSimScenario(s: SimScenario): void {
  scenario = s;
}
export function getSimScenario(): SimScenario {
  return scenario;
}

const SAMPLE: Record<Language, { transcript: string; answer: string }> = {
  en: { transcript: "[SIMULATED] What is the weather today?", answer: "[SIMULATED] This is a test response. No AI was used." },
  ta: { transcript: "[சோதனை] இன்றைய வானிலை என்ன?", answer: "[சோதனை] இது ஒரு சோதனைப் பதில். AI பயன்படுத்தப்படவில்லை." },
  si: { transcript: "[පරීක්ෂණ] අද කාලගුණය කෙසේද?", answer: "[පරීක්ෂණ] මෙය පරීක්ෂණ පිළිතුරකි. AI භාවිතා කර නැත." },
};

export function createSimulatedTransport(): AssistantTransport {
  const listeners = new Set<(e: ServerEvent) => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let lastUrl: string | null = null;
  let counter = 0;

  const emit = (e: ServerEvent) => listeners.forEach((l) => l(e));
  const later = (ms: number, fn: () => void) => {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
  };

  return {
    kind: "simulation",
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onStatus(listener: (s: TransportStatus) => void) {
      listener("simulation");
      return () => {};
    },
    async submit({ audio, clientKey, language }: SubmitInput) {
      if (audio.size === 0) throw new TransportError("upload_failed");
      const requestId = `sim-${++counter}`;
      const ids = { requestId, clientKey, tabletId: "sim-tablet", sessionId: "sim-session" };
      const lang: Language = language === "auto" ? "en" : language;
      if (lastUrl) URL.revokeObjectURL(lastUrl);
      lastUrl = URL.createObjectURL(audio);
      const url = lastUrl;
      const s = scenario;

      let t = 150;
      later(t, () => emit({ ...ids, type: "voice:accepted" }));
      if (s === "queued") {
        later((t += 400), () => emit({ ...ids, type: "voice:queued", position: 2 }));
        later((t += 1500), () => emit({ ...ids, type: "voice:queued", position: 1 }));
        t += 1500;
      }
      later((t += 500), () => emit({ ...ids, type: "voice:transcribing" }));
      later((t += 1500), () => emit({ ...ids, type: "voice:thinking", transcript: SAMPLE[lang].transcript, language: lang }));
      if (s === "error") {
        later((t += 1800), () =>
          emit({ ...ids, type: "voice:error", code: "simulated_failure", message: "[SIMULATED] failure for UI testing", retryable: true }),
        );
        return { requestId };
      }
      later((t += 2000), () => emit({ ...ids, type: "voice:generating-audio" }));
      later((t += 1500), () =>
        emit({ ...ids, type: "voice:completed", audioUrl: url, answerText: SAMPLE[lang].answer, language: lang }),
      );
      return { requestId };
    },
    dispose() {
      timers.forEach(clearTimeout);
      timers.clear();
      listeners.clear();
      if (lastUrl) URL.revokeObjectURL(lastUrl);
    },
  };
}
