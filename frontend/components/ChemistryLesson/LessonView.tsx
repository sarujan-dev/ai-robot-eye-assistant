"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { diag } from "@/hooks/useAssistant";
import { stepAt } from "@/lib/lesson";
import type { Lesson } from "@/types/assistant";
import { Formula } from "./Formula";
import styles from "./LessonView.module.css";
import { CovalentBonding } from "./templates/CovalentBonding";
import { ElectrolysisWater } from "./templates/ElectrolysisWater";
import { Titration } from "./templates/Titration";

interface Props {
  lesson: Lesson;
  /** Narration position (the answer audio this tablet is playing). */
  position: () => { ms: number; durationMs: number | null } | null;
  /** While a video still has to finish its last step, the robot waits for it before the eyes return. */
  finishRef: RefObject<(() => Promise<void>) | null>;
  labels: { model: string; practical: string; step: (n: number, of: number) => string; source: string };
}

function Animation({ lesson, step }: { lesson: Lesson; step: number }) {
  switch (lesson.template) {
    case "electrolysis_water":
      return <ElectrolysisWater step={step} />;
    case "acid_base_titration":
      return <Titration step={step} lesson={lesson} />;
    case "covalent_bonding":
      return <CovalentBonding step={step} lesson={lesson} />;
  }
}

/**
 * Plays a verified lesson video step by step, following the narration: each step's part of the video plays when
 * that step's narration starts and holds its last frame if the voice is still talking. Any loading problem (or no
 * frame within 3 s) switches to the browser animation, which shows the same steps.
 */
function LessonVideo({ lesson, step, onFail, finishRef }: { lesson: Lesson; step: number; onFail: () => void; finishRef: Props["finishRef"] }) {
  const ref = useRef<HTMLVideoElement>(null);
  const video = lesson.video!;
  const cue = video.cues.find((c) => c.step === lesson.steps[step]?.id);
  const last = step === lesson.steps.length - 1;
  const doneRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const v = ref.current;
    if (!v || !cue) return onFail();
    const loadStart = performance.now();
    let ok = false;
    const ready = () => {
      if (!ok) diag("lesson_video_ready", { ms: Math.round(performance.now() - loadStart), step });
      ok = true;
    };
    const timer = setTimeout(() => !ok && onFail(), 3000);
    v.addEventListener("playing", ready);
    v.currentTime = cue.startMs / 1000;
    v.play().catch(() => onFail());
    const onTime = () => {
      if (v.currentTime * 1000 >= cue.endMs - 40) {
        v.pause(); // hold the step's last frame until the narration moves on
        if (last) doneRef.current?.();
      }
    };
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("ended", onTime);
    if (last) {
      finishRef.current = () =>
        v.paused && v.currentTime * 1000 >= cue.endMs - 40 ? Promise.resolve() : new Promise<void>((r) => (doneRef.current = r));
    }
    return () => {
      clearTimeout(timer);
      v.removeEventListener("playing", ready);
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("ended", onTime);
    };
  }, [cue, last, onFail, finishRef, step]);

  // Release the video when the lesson ends or is interrupted.
  useEffect(() => {
    const v = ref.current;
    return () => {
      doneRef.current?.();
      finishRef.current = null;
      if (v) {
        v.pause();
        v.removeAttribute("src");
        v.load();
      }
    };
  }, [finishRef]);

  return <video ref={ref} className={styles.video} src={video.url} muted playsInline preload="auto" onError={onFail} aria-label={lesson.title} />;
}

/** "Chemistry 2e, pp. 554, 842": one entry per book, each page once. */
function sourceText(sources: Lesson["sources"]): string {
  const byTitle = new Map<string, number[]>();
  for (const s of sources) {
    const pages = byTitle.get(s.title) ?? [];
    if (!pages.includes(s.page)) pages.push(s.page);
    byTitle.set(s.title, pages);
  }
  return [...byTitle].map(([t, p]) => `${t}, ${p.length > 1 ? "pp." : "p."} ${p.sort((a, b) => a - b).join(", ")}`).join("; ");
}

/** CHEMISTRY_LEARNING: the lesson shown in place of the eyes while its narration plays. */
export function LessonView({ lesson, position, finishRef, labels }: Props) {
  const [step, setStep] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);
  const useVideo = Boolean(lesson.video) && !videoFailed;
  const videoFailedNow = useCallback(() => {
    diag("lesson_video_fallback");
    setVideoFailed(true);
  }, []);

  useEffect(() => {
    const t0 = performance.now();
    const raf = requestAnimationFrame(() => diag("lesson_visible", { template: lesson.template, animationType: lesson.video ? "video" : "svg", mountMs: Math.round(performance.now() - t0) }));
    return () => cancelAnimationFrame(raf);
  }, [lesson]);

  // Steps follow the narration (checked a few times per second; the animation itself runs in CSS).
  useEffect(() => {
    let raf = 0;
    let lastCheck = 0;
    const tick = (now: number) => {
      if (now - lastCheck > 150) {
        lastCheck = now;
        const p = position();
        if (p) setStep((s) => Math.max(s, stepAt(lesson, p.ms, p.durationMs)));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [lesson, position]);

  useEffect(() => {
    diag("lesson_step", { step, id: lesson.steps[step]?.id });
  }, [step, lesson]);

  const s = lesson.steps[step]!;
  const lastStep = step === lesson.steps.length - 1;
  return (
    <section className={styles.lesson} aria-live="polite" data-lesson={lesson.template} data-step={s.id}>
      <header className={styles.head}>
        <h2 className={styles.title}>{lesson.title}</h2>
        <span className={styles.badge}>{lesson.kind === "lab" ? labels.practical : labels.model}</span>
      </header>
      <div className={styles.stage}>
        {useVideo ? (
          <LessonVideo
            lesson={lesson}
            step={step}
            finishRef={finishRef}
            onFail={videoFailedNow}
          />
        ) : (
          <Animation lesson={lesson} step={step} />
        )}
      </div>
      <div className={styles.captionRow}>
        <span className={styles.stepNo}>{labels.step(step + 1, lesson.steps.length)}</span>
        <Formula text={s.caption} className={styles.caption} />
      </div>
      <ol className={styles.dots} aria-hidden>
        {lesson.steps.map((x, i) => (
          <li key={x.id} className={i <= step ? styles.dotOn : styles.dotOff} />
        ))}
      </ol>
      {lastStep && lesson.equations.length > 0 && (
        <div className={styles.equations}>
          {lesson.equations.map((e) => (
            <Formula key={e} text={e} className={styles.equation} />
          ))}
        </div>
      )}
      {lesson.safety && <p className={styles.safety}>⚠ {lesson.safety}</p>}
      {lastStep && lesson.sources.length > 0 && (
        <p className={styles.source}>
          {labels.source}: {sourceText(lesson.sources)}
        </p>
      )}
    </section>
  );
}
