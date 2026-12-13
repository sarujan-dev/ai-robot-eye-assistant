"use client";

import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import { getAudioContext } from "@/lib/audioContext";
import { rms } from "@/lib/silence";

export class PlaybackError extends Error {
  constructor(public readonly code: "playback_blocked" | "playback_failed") {
    super(code);
  }
}

interface Graph {
  audio: HTMLAudioElement;
  analyser: AnalyserNode;
}

/**
 * Plays response audio through Web Audio so the eye can follow the real output level.
 * Callbacks fire only on real media events (`playing`, `ended`), never on timers.
 */
export function useAudioPlayer(opts: { levelRef: RefObject<number> }) {
  const graph = useRef<Graph | null>(null);
  const raf = useRef(0);
  const handlers = useRef<{ onStart?: () => void; onEnd?: (interrupted?: boolean) => void }>({});
  const { levelRef } = opts;

  const ensureGraph = useCallback((): Graph => {
    if (graph.current) return graph.current;
    const audio = new Audio();
    audio.crossOrigin = "anonymous"; // backend audio is cross-origin; CORS is required for analysis
    audio.preload = "auto";
    const ctx = getAudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaElementSource(audio).connect(analyser);
    analyser.connect(ctx.destination);
    graph.current = { audio, analyser };
    return graph.current;
  }, []);

  const stopMeter = useCallback(() => {
    cancelAnimationFrame(raf.current);
    levelRef.current = 0;
  }, [levelRef]);

  const startMeter = useCallback(
    (g: Graph) => {
      const buf = new Float32Array(g.analyser.fftSize);
      const tick = () => {
        g.analyser.getFloatTimeDomainData(buf);
        levelRef.current = Math.min(1, rms(buf) * 5);
        raf.current = requestAnimationFrame(tick);
      };
      tick();
    },
    [levelRef],
  );

  const play = useCallback(
    async (url: string, callbacks: { onStart: () => void; onEnd: (interrupted?: boolean) => void }) => {
      const g = ensureGraph();
      handlers.current = callbacks;
      g.audio.onplaying = () => {
        startMeter(g);
        handlers.current.onStart?.();
      };
      g.audio.onended = () => {
        stopMeter();
        handlers.current.onEnd?.();
      };
      g.audio.onerror = () => {
        stopMeter();
      };
      g.audio.src = url;
      try {
        await g.audio.play();
      } catch (err) {
        stopMeter();
        const name = err instanceof DOMException ? err.name : "";
        throw new PlaybackError(name === "NotAllowedError" ? "playback_blocked" : "playback_failed");
      }
    },
    [ensureGraph, startMeter, stopMeter],
  );

  /**
   * Called inside the Enable tap: plays a moment of silence on the same audio element, so browsers that need a
   * gesture per element (iOS Safari) allow the later greeting and answers to play without another tap.
   */
  const prime = useCallback(() => {
    const g = ensureGraph();
    const sampleRate = 8000;
    const n = 800;
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const w = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    const url = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    g.audio.onplaying = null;
    g.audio.onended = () => URL.revokeObjectURL(url);
    g.audio.src = url;
    void g.audio.play().catch(() => URL.revokeObjectURL(url));
  }, [ensureGraph]);

  /** Interrupts playback. Reports the end so the UI leaves SPEAKING. */
  const stop = useCallback(() => {
    const g = graph.current;
    if (!g || g.audio.paused) return;
    g.audio.pause();
    g.audio.currentTime = 0;
    stopMeter();
    handlers.current.onEnd?.(true);
  }, [stopMeter]);

  /** Where playback is now (for lesson steps that follow the narration). */
  const position = useCallback((): { ms: number; durationMs: number | null } | null => {
    const a = graph.current?.audio;
    if (!a) return null;
    return { ms: a.currentTime * 1000, durationMs: Number.isFinite(a.duration) ? a.duration * 1000 : null };
  }, []);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      graph.current?.audio.pause();
    },
    [],
  );

  return useMemo(() => ({ play, stop, prime, position }), [play, stop, prime, position]);
}
