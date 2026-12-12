import { describe, expect, it } from "vitest";
import { assistantReducer, initialModel, type AssistantAction, type AssistantModel } from "@/lib/assistantMachine";
import type { ServerEvent } from "@/types/assistant";

/** Tap-to-ask mode (wake word unavailable): the original flow. */
const manual: AssistantModel = { ...initialModel, eye: "idle" };
const run = (actions: AssistantAction[], from: AssistantModel = manual) => actions.reduce(assistantReducer, from);
const ids = { requestId: "r1", clientKey: "k1", tabletId: "t1", sessionId: "s1" };
type Ids = typeof ids;
/** Distributive Omit, so each event variant keeps its own fields. */
type EventBody = ServerEvent extends infer E ? (E extends unknown ? Omit<E, keyof Ids> & Partial<Ids> : never) : never;
const ev = (e: EventBody): AssistantAction =>
  ({ type: "server_event", event: { ...ids, ...e } as ServerEvent });

describe("assistant state machine", () => {
  it("walks the full happy path, with SPEAKING only after playback starts", () => {
    const steps: AssistantAction[] = [
      { type: "recording_started" },
      { type: "upload_started", clientKey: "k1" },
      { type: "upload_succeeded", clientKey: "k1", requestId: "r1" },
      ev({ type: "voice:accepted" }),
      ev({ type: "voice:transcribing" }),
      ev({ type: "voice:thinking", transcript: "வணக்கம்", language: "ta" }),
      ev({ type: "voice:generating-audio" }),
      ev({ type: "voice:completed", audioUrl: "/a.wav", answerText: "பதில்", language: "ta" }),
    ];
    const expected = ["listening", "uploading", "uploading", "uploading", "transcribing", "thinking", "generating_audio", "generating_audio"];
    let m = manual;
    steps.forEach((s, i) => {
      m = assistantReducer(m, s);
      expect(m.eye, `after step ${i}`).toBe(expected[i]);
    });
    expect(m.detectedLanguage).toBe("ta");
    m = run([{ type: "playback_started" }, { type: "playback_ended" }, { type: "settle" }], m);
    expect(m.eye).toBe("idle");
    expect(m.answer).toBe("பதில்");
  });

  it("a text-only answer completes without ever claiming to speak", () => {
    let m = run([
      { type: "upload_started", clientKey: "k1" },
      { type: "upload_succeeded", clientKey: "k1", requestId: "r1" },
      ev({ type: "voice:thinking", transcript: "Hello", language: "en" }),
      ev({ type: "voice:completed", audioUrl: null, answerText: "Hi there!", language: "en" }),
    ]);
    expect(m.eye).toBe("completed");
    expect(m.answer).toBe("Hi there!");
    expect(m.audioUrl).toBeNull();
    m = run([{ type: "playback_started" }], m);
    expect(m.eye).toBe("completed"); // nothing to play, so never SPEAKING
    m = run([{ type: "settle" }], m);
    expect(m.eye).toBe("idle");
    expect(m.answer).toBe("Hi there!"); // the answer stays on screen
  });

  it("matches events by clientKey before the HTTP response returns the requestId", () => {
    const m = run([{ type: "upload_started", clientKey: "k1" }, ev({ type: "voice:transcribing" })]);
    expect(m.eye).toBe("transcribing");
    expect(m.requestId).toBe("r1");
  });

  it("ignores events for other requests (tablet and request isolation)", () => {
    const m = run([
      { type: "upload_started", clientKey: "k1" },
      { type: "upload_succeeded", clientKey: "k1", requestId: "r1" },
      ev({ type: "voice:thinking", requestId: "r2", clientKey: "k2", transcript: "other tablet", language: "en" }),
    ]);
    expect(m.eye).toBe("uploading");
    expect(m.transcript).toBeNull();
  });

  it("ignores server events when nothing is in flight", () => {
    expect(run([ev({ type: "voice:transcribing" })]).eye).toBe("idle");
  });

  it("shows the queue position, then clears it when processing starts", () => {
    let m = run([{ type: "upload_started", clientKey: "k1" }, ev({ type: "voice:queued", position: 2 })]);
    expect(m.queuePosition).toBe(2);
    m = run([ev({ type: "voice:transcribing" })], m);
    expect(m.queuePosition).toBeNull();
  });

  it("enters ERROR from a server error and leaves it on dismiss", () => {
    let m = run([
      { type: "upload_started", clientKey: "k1" },
      ev({ type: "voice:error", code: "stt_failed", message: "x", retryable: true }),
    ]);
    expect(m.eye).toBe("error");
    expect(m.error?.retryable).toBe(true);
    m = run([{ type: "dismiss" }], m);
    expect(m.eye).toBe("idle");
    expect(m.error).toBeNull();
  });

  it("does not start recording while a request is in flight", () => {
    const m = run([{ type: "upload_started", clientKey: "k1" }, { type: "recording_started" }]);
    expect(m.eye).toBe("uploading");
  });

  it("does not enter SPEAKING without response audio", () => {
    expect(run([{ type: "playback_started" }]).eye).toBe("idle");
  });

  it("a cancelled recording returns to IDLE with a notice", () => {
    const m = run([{ type: "recording_started" }, { type: "recording_cancelled", notice: "no_speech" }]);
    expect(m.eye).toBe("idle");
    expect(m.notice).toBe("no_speech");
  });
});

