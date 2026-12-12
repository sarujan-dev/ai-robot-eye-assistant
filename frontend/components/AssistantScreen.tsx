"use client";

import dynamic from "next/dynamic";
import { useAssistant } from "@/hooks/useAssistant";
import { isBusy } from "@/lib/assistantMachine";
import { dictionaries, withWake } from "@/lib/i18n";
import type { Language } from "@/types/assistant";
import { LanguageSelector } from "./LanguageSelector/LanguageSelector";
import { PairingPanel } from "./Pairing/PairingPanel";
import { RobotFace } from "./RobotFace/RobotFace";
import { ConnectionBadge } from "./StatusDisplay/ConnectionBadge";
import { StatusDisplay } from "./StatusDisplay/StatusDisplay";
import { HandsFreeControls } from "./VoiceControls/HandsFreeControls";
import { VoiceControls } from "./VoiceControls/VoiceControls";

// Production builds replace NODE_ENV, so the dev panel and simulator are left out of the bundle.
const DevPanel =
  process.env.NODE_ENV === "development"
    ? dynamic(() => import("./DevPanel/DevPanel"), { ssr: false })
    : null;

export function AssistantScreen() {
  const {
    model,
    status,
    transportKind,
    language,
    setLanguage,
    levelRef,
    actions,
    devDispatch,
  } = useAssistant();

  const uiLanguage: Language =
    language !== "auto" ? language : (model.detectedLanguage ?? "en");
  const t = dictionaries[uiLanguage];
  const stateLabel = withWake(t.states[model.eye]);
  // Tap-to-ask only when the wake word cannot run here (or in the development simulator).
  const manual = !model.handsFree && (model.eye === "idle" || model.eye === "listening" || isBusy(model.eye) || model.eye === "speaking" || model.eye === "completed" || model.eye === "error");
  // No "tap to speak" hint while the mic is disabled (request in flight).
  const hint =
    model.eye === "listening"
      ? t.hints.tapToStop
      : isBusy(model.eye)
        ? ""
        : t.hints.tapToSpeak;

  return (
    <main
      lang={uiLanguage}
      className="robot-backdrop relative flex min-h-dvh flex-col overflow-hidden text-slate-100"
    >
      <header className="z-10 flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-8 sm:pt-6">
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-lg tracking-[0.35em] text-cyan-200 sm:text-xl">
            ROBOT EYE
          </h1>
          <ConnectionBadge status={status} label={t.status[status]} />
        </div>
        <LanguageSelector
          value={language}
          onChange={setLanguage}
          detected={model.detectedLanguage}
          autoLabel={t.autoLanguage}
          detectedLabel={t.detected}
          disabled={model.eye === "listening" || model.eye === "wake_detected" || isBusy(model.eye)}
        />
      </header>

      <section className="z-10 flex flex-1 flex-col items-center justify-center gap-6 px-4 pb-6 landscape:flex-row landscape:gap-12 landscape:px-10">
        <div className="aspect-square w-[min(86vw,54dvh,640px)] landscape:w-[min(44vw,70dvh,560px)]">
          <RobotFace state={model.eye} levelRef={levelRef} label={stateLabel} />
        </div>

        <div className="flex w-full max-w-xl flex-col items-center gap-6 landscape:w-auto landscape:min-w-80 landscape:flex-1">
          {status === "unpaired" ? (
            <PairingPanel onPair={actions.pair} labels={t.pairing} />
          ) : (
            <>
              <StatusDisplay
                model={model}
                uiLanguage={uiLanguage}
                onRetry={actions.retry}
                onDismiss={actions.dismiss}
              />
              {manual ? (
                <VoiceControls
                  eye={model.eye}
                  canReplay={Boolean(model.audioUrl)}
                  onMic={actions.toggleMic}
                  onReplay={actions.replay}
                  onInterrupt={actions.interrupt}
                  labels={{ ...t.actions, micOn: t.hints.micOn, hint }}
                />
              ) : (
                <HandsFreeControls
                  eye={model.eye}
                  canReplay={Boolean(model.audioUrl)}
                  onEnable={actions.enable}
                  onAskNow={actions.askNow}
                  onReplay={actions.replay}
                  onInterrupt={actions.interrupt}
                  labels={{
                    enable: t.hints.enable,
                    enableNote: withWake(t.hints.enableNote),
                    resume: t.hints.resume,
                    starting: t.states.starting,
                    micWake: withWake(t.hints.micWake),
                    micRecording: t.hints.micRecording,
                    sayWake: withWake(t.hints.sayWake),
                    tapToAsk: t.hints.tapToAsk,
                    replay: t.actions.replay,
                    interrupt: t.actions.interrupt,
                  }}
                />
              )}
            </>
          )}
        </div>
      </section>

      {DevPanel && transportKind === "simulation" && (
        <DevPanel dispatch={devDispatch} levelRef={levelRef} />
      )}
    </main>
  );
}
