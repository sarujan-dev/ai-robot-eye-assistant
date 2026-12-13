"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useAssistant } from "@/hooks/useAssistant";
import { useKiosk } from "@/hooks/useKiosk";
import { useOrientation } from "@/hooks/useOrientation";
import { useRobotChoice } from "@/hooks/useRobotChoice";
import { isBusy, isLearning } from "@/lib/assistantMachine";
import { dictionaries, withWake } from "@/lib/i18n";
import { ROBOT_VOICE } from "@/lib/robot";
import type { EyeState, Language, TransportStatus } from "@/types/assistant";
import {
  ArrowBackIcon,
  ErrorIcon,
  GraphicEqIcon,
  ScreenRotationIcon,
  SpinnerIcon,
  VolumeUpIcon,
} from "./Icons";
import { LessonView } from "./ChemistryLesson/LessonView";
import { LanguageSelector } from "./LanguageSelector/LanguageSelector";
import { PairingPanel } from "./Pairing/PairingPanel";
import { RobotEyes } from "./RobotEyes/RobotEyes";
import { RobotSelect } from "./RobotSelect/RobotSelect";
import { ConnectionBadge } from "./StatusDisplay/ConnectionBadge";
import { StatusDisplay } from "./StatusDisplay/StatusDisplay";
import { HandsFreeControls } from "./VoiceControls/HandsFreeControls";
import { VoiceControls } from "./VoiceControls/VoiceControls";

// Production builds replace NODE_ENV, so the dev panel and simulator are left out of the bundle.
const DevPanel =
  process.env.NODE_ENV === "development"
    ? dynamic(() => import("./DevPanel/DevPanel"), { ssr: false })
    : null;

/** Lessons are always in English (chemistry answers are), so their few labels are too. */
const LESSON_LABELS = {
  model: "Model of what happens",
  practical: "Simplified school practical",
  step: (n: number, of: number) => `Step ${n} of ${of}`,
  source: "Source",
};

/** "REC 00:04" while recording (Stitch listening state). */
function RecTimer() {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const s = Math.floor((now - start) / 1000);
  return (
    <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-(--r-accent)/40 bg-surface-container px-4 text-(--r-text)">
      <GraphicEqIcon className="size-4" />
      <span className="font-label text-xs tracking-[0.5px] tabular-nums">
        REC {String(Math.floor(s / 60)).padStart(2, "0")}:
        {String(s % 60).padStart(2, "0")}
      </span>
    </span>
  );
}

/** Status pill in the header: what the robot is doing now (Stitch "Ready to talk", "Listening...", …). */
function StatePill({
  eye,
  status,
  label,
  statusLabel,
}: {
  eye: EyeState;
  status: TransportStatus;
  label: string;
  statusLabel: string;
}) {
  if (status === "offline" || status === "connecting")
    return <ConnectionBadge status={status} label={statusLabel} />;
  const base =
    "inline-flex items-center gap-2 rounded-full px-5 py-2 font-label text-[15px] font-semibold tracking-[0.25px]";
  if (eye === "listening" || eye === "speaking") {
    return (
      <span role="status" className={`${base} bg-(--r-mic) text-(--r-on-mic)`}>
        {eye === "speaking" ? (
          <VolumeUpIcon className="size-4" />
        ) : (
          <span
            aria-hidden
            className="size-2.5 animate-pulse rounded-full bg-(--r-on-mic) motion-reduce:animate-none"
          />
        )}
        {label}
      </span>
    );
  }
  if (eye === "error") {
    return (
      <span
        role="status"
        className={`${base} bg-error-container text-on-error-container`}
      >
        <ErrorIcon className="size-4" />
        {label}
      </span>
    );
  }
  if (isBusy(eye) || eye === "starting" || eye === "wake_detected") {
    return (
      <span
        role="status"
        className={`${base} border border-(--r-accent)/40 bg-surface-container-high text-(--r-text)`}
      >
        <SpinnerIcon className="size-4" />
        {label}
      </span>
    );
  }
  return (
    <span
      role="status"
      className={`${base} border border-(--r-accent)/40 bg-surface-container text-(--r-text)`}
    >
      <span aria-hidden className="size-2.5 rounded-full bg-(--r-mic)" />
      {label}
    </span>
  );
}

