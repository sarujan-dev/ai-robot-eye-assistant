"use client";

import { isBusy } from "@/lib/assistantMachine";
import type { EyeState } from "@/types/assistant";

interface Labels {
  speak: string;
  stop: string;
  replay: string;
  interrupt: string;
  micOn: string;
  hint: string;
}

interface Props {
  eye: EyeState;
  canReplay: boolean;
  onMic: () => void;
  onReplay: () => void;
  onInterrupt: () => void;
  labels: Labels;
}

const ring = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300";

function SideButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`grid size-14 place-items-center rounded-full border border-cyan-400/30 bg-slate-900/70 text-cyan-200 transition hover:bg-cyan-400/10 disabled:opacity-30 sm:size-16 ${ring}`}
    >
      {children}
    </button>
  );
}

export function VoiceControls({ eye, canReplay, onMic, onReplay, onInterrupt, labels }: Props) {
  const listening = eye === "listening";
  const busy = isBusy(eye);
  const speaking = eye === "speaking";

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex items-center gap-6 sm:gap-10">
        <SideButton label={labels.replay} onClick={onReplay} disabled={!canReplay || busy || listening || speaking}>
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3 12a9 9 0 1 0 3-6.7" />
            <path d="M3 4v5h5" />
          </svg>
        </SideButton>

        <button
          type="button"
          onClick={onMic}
          disabled={busy}
          aria-pressed={listening}
          aria-label={listening ? labels.stop : labels.speak}
          data-action="mic"
          className={`relative grid size-24 place-items-center rounded-full transition sm:size-28 ${ring} ${
            listening
              ? "bg-rose-500 text-white shadow-[0_0_40px_rgba(244,63,94,0.55)]"
              : "bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 shadow-[0_0_40px_rgba(34,211,238,0.45)] hover:brightness-110"
          } disabled:cursor-not-allowed disabled:from-slate-700 disabled:to-slate-800 disabled:text-slate-400 disabled:shadow-none`}
        >
          {listening && <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-rose-500/40 motion-reduce:animate-none" />}
          {listening ? (
            <svg viewBox="0 0 24 24" className="relative size-9" fill="currentColor" aria-hidden>
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="size-10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10a7 7 0 0 0 14 0" />
              <path d="M12 17v4" />
            </svg>
          )}
        </button>

        <SideButton label={labels.interrupt} onClick={onInterrupt} disabled={!speaking}>
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M11 5 6 9H2v6h4l5 4V5z" />
            <path d="m22 9-6 6M16 9l6 6" />
          </svg>
        </SideButton>
      </div>

      <p className="flex min-h-6 items-center gap-2 text-sm text-slate-400">
        {listening ? (
          <span className="inline-flex items-center gap-2 font-medium text-rose-300">
            <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-rose-500 motion-reduce:animate-none" />
            {labels.micOn}
          </span>
        ) : (
          labels.hint
        )}
      </p>
    </div>
  );
}
