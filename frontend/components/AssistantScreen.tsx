"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useAssistant } from "@/hooks/useAssistant";
import { useRobotChoice } from "@/hooks/useRobotChoice";
import { isBusy } from "@/lib/assistantMachine";
import { dictionaries, withWake } from "@/lib/i18n";
import { ROBOT_VOICE } from "@/lib/robot";
import type { EyeState, Language, TransportStatus } from "@/types/assistant";
import { ArrowBackIcon, ErrorIcon, GraphicEqIcon, SpinnerIcon, VolumeUpIcon } from "./Icons";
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
        REC {String(Math.floor(s / 60)).padStart(2, "0")}:{String(s % 60).padStart(2, "0")}
      </span>
    </span>
  );
}

/** Status pill in the header: what the robot is doing now (Stitch "Ready to talk", "Listening...", …). */
function StatePill({ eye, status, label, statusLabel }: { eye: EyeState; status: TransportStatus; label: string; statusLabel: string }) {
  if (status === "offline" || status === "connecting") return <ConnectionBadge status={status} label={statusLabel} />;
  const base = "inline-flex items-center gap-2 rounded-full px-5 py-2 font-label text-[15px] font-semibold tracking-[0.25px]";
  if (eye === "listening" || eye === "speaking") {
    return (
      <span role="status" className={`${base} bg-(--r-mic) text-(--r-on-mic)`}>
        {eye === "speaking" ? <VolumeUpIcon className="size-4" /> : <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-(--r-on-mic) motion-reduce:animate-none" />}
        {label}
      </span>
    );
  }
  if (eye === "error") {
    return (
      <span role="status" className={`${base} bg-error-container text-on-error-container`}>
        <ErrorIcon className="size-4" />
        {label}
      </span>
    );
  }
  if (isBusy(eye) || eye === "starting" || eye === "wake_detected") {
    return (
      <span role="status" className={`${base} border border-(--r-accent)/40 bg-surface-container-high text-(--r-text)`}>
        <SpinnerIcon className="size-4" />
        {label}
      </span>
    );
  }
  return (
    <span role="status" className={`${base} border border-(--r-accent)/40 bg-surface-container text-(--r-text)`}>
      <span aria-hidden className="size-2.5 rounded-full bg-(--r-mic)" />
      {label}
    </span>
  );
}

export function AssistantScreen() {
  const [robot, setRobot] = useRobotChoice();
  const { model, status, transportKind, language, setLanguage, levelRef, actions, devDispatch } = useAssistant({
    voice: robot ? ROBOT_VOICE[robot] : undefined,
  });

  const uiLanguage: Language = language !== "auto" ? language : (model.detectedLanguage ?? "en");
  const t = dictionaries[uiLanguage];
  const r = t.robot;
  const eye = model.eye;
  const busy = isBusy(eye);
  // Tap-to-speak (the normal mode); the hands-free controls only when the wake word is switched on.
  const manual = !model.handsFree && (eye === "idle" || eye === "listening" || busy || eye === "speaking" || eye === "completed" || eye === "error");

  // ── Login (pairing) ───────────────────────────────────────────────────
  if (status === "unpaired") {
    return (
      <main lang={uiLanguage} data-robot="boy" className="flex h-dvh flex-col overflow-hidden bg-background p-[clamp(16px,3vw,32px)] text-on-surface">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span aria-hidden className="size-2.5 rounded-full bg-primary-container" />
            <span className="font-label text-xs tracking-[0.5px] text-on-surface-variant">{r.appName}</span>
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
  const stateLabel = eye === "idle" || eye === "completed" ? r.ready : withWake(t.states[eye]);
  const switchRobot = () => {
    if (eye === "speaking") actions.interrupt();
    setRobot(null);
  };

  return (
    <main
      lang={uiLanguage}
      data-robot={robot}
      className="relative flex h-dvh flex-col justify-between gap-[clamp(8px,2dvh,24px)] overflow-hidden bg-background p-[clamp(16px,3vw,32px)] pb-[max(env(safe-area-inset-bottom),clamp(16px,3vw,32px))] text-on-surface"
    >
      <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="flex min-w-0 items-center gap-4">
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
            <h1 className="truncate font-headline text-2xl leading-8 font-semibold text-on-surface">{name}</h1>
            <span className="truncate font-label text-xs tracking-[0.5px] text-(--r-text)">{eye === "listening" ? r.listeningMode : r.companion}</span>
          </div>
        </div>

        <StatePill eye={eye} status={status} label={stateLabel} statusLabel={t.status[status]} />

        <div className="flex justify-end">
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
      </header>

      {/* The robot: only two eyes, with the microphone below them in place of a mouth. */}
      <section className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[clamp(16px,6dvh,48px)]">
        <div className="w-[min(520px,52vw,calc((100dvh-380px)*2.3))] min-w-[220px]">
          <RobotEyes robot={robot} state={eye} levelRef={levelRef} label={`${name}: ${stateLabel}`} />
        </div>
        {manual ? (
          <VoiceControls eye={eye} onMic={actions.toggleMic} labels={{ speak: t.actions.speak, stop: t.actions.stop }} />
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
        model={model}
        uiLanguage={uiLanguage}
        canReplay={Boolean(model.audioUrl)}
        onStop={actions.stopListening}
        onReplay={actions.replay}
        onInterrupt={actions.interrupt}
        onRetry={actions.retry}
        onDismiss={actions.dismiss}
      />

      {DevPanel && transportKind === "simulation" && <DevPanel dispatch={devDispatch} levelRef={levelRef} />}
    </main>
  );
}
