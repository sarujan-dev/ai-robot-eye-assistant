"use client";

import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import { getAudioContext } from "@/lib/audioContext";
import { clientConfig } from "@/lib/config";
import { SilenceDetector, rms } from "@/lib/silence";

export class RecorderError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

export interface Recording {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  heardSpeech: boolean;
  /** Why recording ended (set when it stops); sent with the question for diagnostics only. */
  stopReason?: AutoStopReason | "manual";
}

export type AutoStopReason = "silence" | "no_speech" | "max_duration";

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t));
}

interface Active {
  stream: MediaStream;
  /** False when recording from the hands-free session's stream, which must stay open afterwards. */
  ownsStream: boolean;
  recorder: MediaRecorder;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  chunks: Blob[];
  startedAt: number;
  detector: SilenceDetector;
  raf: number;
  maxTimer: ReturnType<typeof setTimeout>;
}

/**
 * Microphone capture with live level metering and silence-based auto-stop.
 * The mic is only open between start() and stop()/cancel(): there is no always-on recording.
 */
export function useRecorder(opts: { levelRef: RefObject<number>; onAutoStop: (reason: AutoStopReason) => void }) {
  const active = useRef<Active | null>(null);
  const onAutoStopRef = useRef(opts.onAutoStop);
  const { levelRef } = opts;

  useEffect(() => {
    onAutoStopRef.current = opts.onAutoStop;
  }, [opts.onAutoStop]);

  const teardown = useCallback(() => {
    const a = active.current;
    if (!a) return;
    active.current = null;
    cancelAnimationFrame(a.raf);
    clearTimeout(a.maxTimer);
    a.source.disconnect();
    if (a.ownsStream) a.stream.getTracks().forEach((t) => t.stop());
    levelRef.current = 0;
  }, [levelRef]);

  /** Starts recording: from `existing` (the open hands-free microphone) or from a newly opened microphone. */
  const start = useCallback(async (existing?: MediaStream) => {
    if (active.current) return;
    if (!window.isSecureContext) throw new RecorderError("insecure_context");
    if (!navigator.mediaDevices?.getUserMedia) throw new RecorderError("mic_unavailable");
    const mimeType = pickMimeType();
    if (typeof MediaRecorder === "undefined") throw new RecorderError("recorder_unsupported");

    let stream: MediaStream;
    if (existing) {
      stream = existing;
    } else {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "SecurityError") throw new RecorderError("mic_denied");
        if (name === "NotFoundError" || name === "OverconstrainedError") throw new RecorderError("mic_unavailable");
        throw new RecorderError("mic_unavailable");
      }
    }

    const ctx = getAudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser); // analysis only: never routed to the speakers

    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.start(250);

    const detector = new SilenceDetector({
      noiseRatio: clientConfig.silenceNoiseRatio,
      minThreshold: clientConfig.silenceMinThreshold,
      maxThreshold: clientConfig.silenceMaxThreshold,
      holdRatio: 0.6,
      silenceMs: clientConfig.silenceMs,
      resumeSpeechMs: clientConfig.resumeSpeechMs,
      minSpeechMs: clientConfig.minSpeechMs,
      noSpeechTimeoutMs: clientConfig.noSpeechTimeoutMs,
    });

    const buf = new Float32Array(analyser.fftSize);
    const tick = () => {
      const a = active.current;
      if (!a) return;
      a.analyser.getFloatTimeDomainData(buf);
      const level = rms(buf);
      levelRef.current = Math.min(1, level * 8);
      const verdict = a.detector.update(level, performance.now());
      if (verdict === "stop") return onAutoStopRef.current("silence");
      if (verdict === "no_speech") return onAutoStopRef.current("no_speech");
      a.raf = requestAnimationFrame(tick);
    };

    active.current = {
      stream,
      ownsStream: !existing,
      recorder,
      source,
      analyser,
      chunks,
      startedAt: performance.now(),
      detector,
      raf: requestAnimationFrame(tick),
      maxTimer: setTimeout(() => onAutoStopRef.current("max_duration"), clientConfig.maxRecordingMs),
    };
  }, [levelRef]);

  /** Stops recording and returns the audio. */
  const stop = useCallback(async (): Promise<Recording | null> => {
    const a = active.current;
    if (!a) return null;
    const done = new Promise<void>((resolve) => {
      a.recorder.onstop = () => resolve();
    });
    if (a.recorder.state !== "inactive") a.recorder.stop();
    await done;
    const durationMs = performance.now() - a.startedAt;
    const heardSpeech = a.detector.heardSpeech;
    const mimeType = a.recorder.mimeType || "audio/webm";
    teardown();
    return { blob: new Blob(a.chunks, { type: mimeType }), mimeType, durationMs, heardSpeech };
  }, [teardown]);

  /** Discards the recording. */
  const cancel = useCallback(() => {
    const a = active.current;
    if (!a) return;
    a.recorder.ondataavailable = null;
    if (a.recorder.state !== "inactive") a.recorder.stop();
    teardown();
  }, [teardown]);

  useEffect(() => cancel, [cancel]);

  return useMemo(() => ({ start, stop, cancel }), [start, stop, cancel]);
}
