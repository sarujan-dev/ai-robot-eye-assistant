"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { assistantReducer, canStartRecording, initialModel, isBusy, type AssistantAction } from "@/lib/assistantMachine";
import { getAudioContext, unlockAudio } from "@/lib/audioContext";
import { clientConfig } from "@/lib/config";
import { MicError, MicSession } from "@/lib/micSession";
import { allowScreenOff, keepScreenOn } from "@/lib/wakeLock";
import { WakeWordEngine, WakeWordError } from "@/lib/wakeWord";
import { createTransport, TransportError, type AssistantTransport } from "@/services/transport";
import type { RobotVoice } from "@/lib/robot";
import type { Language, TransportStatus } from "@/types/assistant";
import { PlaybackError, useAudioPlayer } from "./useAudioPlayer";
import { RecorderError, useRecorder, type AutoStopReason, type Recording } from "./useRecorder";

const MIN_RECORDING_MS = 400;

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Timings of what happened on this tablet (state names and times only: no audio, no text), read by the
 * automated tests to measure wake-word and speech-end latency. Kept small and in memory.
 */
interface DiagEvent {
  name: string;
  t: number;
  [k: string]: unknown;
}
const diagStore: { events: DiagEvent[]; wake: { loadMs: number; busyMs: number; audioMs: number } | null } = { events: [], wake: null };
export function diag(name: string, data: Record<string, unknown> = {}) {
  diagStore.events.push({ name, t: performance.timeOrigin + performance.now(), ...data });
  if (diagStore.events.length > 1000) diagStore.events.splice(0, 200);
}
if (typeof window !== "undefined") (window as unknown as { __robotDiag: typeof diagStore }).__robotDiag = diagStore;

/** A short two-tone acknowledgement when the wake word is heard. */
function chime() {
  try {
    const ctx = getAudioContext();
    const t = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    gain.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.setValueAtTime(1320, t + 0.12);
    osc.connect(gain);
    osc.start(t);
    osc.stop(t + 0.3);
  } catch {
    // purely cosmetic
  }
}

/**
 * The assistant controller: one reducer, driven only by real microphone, wake-word, player and server events.
 *
 * Hands-free loop: Enable (one tap) → waiting_wake (on-device detector only) → "Hey Robot" → greeting →
 * listening (question recorded, silence ends it) → upload → transcribing → thinking → generating_audio →
 * speaking → waiting_wake again. If the wake word cannot run on this device, it falls back to tap-to-ask.
 */