describe("hands-free (wake word) flow", () => {
  const ready = run([{ type: "enable_started" }, { type: "wake_ready" }], initialModel);
  const conversation: AssistantAction[] = [
    { type: "wake_detected" },
    { type: "recording_started" },
    { type: "upload_started", clientKey: "k1" },
    { type: "upload_succeeded", clientKey: "k1", requestId: "r1" },
    ev({ type: "voice:transcribing" }),
    ev({ type: "voice:thinking", transcript: "What is AI?", language: "en" }),
    ev({ type: "voice:generating-audio" }),
    ev({ type: "voice:completed", audioUrl: "/a.wav", answerText: "AI is…", language: "en" }),
    { type: "playback_started" },
    { type: "playback_ended" },
    { type: "settle" },
  ];

  it("starts inactive and needs the Enable tap", () => {
    expect(initialModel.eye).toBe("inactive");
    expect(run([{ type: "recording_started" }], initialModel).eye).toBe("inactive");
    expect(run([{ type: "wake_detected" }], initialModel).eye).toBe("inactive");
    expect(ready.eye).toBe("waiting_wake");
    expect(ready.handsFree).toBe(true);
  });

  it("goes wake → greeting → listening → … → speaking, then back to waiting for the wake word, repeatedly", () => {
    const expected = ["wake_detected", "listening", "uploading", "uploading", "transcribing", "thinking", "generating_audio", "generating_audio", "speaking", "completed", "waiting_wake"];
    let m = ready;
    for (let round = 0; round < 3; round++) {
      conversation.forEach((a, i) => {
        m = assistantReducer(m, a);
        expect(m.eye, `round ${round}, step ${i}`).toBe(expected[i]);
      });
    }
  });

  it("a new wake clears the previous conversation from the screen but keeps the language", () => {
    const after = run(conversation, ready);
    expect(after.answer).toBe("AI is…");
    const next = assistantReducer(after, { type: "wake_detected" });
    expect(next.answer).toBeNull();
    expect(next.transcript).toBeNull();
    expect(next.detectedLanguage).toBe("en");
  });

  it("only reacts to the wake word while waiting for it", () => {
    for (const eye of ["listening", "thinking", "speaking", "paused", "starting"] as const) {
      expect(assistantReducer({ ...ready, eye }, { type: "wake_detected" }).eye).toBe(eye);
    }
  });

  it("no question after the wake word returns to waiting, with a notice", () => {
    const m = run([{ type: "wake_detected" }, { type: "recording_started" }, { type: "recording_cancelled", notice: "no_question" }], ready);
    expect(m.eye).toBe("waiting_wake");
    expect(m.notice).toBe("no_question");
  });

  it("errors return to waiting for the wake word, never stuck", () => {
    const m = run([{ type: "wake_detected" }, { type: "recording_started" }, { type: "upload_started", clientKey: "k1" }, { type: "failed", error: { code: "server_unavailable", message: "", retryable: true } }], ready);
    expect(m.eye).toBe("error");
    expect(assistantReducer(m, { type: "dismiss" }).eye).toBe("waiting_wake");
    const viaServer = run([{ type: "wake_detected" }, { type: "recording_started" }, { type: "upload_started", clientKey: "k1" }, ev({ type: "voice:error", code: "llm_failed", message: "", retryable: true })], ready);
    expect(viaServer.eye).toBe("error");
    expect(assistantReducer(viaServer, { type: "dismiss" }).eye).toBe("waiting_wake");
  });

  it("a text-only answer completes and returns to waiting", () => {
    const m = run([{ type: "wake_detected" }, { type: "recording_started" }, { type: "upload_started", clientKey: "k1" }, ev({ type: "voice:completed", audioUrl: null, answerText: "x", language: "ta" }), { type: "settle" }], ready);
    expect(m.eye).toBe("waiting_wake");
  });

  it("pausing (hidden tab, lost microphone) needs Resume; resume goes through starting", () => {
    const p = assistantReducer(ready, { type: "paused", reason: "mic_lost" });
    expect(p.eye).toBe("paused");
    expect(p.notice).toBe("mic_lost");
    expect(assistantReducer(p, { type: "wake_detected" }).eye).toBe("paused");
    expect(run([{ type: "enable_started" }, { type: "wake_ready" }], p).eye).toBe("waiting_wake");
    // automatic resume when the page becomes visible again and the microphone still works
    expect(assistantReducer(p, { type: "wake_ready" }).eye).toBe("waiting_wake");
  });

  it("falls back to tap-to-ask when the wake word cannot run on this device", () => {
    const m = run([{ type: "enable_started" }, { type: "manual_mode", notice: "kws_unavailable" }], initialModel);
    expect(m.eye).toBe("idle");
    expect(m.handsFree).toBe(false);
    expect(m.notice).toBe("kws_unavailable");
    expect(run([{ type: "recording_started" }, { type: "recording_cancelled" }], m).eye).toBe("idle");
  });
});
