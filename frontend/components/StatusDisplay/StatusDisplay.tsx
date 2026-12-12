import type { AssistantModel } from "@/lib/assistantMachine";
import { isBusy } from "@/lib/assistantMachine";
import { dictionaries, errorText, withWake } from "@/lib/i18n";
import type { Language } from "@/types/assistant";
import { RefreshIcon, ReplayIcon, SpinnerIcon, StopCircleIcon, VolumeOffIcon } from "../Icons";

interface Props {
  model: AssistantModel;
  uiLanguage: Language;
  canReplay: boolean;
  onStop: () => void;
  onReplay: () => void;
  onInterrupt: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

const pill = "inline-flex items-center gap-2 rounded-full border px-4 py-1";
const label = "font-label text-xs tracking-[0.5px]";
const chip =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-outline-variant bg-surface-container-high px-6 font-label text-[15px] font-semibold tracking-[0.25px] text-on-surface transition-colors duration-[180ms] hover:bg-surface-container-highest focus-visible:outline-2 focus-visible:outline-(--r-text)";

/**
 * Bottom of the robot screen: short captions (what was heard, the answer), queue notice, errors with Retry, and the
 * microphone status line from the Stitch design. No backend internals are shown.
 */
export function StatusDisplay({ model, uiLanguage, canReplay, onStop, onReplay, onInterrupt, onRetry, onDismiss }: Props) {
  const t = dictionaries[uiLanguage];
  const r = t.robot;
  const eye = model.eye;
  const isError = eye === "error";
  const busy = isBusy(eye);
  const captionLang = model.detectedLanguage ?? undefined;

  return (
    <footer className="flex w-full shrink-0 flex-col items-center gap-3">
      {/* Captions: the transcript stays visible on errors too (it shows what the robot heard). */}
      {(model.transcript || (!isError && model.answer)) && (
        <div className="flex w-full max-w-3xl flex-col gap-1 text-center font-body text-sm sm:text-base" lang={captionLang} aria-live="polite">
          {model.transcript && <p className="line-clamp-1 text-on-surface-variant">“{model.transcript}”</p>}
          {model.answer && !isError && <p className="short-clamp line-clamp-3 text-on-surface">{model.answer}</p>}
        </div>
      )}

      {model.queuePosition !== null && model.queuePosition > 0 && (
        <p className={`${pill} border-amber-300/30 bg-amber-300/10 text-amber-100`} aria-live="polite">
          <span className="font-body text-sm">{t.queued(model.queuePosition)}</span>
        </p>
      )}

      {model.notice && !isError && <p className="font-body text-sm text-on-surface-variant" aria-live="polite">{errorText(t, model.notice)}</p>}

      {isError && model.error ? (
        <div role="alert" className="flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 rounded-[24px] border border-error/50 bg-surface-container px-5 py-3">
          <p className="font-body text-sm text-error sm:text-base">{errorText(t, model.error.code, model.error.message)}</p>
          <div className="flex gap-2">
            {(model.error.retryable || model.error.code.startsWith("playback")) && (
              <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-error-container px-5 font-label text-[15px] font-semibold text-on-error-container focus-visible:outline-2 focus-visible:outline-error">
                <RefreshIcon className="size-4" />
                {t.actions.retry}
              </button>
            )}
            <button type="button" onClick={onDismiss} className="inline-flex min-h-11 items-center rounded-full border border-error/40 px-5 font-label text-[15px] text-on-error-container focus-visible:outline-2 focus-visible:outline-error">
              {t.actions.dismiss}
            </button>
          </div>
        </div>
      ) : eye === "listening" ? (
        <>
          <button type="button" onClick={onStop} className={chip}>
            <StopCircleIcon className="size-5 text-error" />
            {t.actions.stop}
          </button>
          <p className={`${pill} border-(--r-accent)/40 bg-surface-container-low`}>
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-(--r-mic) motion-reduce:animate-none" />
            <span className={`${label} text-(--r-text)`}>{r.recording}</span>
          </p>
        </>
      ) : busy ? (
        <p className={`${pill} border-(--r-accent)/40 bg-surface-container-low`} aria-live="polite">
          <SpinnerIcon className="size-3.5 text-(--r-text)" />
          <span className={`${label} text-(--r-text)`}>{withWake(t.states[eye]).toUpperCase()}</span>
        </p>
      ) : eye === "speaking" ? (
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button type="button" onClick={onInterrupt} className={chip}>
            <VolumeOffIcon className="size-5 text-(--r-text)" />
            {t.actions.interrupt}
          </button>
          <p className={`short-hide ${pill} border-(--r-accent)/40 bg-surface-container-low`}>
            <span className={`${label} text-(--r-text)`}>{r.speakingHint}</span>
          </p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {canReplay && (eye === "idle" || eye === "completed") && (
            <button type="button" onClick={onReplay} className={chip}>
              <ReplayIcon className="size-5 text-(--r-text)" />
              {t.actions.replay}
            </button>
          )}
          <p className={`${pill} border-outline-variant bg-surface-container-low`}>
            <span aria-hidden className="size-2 rounded-full bg-(--r-accent)" />
            <span className={`${label} text-on-surface-variant`}>{r.standby}</span>
          </p>
        </div>
      )}
    </footer>
  );
}
