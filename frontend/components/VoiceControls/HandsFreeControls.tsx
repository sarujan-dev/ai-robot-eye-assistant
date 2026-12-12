"use client";

import { isBusy } from "@/lib/assistantMachine";
import type { EyeState } from "@/types/assistant";

interface Labels {
  enable: string;
  enableNote: string;
  resume: string;
  starting: string;
  micWake: string;
  micRecording: string;
  sayWake: string;
  tapToAsk: string;
  replay: string;
  interrupt: string;
}

interface Props {
  eye: EyeState;
  canReplay: boolean;
  onEnable: () => void;
  /** Backup for when the wake word is not recognised: same flow as saying it. */
  onAskNow: () => void;
  onReplay: () => void;
  onInterrupt: () => void;
  labels: Labels;
}

const ring = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300";

/**
 * Controls in hands-free mode. There is no button per question: one Enable tap (browsers require it), Resume
 * when the browser stopped the microphone, and optional Stop / Replay. The microphone indicator is always visible
 * while the microphone is open.
 */
export function HandsFreeControls({ eye, canReplay, onEnable, onAskNow, onReplay, onInterrupt, labels }: Props) {
  if (eye === "inactive" || eye === "paused" || eye === "starting") {
    const starting = eye === "starting";
    return (
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <button
          type="button"
          onClick={onEnable}
          disabled={starting}
          data-action="enable"
          className={`min-h-16 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 px-8 text-lg font-semibold text-slate-950 shadow-[0_0_40px_rgba(34,211,238,0.45)] transition hover:brightness-110 disabled:cursor-wait disabled:from-slate-600 disabled:to-slate-700 disabled:text-slate-300 disabled:shadow-none ${ring}`}
        >
          {starting ? labels.starting : eye === "paused" ? labels.resume : labels.enable}
        </button>
        {eye === "inactive" && <p className="text-sm text-slate-400">{labels.enableNote}</p>}
      </div>
    );
  }

  const recording = eye === "listening";
  const waiting = eye === "waiting_wake";
  const speaking = eye === "speaking";
  const busy = isBusy(eye);

  return (
    <div className="flex flex-col items-center gap-4">
      {/* Microphone indicator: what the microphone is doing right now */}
      {(waiting || recording || eye === "wake_detected") && (
        <p
          className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium ${
            recording ? "border-rose-400/50 bg-rose-500/15 text-rose-200" : "border-cyan-400/30 bg-cyan-400/10 text-cyan-100"
          }`}
        >
          <span aria-hidden className={`size-2.5 rounded-full ${recording ? "animate-pulse bg-rose-500" : "bg-cyan-300"} motion-reduce:animate-none`} />
          {recording ? labels.micRecording : labels.micWake}
        </p>
      )}
      {waiting && <p className="text-base text-slate-300">{labels.sayWake}</p>}
      {waiting && (
        <button
          type="button"
          onClick={onAskNow}
          data-action="ask-now"
          className={`inline-flex min-h-16 items-center gap-3 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 px-8 text-lg font-semibold text-slate-950 shadow-[0_0_32px_rgba(34,211,238,0.4)] transition hover:brightness-110 ${ring}`}
        >
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="9" y="2" width="6" height="12" rx="3" />
            <path d="M5 10a7 7 0 0 0 14 0M12 17v4" />
          </svg>
          {labels.tapToAsk}
        </button>
      )}

      <div className="flex items-center gap-4">
        {speaking && (
          <button
            type="button"
            onClick={onInterrupt}
            className={`inline-flex min-h-12 items-center gap-2 rounded-full border border-cyan-400/40 bg-slate-900/70 px-5 text-cyan-100 hover:bg-cyan-400/10 ${ring}`}
          >
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M11 5 6 9H2v6h4l5 4V5z" />
              <path d="m22 9-6 6M16 9l6 6" />
            </svg>
            {labels.interrupt}
          </button>
        )}
        {canReplay && !busy && !speaking && !recording && eye !== "wake_detected" && (
          <button
            type="button"
            onClick={onReplay}
            className={`inline-flex min-h-12 items-center gap-2 rounded-full border border-cyan-400/30 bg-slate-900/70 px-5 text-cyan-200 hover:bg-cyan-400/10 ${ring}`}
          >
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M3 12a9 9 0 1 0 3-6.7" />
              <path d="M3 4v5h5" />
            </svg>
            {labels.replay}
          </button>
        )}
      </div>
    </div>
  );
}
