"use client";

import { isBusy } from "@/lib/assistantMachine";
import type { EyeState } from "@/types/assistant";
import { MicIcon, MicOffIcon } from "../Icons";

interface Props {
  eye: EyeState;
  /** The existing tap-to-speak action: starts recording, stops it, or interrupts the answer to ask again. */
  onMic: () => void;
  labels: {
    speak: string;
    stop: string;
    tapSpeak: string;
    tapStop: string;
    tapInterrupt: string;
  };
}

/** Short instruction under the button, large enough to read from a step away. */
function Hint({ text }: { text: string }) {
  return (
    <span className="font-label text-[clamp(11px,1.8cqh,15px)] font-semibold tracking-[1px] text-(--r-text)" data-mic-hint>
      {text}
    </span>
  );
}

const focus = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--r-text)";

/**
 * The microphone below the robot's eyes (it replaces the mouth, as in the Stitch design). Same recording workflow
 * as before: tap → record → silence (or tap) ends it → Whisper → Claude → voice.
 */
export function VoiceControls({ eye, onMic, labels }: Props) {
  const listening = eye === "listening";
  const busy = isBusy(eye);
  const speaking = eye === "speaking";
  const error = eye === "error";

  if (busy) {
    // Working on the answer: the microphone rests, dimmed and pulsing.
    return (
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          disabled
          aria-label={labels.speak}
          data-action="mic"
          data-eye={eye}
          className="grid size-20 shrink-0 place-items-center rounded-full border-2 border-(--r-accent)/50 bg-surface-container-high text-(--r-text)"
        >
          <MicIcon className="size-9 animate-pulse motion-reduce:animate-none" />
        </button>
        {/* Same height as the other states' hint, so the eyes above do not move. */}
        <span aria-hidden className="invisible">
          <Hint text={labels.tapSpeak} />
        </span>
      </div>
    );
  }

  const button = (
    <button
      type="button"
      onClick={onMic}
      aria-pressed={listening}
      aria-label={listening ? labels.stop : labels.speak}
      data-action="mic"
      data-eye={eye}
      className={`relative z-10 grid shrink-0 place-items-center rounded-full shadow-2xl transition-transform duration-[180ms] ease-out hover:scale-105 active:scale-95 ${focus} ${
        error
          ? "size-24 border-2 border-error bg-error-container text-on-error-container"
          : speaking
            ? "size-20 bg-(--r-mic) text-(--r-on-mic) ring-4 ring-(--r-glow)/40"
            : "size-24 bg-(--r-mic) text-(--r-on-mic) ring-4 ring-(--r-accent)/30"
      }`}
    >
      {error ? (
        <MicOffIcon className="size-11" />
      ) : listening ? (
        // Recording: the microphone becomes a stop button.
        <span aria-hidden className="block size-9 rounded-[8px] bg-current" data-stop-icon />
      ) : (
        <MicIcon className={speaking ? "size-9" : "size-11"} />
      )}
    </button>
  );

  if (listening) {
    return (
      <div className="flex flex-col items-center gap-2">
        <div className="relative grid place-items-center">
          <span aria-hidden className="mic-ring absolute size-24 rounded-full border-2 border-(--r-glow)" />
          <span aria-hidden className="mic-ring-delayed absolute size-24 rounded-full border-2 border-(--r-accent)" />
          {button}
        </div>
        <Hint text={labels.tapStop} />
      </div>
    );
  }

  if (speaking) {
    // Voice waveform on both sides of the microphone; tapping the microphone interrupts and asks again.
    const bar = (h: string, c: string, delay: string) => (
      <span aria-hidden className={`speak-bar w-1.5 rounded-full ${h} ${c}`} style={{ animationDelay: delay }} />
    );
    return (
      <div className="flex flex-col items-center gap-2">
        <div className="flex items-center gap-4">
          {bar("h-6", "bg-(--r-glow)", "0s")}
          {bar("h-10", "bg-(--r-text)", "0.14s")}
          {button}
          {bar("h-10", "bg-(--r-text)", "0.28s")}
          {bar("h-6", "bg-(--r-glow)", "0s")}
        </div>
        <Hint text={labels.tapInterrupt} />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2">
      {button}
      <Hint text={labels.tapSpeak} />
    </div>
  );
}
