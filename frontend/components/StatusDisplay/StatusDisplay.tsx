import type { AssistantModel } from "@/lib/assistantMachine";
import { dictionaries, errorText, withWake } from "@/lib/i18n";
import type { Language } from "@/types/assistant";

interface Props {
  model: AssistantModel;
  uiLanguage: Language;
  onRetry: () => void;
  onDismiss: () => void;
}

/** Status line, queue notice, short captions, and error feedback. No backend internals are shown. */
export function StatusDisplay({ model, uiLanguage, onRetry, onDismiss }: Props) {
  const t = dictionaries[uiLanguage];
  const captionLang = model.detectedLanguage ?? undefined;
  const isError = model.eye === "error";

  return (
    <div className="flex w-full max-w-xl flex-col items-center gap-3 text-center">
      <p
        aria-live="polite"
        className={`text-2xl font-medium tracking-wide sm:text-3xl ${isError ? "text-rose-300" : "text-cyan-100"}`}
      >
        {withWake(t.states[model.eye])}
      </p>

      {/* The greeting is also shown as text (and is the only greeting if voice output is unavailable). */}
      {model.eye === "wake_detected" && (
        <p className="text-lg text-cyan-50" lang={uiLanguage}>
          {t.greeting}
        </p>
      )}

      {model.queuePosition !== null && model.queuePosition > 0 && (
        <p className="rounded-full border border-amber-300/30 bg-amber-300/10 px-4 py-1 text-sm text-amber-100" aria-live="polite">
          {t.queued(model.queuePosition)}
        </p>
      )}

      {model.notice && !isError && (
        <p className="text-sm text-slate-300" aria-live="polite">
          {errorText(t, model.notice)}
        </p>
      )}

      {isError && model.error && (
        <div role="alert" className="flex w-full flex-col items-center gap-3 rounded-2xl border border-rose-400/40 bg-rose-950/40 px-5 py-4">
          <p className="text-base text-rose-100">{errorText(t, model.error.code, model.error.message)}</p>
          <div className="flex gap-3">
            {(model.error.retryable || model.error.code.startsWith("playback")) && (
              <button
                type="button"
                onClick={onRetry}
                className="min-h-11 rounded-full bg-rose-500/90 px-6 font-medium text-white hover:bg-rose-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-200"
              >
                {t.actions.retry}
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              className="min-h-11 rounded-full border border-rose-300/40 px-6 text-rose-100 hover:bg-rose-900/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-200"
            >
              {t.actions.dismiss}
            </button>
          </div>
        </div>
      )}

      {/* The transcript stays visible on errors too: it shows what the assistant heard. */}
      {(model.transcript || (!isError && model.answer)) && (
        <div className="flex w-full flex-col gap-1.5 text-left text-sm sm:text-base" lang={captionLang}>
          {model.transcript && (
            <p className="line-clamp-2 text-slate-400">
              <span className="mr-2 text-xs uppercase tracking-widest text-slate-500">{t.you}</span>
              {model.transcript}
            </p>
          )}
          {model.answer && !isError && (
            <p className="line-clamp-6 text-slate-200">
              <span className="mr-2 text-xs uppercase tracking-widest text-cyan-400/80">{t.assistant}</span>
              {model.answer}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