export function useAssistant(options: { voice?: RobotVoice } = {}) {
  // Wake word off: start in the speak-button mode, exactly as before hands-free.
  const [model, dispatch] = useReducer(assistantReducer, clientConfig.wakeWordEnabled ? initialModel : { ...initialModel, eye: "idle" as const });
  const [status, setStatus] = useState<TransportStatus>("connecting");
  const [transportKind, setTransportKind] = useState<AssistantTransport["kind"] | null>(null);
  // English only: the server detects the spoken language ("auto") and answers only English questions; a
  // Tamil or Sinhala question gets one short English sentence. No language choice on the tablet (an older saved
  // choice is ignored).
  const language = "auto" as const;
  const setLanguage = useCallback((_: unknown) => {}, []);

  /** Shared 0–1 audio level: written by the recorder while listening and by the player while speaking. */
  const levelRef = useRef(0);
  const transportRef = useRef<AssistantTransport | null>(null);
  const modelRef = useRef(model);
  const statusRef = useRef(status);
  const languageRef = useRef(language);
  /** The selected robot's voice, sent with each question so the answer is spoken in that voice. */
  const voiceRef = useRef(options.voice);
  const lastRecording = useRef<Recording | null>(null);
  const stopping = useRef(false);
  const mic = useRef<MicSession | null>(null);
  const engine = useRef<WakeWordEngine | null>(null);
  /** Set synchronously when pausing, so callbacks already queued (e.g. greeting end) do nothing. */
  const suspended = useRef(false);
  /** A pause that must wait until the current answer has finished. */
  const pendingPause = useRef<string | null>(null);
  const bargeRaf = useRef(0);
  /**
   * Increases with every wake word (and every pause). Async steps of a wake check it instead of the rendered
   * state, which may not have caught up yet (e.g. when the greeting is already cached and returns at once).
   */
  const wakeTurn = useRef(0);
  /** Current values, read through functions so TypeScript does not narrow them across awaits. */
  const eyeNow = () => modelRef.current.eye;
  const engineNow = () => engine.current;

  useEffect(() => {
    modelRef.current = model;
  }, [model]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  useEffect(() => {
    voiceRef.current = options.voice;
  }, [options.voice]);

  const player = useAudioPlayer({ levelRef });
  /**
   * Set by the lesson screen while a lesson video is still finishing its last step: when the narration ends
   * first, the robot waits for it (at most 15 s) before the eyes come back. Interruptions never wait.
   */
  const lessonFinish = useRef<(() => Promise<void>) | null>(null);

  const playResponse = useCallback(
    async (url: string) => {
      try {
        await player.play(url, {
          onStart: () => dispatch({ type: "playback_started" }),
          onEnd: (interrupted) => {
            const wait = !interrupted && modelRef.current.lesson ? lessonFinish.current : null;
            if (!wait) return dispatch({ type: "playback_ended" });
            void Promise.race([wait(), new Promise((r) => setTimeout(r, 15_000))]).then(() => dispatch({ type: "playback_ended" }));
          },
        });
      } catch (err) {
        const code = err instanceof PlaybackError ? err.code : "playback_failed";
        dispatch({ type: "failed", error: { code, message: code, retryable: true } });
      }
    },
    [player],
  );

  // Transport lifecycle
  useEffect(() => {
    let disposed = false;
    const cleanups: Array<() => void> = [];
    void createTransport().then((t) => {
      if (disposed) return t.dispose();
      transportRef.current = t;
      setTransportKind(t.kind);
      cleanups.push(t.onStatus(setStatus));
      cleanups.push(
        t.subscribe((event) => {
          const m = modelRef.current;
          const mine = m.requestId ? event.requestId === m.requestId : event.clientKey === m.clientKey;
          if (mine) diag(`event:${event.type}`);
          dispatch({ type: "server_event", event });
          if (mine && event.type === "voice:completed" && event.audioUrl && !suspended.current) void playResponse(event.audioUrl);
        }),
      );
    });
    return () => {
      disposed = true;
      cleanups.forEach((c) => c());
      transportRef.current?.dispose();
      transportRef.current = null;
    };
  }, [playResponse]);

  const submit = useCallback(async (rec: Recording) => {
    const t = transportRef.current;
    const clientKey = newKey();
    dispatch({ type: "upload_started", clientKey });
    try {
      if (!t) throw new TransportError("server_unavailable");
      const { requestId } = await t.submit({ audio: rec.blob, mimeType: rec.mimeType, clientKey, language: languageRef.current, voice: voiceRef.current, stopReason: rec.stopReason, recordedMs: Math.round(rec.durationMs) });
      dispatch({ type: "upload_succeeded", clientKey, requestId });
    } catch (err) {
      const code = err instanceof TransportError ? err.code : "upload_failed";
      const retryable = err instanceof TransportError ? err.retryable : true;
      dispatch({ type: "failed", error: { code, message: code, retryable } });
    }
  }, []);

  // Silence detection calls back through a ref, which breaks the recorder <-> finishRecording cycle.
  const autoStopRef = useRef<(reason: AutoStopReason) => void>(() => {});
  const recorder = useRecorder({ levelRef, onAutoStop: useCallback((r: AutoStopReason) => autoStopRef.current(r), []) });

  const finishRecording = useCallback(
    async (reason: AutoStopReason | "manual") => {
      if (stopping.current) return;
      stopping.current = true;
      try {
        const rec = await recorder.stop();
        if (!rec) return;
        rec.stopReason = reason;
        diag("recording_stop", { reason, durationMs: Math.round(rec.durationMs), heardSpeech: rec.heardSpeech });
        const quiet = modelRef.current.handsFree ? "no_question" : "no_speech";
        if (reason === "no_speech" || !rec.heardSpeech) {
          dispatch({ type: "recording_cancelled", notice: quiet });
          return;
        }
        if (rec.durationMs < MIN_RECORDING_MS) {
          dispatch({ type: "recording_cancelled", notice: "too_short" });
          return;
        }
        lastRecording.current = rec;
        await submit(rec);
      } finally {
        stopping.current = false;
      }
    },
    [recorder, submit],
  );

  useEffect(() => {
    autoStopRef.current = (reason) => void finishRecording(reason);
  }, [finishRecording]);

  // ── Hands-free ────────────────────────────────────────────────────────────

  const stopBargeIn = useCallback(() => cancelAnimationFrame(bargeRaf.current), []);

  /** Records the question from the open microphone, right after the greeting (or when the user talks over it). */
  const startQuestion = useCallback(async (turn: number) => {
    stopBargeIn();
    if (suspended.current || turn !== wakeTurn.current || !mic.current) return;
    try {
      await recorder.start(mic.current.stream);
      dispatch({ type: "recording_started" });
      diag("recording_start");
    } catch (err) {
      const code = err instanceof RecorderError ? err.code : "mic_unavailable";
      dispatch({ type: "failed", error: { code, message: code, retryable: true } });
    }
  }, [recorder, stopBargeIn]);

  /** While the greeting plays: if the user is clearly already speaking, stop the greeting and start recording. */
  const watchBargeIn = useCallback((onSpeech: () => void) => {
    const startedAt = performance.now();
    let loudSince = 0;
    const tick = () => {
      const m = mic.current;
      if (!m) return;
      const now = performance.now();
      if (now - startedAt > 200 && m.level() > clientConfig.bargeInLevel) {
        loudSince ||= now;
        if (now - loudSince >= clientConfig.bargeInMs) {
          diag("greeting_barge_in");
          return onSpeech();
        }
      } else {
        loudSince = 0;
      }
      bargeRaf.current = requestAnimationFrame(tick);
    };
    bargeRaf.current = requestAnimationFrame(tick);
  }, []);

  const handleWake = useCallback(
    async (at: number) => {
      if (suspended.current || modelRef.current.eye !== "waiting_wake") return;
      diag("wake", { at });
      dispatch({ type: "wake_detected" });
      const turn = ++wakeTurn.current;
      if (statusRef.current !== "online" && transportRef.current?.kind === "backend") {
        dispatch({ type: "failed", error: { code: "server_unavailable", message: "server_unavailable", retryable: false } });
        return;
      }
      chime();
      const lang: Language = "en"; // English only
      const url = (await transportRef.current?.greeting?.(lang, voiceRef.current)) ?? null;
      if (suspended.current || turn !== wakeTurn.current) return;
      if (!url) {
        diag("greeting_unavailable");
        return void startQuestion(turn);
      }
      try {
        await player.play(url, {
          onStart: () => {
            diag("greeting_start");
            watchBargeIn(() => player.stop());
          },
          onEnd: () => {
            diag("greeting_end");
            void startQuestion(turn);
          },
        });
      } catch {
        void startQuestion(turn); // greeting could not play: still listen for the question
      }
    },
    [player, startQuestion, watchBargeIn],
  );
  const handleWakeRef = useRef(handleWake);
  useEffect(() => {
    handleWakeRef.current = handleWake;
  }, [handleWake]);

  /** Stops listening and greeting, and shows the recovery state. */
  const pause = useCallback(
    (reason: string) => {
      suspended.current = true;
      wakeTurn.current++; // cancels a greeting or question start that is still on its way
      stopBargeIn();
      recorder.cancel();
      engine.current?.setEnabled(false);
      if (modelRef.current.eye === "wake_detected") player.stop();
      diag("paused", { reason });
      dispatch({ type: "paused", reason });
    },
    [player, recorder, stopBargeIn],
  );

  const engineCrashedRef = useRef<(code: string) => Promise<void>>(async () => {});

  const loadEngine = useCallback(async (session: MicSession) => {
    if (!engine.current) {
      const e = new WakeWordEngine({
        onWake: (at) => void handleWakeRef.current(at),
        onError: (code) => void engineCrashedRef.current(code),
      });
      try {
        await e.load();
      } catch (err) {
        e.dispose();
        throw err;
      }
      engine.current = e;
      diagStore.wake = { loadMs: e.loadMs, busyMs: 0, audioMs: 0 };
      diag("wake_engine_ready", { loadMs: e.loadMs });
    }
    await engine.current.attach(session.ctx, session.source);
  }, []);

  /** The detector crashed while running: restart it once; if that fails, fall back to tap-to-ask. */
  const engineCrashed = useCallback(
    async (code: string) => {
      diag("wake_engine_error", { code });
      engine.current?.dispose();
      engine.current = null;
      if (!mic.current) return;
      try {
        await loadEngine(mic.current);
        if (eyeNow() === "waiting_wake") engineNow()?.setEnabled(true, true);
      } catch {
        dispatch({ type: "manual_mode", notice: "kws_failed" });
      }
    },
    [loadEngine],
  );
  useEffect(() => {
    engineCrashedRef.current = engineCrashed;
  }, [engineCrashed]);

  /** The one tap browsers require: opens the microphone, unlocks sound, and starts the wake-word engine. */
  const enable = useCallback(async () => {
    const m = modelRef.current;
    if (!["inactive", "paused", "error", "idle"].includes(m.eye)) return;
    dispatch({ type: "enable_started" });
    diag("enable");
    pendingPause.current = null;
    await unlockAudio().catch(() => {});
    player.prime();
    try {
      if (!mic.current?.live) {
        mic.current?.close();
        const session = await MicSession.open();
        session.onLost(() => {
          const eye = modelRef.current.eye;
          if (isBusy(eye) || eye === "speaking") pendingPause.current = "mic_lost";
          else pause("mic_lost");
        });
        mic.current = session;
      }
    } catch (err) {
      const code = err instanceof MicError ? err.code : "mic_unavailable";
      diag("mic_error", { code });
      dispatch({ type: "paused", reason: code });
      return;
    }
    void keepScreenOn();
    try {
      await loadEngine(mic.current);
      suspended.current = false;
      dispatch({ type: "wake_ready" });
    } catch (err) {
      const code = err instanceof WakeWordError ? err.code : "kws_unavailable";
      diag("wake_engine_error", { code });
      suspended.current = false;
      dispatch({ type: "manual_mode", notice: code });
    }
  }, [loadEngine, pause, player]);

  // The detector listens only while waiting for the wake word; everything else (greeting, recording, answer)
  // switches it off, so the robot's own voice cannot wake it.
  useEffect(() => {
    engine.current?.setEnabled(model.eye === "waiting_wake" && !suspended.current);
    if (model.eye === "waiting_wake") {
      const reason = pendingPause.current ?? (document.hidden ? "paused_hidden" : null);
      if (reason) {
        pendingPause.current = null;
        pause(reason);
      }
    }
  }, [model.eye, pause]);

  // Page hidden / screen locked: browsers may stop the microphone, so never pretend to listen.
  useEffect(() => {
    const onVisibility = () => {
      const m = modelRef.current;
      if (document.hidden) {
        if (!m.handsFree) return;
        if (m.eye === "waiting_wake" || m.eye === "wake_detected" || m.eye === "listening") pause("paused_hidden");
        else if (isBusy(m.eye) || m.eye === "speaking") pendingPause.current = "paused_hidden";
        return;
      }
      void keepScreenOn();
      if (m.eye === "paused" && m.notice === "paused_hidden") {
        // Resume by itself if the microphone survived; otherwise the Resume button is shown.
        void unlockAudio()
          .catch(() => {})
          .then(() => {
            if (mic.current?.live && engine.current) {
              suspended.current = false;
              diag("resumed");
              dispatch({ type: "wake_ready" });
            }
          });
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [pause]);

  // Release the microphone, the detector and the screen lock when the page goes away.
  useEffect(() => {
    const release = () => {
      stopBargeIn();
      engine.current?.dispose();
      engine.current = null;
      mic.current?.close();
      mic.current = null;
      allowScreenOff();
    };
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [stopBargeIn]);

  // Wake-word CPU use, for diagnostics.
  useEffect(() => {
    const t = setInterval(() => {
      const e = engine.current;
      if (e && diagStore.wake) diagStore.wake = { loadMs: e.loadMs, busyMs: e.stats.busyMs, audioMs: e.stats.audioMs };
    }, 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    diag(`state:${model.eye}`);
  }, [model.eye]);

  // ── Manual (tap-to-ask) mode and shared actions ─────────────────────────

  const startListening = useCallback(async () => {
    const m = modelRef.current;
    if (!canStartRecording(m.eye) || stopping.current) return;
    if (m.eye === "speaking") player.stop();
    try {
      await unlockAudio(); // inside the tap gesture: allows later playback on iOS/Android
      await recorder.start(mic.current?.live ? mic.current.stream : undefined);
      dispatch({ type: "recording_started" });
    } catch (err) {
      const code = err instanceof RecorderError ? err.code : "mic_unavailable";
      dispatch({ type: "failed", error: { code, message: code, retryable: code !== "insecure_context" } });
    }
  }, [player, recorder]);

  const stopListening = useCallback(() => void finishRecording("manual"), [finishRecording]);

  const toggleMic = useCallback(() => {
    if (modelRef.current.eye === "listening") stopListening();
    else void startListening();
  }, [startListening, stopListening]);

  const replay = useCallback(() => {
    const url = modelRef.current.audioUrl;
    const eye = modelRef.current.eye;
    if (url && !isBusy(eye) && eye !== "listening" && eye !== "wake_detected") void playResponse(url);
  }, [playResponse]);

  const interrupt = useCallback(() => player.stop(), [player]);

  const retry = useCallback(() => {
    const m = modelRef.current;
    if (m.eye !== "error") return;
    if ((m.error?.code === "playback_blocked" || m.error?.code === "playback_failed") && m.audioUrl) {
      void playResponse(m.audioUrl);
    } else if (lastRecording.current && m.error?.retryable) {
      void submit(lastRecording.current);
    } else {
      dispatch({ type: "dismiss" });
    }
  }, [playResponse, submit]);

  const dismiss = useCallback(() => dispatch({ type: "dismiss" }), []);

  /** "Tap to ask": the backup for when the wake word is not recognised. Runs exactly what the wake word runs. */
  const askNow = useCallback(() => {
    if (modelRef.current.eye !== "waiting_wake") return;
    diag("tap_ask");
    void unlockAudio().catch(() => {});
    void handleWake(performance.timeOrigin + performance.now());
  }, [handleWake]);

  /** Sign Out: stops anything in progress and forgets this device's pairing. */
  const signOut = useCallback(() => {
    player.stop();
    recorder.cancel();
    transportRef.current?.unpair?.();
    dispatch({ type: "dismiss" });
  }, [player, recorder]);

  const pair = useCallback(async (tabletId: string, secret: string) => {
    const t = transportRef.current;
    if (!t?.pair) throw new TransportError("server_unavailable");
    await t.pair(tabletId, secret);
  }, []);

  // COMPLETED -> waiting (or idle) after a short hold
  useEffect(() => {
    if (model.eye !== "completed") return;
    const t = setTimeout(() => dispatch({ type: "settle" }), clientConfig.completedHoldMs);
    return () => clearTimeout(t);
  }, [model.eye]);

  // Hands-free: errors and notices clear themselves and the robot goes back to waiting for the wake word.
  useEffect(() => {
    if (!model.handsFree) return;
    if (model.eye !== "error" && !(model.eye === "waiting_wake" && model.notice)) return;
    const t = setTimeout(() => dispatch({ type: "dismiss" }), clientConfig.errorHoldMs);
    return () => clearTimeout(t);
  }, [model.eye, model.handsFree, model.notice]);

  // Client-side guard against a request that never finishes
  useEffect(() => {
    if (!model.clientKey || !isBusy(model.eye)) return;
    const key = model.clientKey;
    const t = setTimeout(() => {
      if (modelRef.current.clientKey === key && isBusy(modelRef.current.eye)) {
        dispatch({ type: "failed", error: { code: "timeout", message: "timeout", retryable: true } });
      }
    }, clientConfig.requestTimeoutMs);
    return () => clearTimeout(t);
  }, [model.clientKey, model.eye]);

  /** Development-only hook for the DevPanel. */
  const devDispatch = useCallback((action: AssistantAction) => dispatch(action), []);

  return {
    model,
    status,
    transportKind,
    language,
    setLanguage,
    levelRef,
    /** Lesson screen: narration position, and the hook through which it delays the end for a finishing video. */
    lessonPlayback: { position: player.position, finishRef: lessonFinish },
    actions: { enable, askNow, signOut, toggleMic, startListening, stopListening, replay, interrupt, retry, dismiss, pair },
    devDispatch,
  };
}