export function AssistantScreen() {
  useKiosk();
  const [robot, setRobot] = useRobotChoice();
  const [orientation, toggleOrientation, canRotate] = useOrientation();
  const {
    model,
    status,
    transportKind,
    language,
    setLanguage,
    levelRef,
    lessonPlayback,
    actions,
    devDispatch,
  } = useAssistant({
    voice: robot ? ROBOT_VOICE[robot] : undefined,
  });

  const uiLanguage: Language =
    language !== "auto" ? language : (model.detectedLanguage ?? "en");
  const t = dictionaries[uiLanguage];
  const r = t.robot;
  const eye = model.eye;
  const busy = isBusy(eye);
  // Tap-to-speak (the normal mode); the hands-free controls only when the wake word is switched on.
  const manual =
    !model.handsFree &&
    (eye === "idle" ||
      eye === "listening" ||
      busy ||
      eye === "speaking" ||
      eye === "completed" ||
      eye === "error");

  // ── Login (pairing) ───────────────────────────────────────────────────
  if (status === "unpaired") {
    return (
      <main
        lang={uiLanguage}
        data-robot="boy"
        className="flex h-dvh flex-col overflow-hidden bg-background p-[clamp(16px,3vw,32px)] text-on-surface"
      >
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-2.5 rounded-full bg-primary-container"
            />
            <span className="font-label text-xs tracking-[0.5px] text-on-surface-variant">
              {r.appName}
            </span>
          </div>
          <ConnectionBadge status={status} label={t.status[status]} />
        </header>
        <section className="flex flex-1 items-center justify-center overflow-y-auto py-4">
          <PairingPanel onPair={actions.pair} labels={t.pairing} />
        </section>
      </main>
    );
  }

  const signOut = () => {
    if (!window.confirm(r.signOutConfirm)) return;
    actions.signOut();
    setRobot(null);
  };

  // ── Robot selection ───────────────────────────────────────────────────
  if (!robot) {
    return (
      <div lang={uiLanguage} data-robot="boy">
        <RobotSelect labels={r} onSelect={setRobot} onSignOut={signOut} />
      </div>
    );
  }

  // ── Boy / Girl robot assistant ────────────────────────────────────────
  const name = robot === "boy" ? r.boy : r.girl;
  const stateLabel =
    eye === "idle" || eye === "completed" ? r.ready : withWake(t.states[eye]);
  const switchRobot = () => {
    if (eye === "speaking") actions.interrupt();
    setRobot(null);
  };

  // Orientation: on tablets the page follows the way the tablet is held (the frame is then the whole screen); on
  // laptops the rotate button lays the page out in a portrait or landscape frame (no CSS rotation). Sizes inside use the frame's own units (cqw/cqh). The same elements stay mounted in both
  // layouts, so recording and playback carry on during a switch.
  const portrait = orientation === "portrait";
  // CHEMISTRY_LEARNING: a visual lesson replaces the eyes while its narration plays; the eyes return after it.
  const learning = isLearning(model);

  return (
    <div className="flex h-dvh w-full items-center justify-center overflow-hidden bg-background">
      <main
        lang={uiLanguage}
        data-robot={robot}
        data-orientation={orientation}
        className={`relative flex flex-col justify-between gap-[clamp(8px,2cqh,24px)] overflow-hidden bg-background p-[clamp(14px,3cqw,32px)] pb-[max(env(safe-area-inset-bottom),clamp(14px,3cqw,32px))] text-on-surface transition-[width,height] duration-[280ms] ease-[cubic-bezier(0.2,0,0,1)] [container-type:size] motion-reduce:transition-none ${
          portrait
            ? "h-dvh w-[min(100vw,75dvh)]"
            : "h-[min(100dvh,75vw)] w-screen"
        }`}
      >
        <header
          className={`grid items-center gap-x-3 gap-y-3 ${
            portrait
              ? "grid-cols-[minmax(0,1fr)_auto] [grid-template-areas:'a_d'_'b_b'_'c_c']"
              : // One row on wide screens; a narrow landscape frame puts the language picker on a second row.
                "grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] [grid-template-areas:'a_b_c_d'] @max-[900px]:grid-cols-[minmax(0,1fr)_auto_auto] @max-[900px]:[grid-template-areas:'a_b_d'_'c_c_c']"
          }`}
        >
          <div className="flex min-w-0 items-center gap-4 [grid-area:a]">
            <button
              type="button"
              onClick={switchRobot}
              data-action="switch-robot"
              disabled={eye === "listening" || busy}
              aria-label={r.switchRobot}
              title={r.switchRobot}
              className="grid size-12 shrink-0 place-items-center rounded-full border border-outline-variant bg-surface-container text-on-surface transition-colors duration-[180ms] hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-(--r-text) disabled:opacity-40"
            >
              <ArrowBackIcon className="size-6" />
            </button>
            <div className="flex min-w-0 flex-col">
              <h1 className="truncate font-headline text-2xl leading-8 font-semibold text-on-surface">
                {name}
              </h1>
              <span className="truncate font-label text-xs tracking-[0.5px] text-(--r-text)">
                {eye === "listening" ? r.listeningMode : r.companion}
              </span>
            </div>
          </div>

          <div className="flex justify-center [grid-area:b]">
            <StatePill
              eye={eye}
              status={status}
              label={stateLabel}
              statusLabel={t.status[status]}
            />
          </div>

          <div
            className={`flex min-w-0 [grid-area:c] ${portrait ? "justify-center" : "justify-end @max-[900px]:justify-center"}`}
          >
            {eye === "listening" ? (
              <RecTimer />
            ) : (
              <LanguageSelector
                value={language}
                onChange={setLanguage}
                detected={model.detectedLanguage}
                autoLabel={t.autoLanguage}
                detectedLabel={t.detected}
                disabled={eye === "wake_detected" || busy}
              />
            )}
          </div>

          {canRotate && (
            <button
              type="button"
              onClick={toggleOrientation}
              data-action="rotate"
              aria-label={r.rotate}
              title={r.rotate}
              className="grid size-12 shrink-0 place-items-center self-start rounded-full border border-(--r-accent)/40 bg-surface-container text-(--r-text) transition-colors duration-[180ms] [grid-area:d] hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-(--r-text)"
            >
              <ScreenRotationIcon className="size-6" />
            </button>
          )}
        </header>

        {/* The robot: only two eyes, with the microphone below them in place of a mouth. */}
        <section className={`flex min-h-0 flex-1 flex-col items-center justify-center ${learning ? "gap-[clamp(8px,2cqh,16px)]" : "gap-[clamp(12px,5cqh,48px)]"}`}>
          {learning && model.lesson ? (
            <div lang="en" className="flex min-h-0 w-full flex-1 justify-center">
              <LessonView
                lesson={model.lesson}
                position={lessonPlayback.position}
                finishRef={lessonPlayback.finishRef}
                labels={LESSON_LABELS}
              />
            </div>
          ) : (
          /* Full size when there is room; shrinks (keeping its shape) when the frame is short, so nothing overlaps. */
          <div
            className={`min-h-16 shrink ${
              portrait
                ? "h-[calc(min(560px,88cqw)/2.316)] w-[min(560px,88cqw)]"
                : "h-[calc(min(520px,52cqw)/2.316)] w-[min(520px,52cqw)]"
            }`}
          >
            <RobotEyes
              robot={robot}
              state={eye}
              levelRef={levelRef}
              label={`${name}: ${stateLabel}`}
            />
          </div>
          )}
          {manual ? (
            <VoiceControls
              eye={eye}
              onMic={actions.toggleMic}
              labels={{ speak: t.actions.speak, stop: t.actions.stop }}
            />
          ) : (
            <HandsFreeControls
              eye={eye}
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
        </section>

        <StatusDisplay
          model={learning ? { ...model, answer: null } : model}
          uiLanguage={uiLanguage}
          canReplay={Boolean(model.audioUrl)}
          onStop={actions.stopListening}
          onReplay={actions.replay}
          onInterrupt={actions.interrupt}
          onRetry={actions.retry}
          onDismiss={actions.dismiss}
        />

        {DevPanel && transportKind === "simulation" && (
          <DevPanel dispatch={devDispatch} levelRef={levelRef} />
        )}
      </main>
    </div>
  );
}
