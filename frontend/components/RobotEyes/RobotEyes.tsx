"use client";

import { useEffect, useId, useRef, type RefObject } from "react";
import type { Robot } from "@/lib/robot";
import type { EyeState } from "@/types/assistant";
import styles from "./RobotEyes.module.css";

/** States in which the eyes follow the live audio level (microphone while listening, voice while speaking). */
const REACTIVE: ReadonlySet<EyeState> = new Set(["listening", "speaking", "wake_detected"]);
/** Calm states: the eyes blink now and then and glance around. */
const CALM: ReadonlySet<EyeState> = new Set(["idle", "completed", "waiting_wake", "speaking"]);

interface Props {
  robot: Robot;
  state: EyeState;
  /** Live 0–1 audio level. */
  levelRef: RefObject<number>;
  label: string;
}

/** Glowing LED lash marks above the outer corner (side -1 = left eye, 1 = right eye). Cara: three short; Mira: two long. */
function Lashes({ robot, side }: { robot: Robot; side: -1 | 1 }) {
  const marks =
    robot === "boy"
      ? [
          [62, -48, 74, -62],
          [48, -60, 56, -76],
          [31, -68, 35, -85],
        ]
      : [
          [58, -52, 78, -70],
          [40, -64, 50, -88],
        ];
  return (
    <g className={styles.lashes}>
      {marks.map(([x1, y1, x2, y2], i) => (
        <path key={i} d={`M${x1! * side} ${y1} Q${((x1! + x2!) / 2 + 4) * side} ${(y1! + y2!) / 2 - 2} ${x2! * side} ${y2}`} />
      ))}
    </g>
  );
}

/** One LED eye, centred at (x, 100): halo, ring, iris with pupil and two glints. A mask ("cheek") rising from
 *  below cuts the eye's lower edge into a curve: the eye smiles. */
function Eye({ x, id, gid, robot, side }: { x: number; id: string; gid: string; robot: Robot; side: -1 | 1 }) {
  return (
    <g transform={`translate(${x}, 100)`}>
      <mask id={`${id}-smile`} maskUnits="userSpaceOnUse" x={-110} y={-110} width={220} height={220}>
        <rect x={-110} y={-110} width={220} height={220} fill="#fff" />
        <ellipse className={styles.cheek} cx={0} cy={112} rx={96} ry={56} fill="#000" />
      </mask>
      <g mask={`url(#${id}-smile)`}>
        <circle className={styles.halo} r={82} fill={`url(#${gid}-halo)`} />
      <Lashes robot={robot} side={side} />
      <g className={styles.lid}>
        <circle className={styles.ringOuter} r={66} />
        <circle className={styles.ring} r={58} />
        <circle className={styles.spinner} r={66} />
        <g className={styles.look}>
          <g className={styles.iris}>
            <circle r={44} fill={`url(#${gid}-iris)`} />
            <circle className={styles.irisRing} r={34} />
            <circle className={styles.pupil} r={robot === "boy" ? 16 : 18} />
            <circle className={styles.glint} cx={-14} cy={-16} r={7} />
            <circle className={styles.glintSmall} cx={12} cy={12} r={3.2} />
          </g>
        </g>
      </g>
      </g>
    </g>
  );
}

/**
 * The robot's two eyes: soft LED eyes in cyan, turquoise and blue. Cara has turquoise solid rings and three short
 * lash marks; Mira sky-blue segmented rings, a segmented iris and two long lash arcs. No face or mouth: the
 * microphone below takes the mouth's place. The audio level drives one CSS variable (--level) per animation frame;
 * blinking and glances are timers that set data attributes, so React never re-renders for them.
 */
export function RobotEyes({ robot, state, levelRef, label }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const id = `eyes-${robot}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const reactive = REACTIVE.has(state);
    let smooth = Number(el.style.getPropertyValue("--level")) || 0;
    let raf = 0;
    const tick = () => {
      const target = reactive ? levelRef.current : 0;
      smooth += (target - smooth) * 0.3;
      el.style.setProperty("--level", smooth.toFixed(3));
      if (reactive || smooth > 0.003) raf = requestAnimationFrame(tick);
      else el.style.setProperty("--level", "0");
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state, levelRef]);

  // Natural blinking (every 2.5–6 s, sometimes twice) and small glances while calm.
  useEffect(() => {
    const el = svgRef.current;
    if (!el || !CALM.has(state)) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const timers: number[] = [];
    const later = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    const blink = () => {
      el.dataset.blink = "1";
      later(140, () => delete el.dataset.blink);
    };
    const scheduleBlink = () =>
      later(2500 + Math.random() * 3500, () => {
        blink();
        if (Math.random() < 0.25) later(300, blink);
        scheduleBlink();
      });
    const scheduleGlance = () =>
      later(1800 + Math.random() * 3200, () => {
        const centre = Math.random() < 0.4 || state === "speaking";
        el.style.setProperty("--lx", centre ? "0px" : `${(Math.random() * 2 - 1) * 9}px`);
        el.style.setProperty("--ly", centre ? "0px" : `${(Math.random() * 2 - 1) * 5}px`);
        scheduleGlance();
      });
    scheduleBlink();
    scheduleGlance();
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      delete el.dataset.blink;
      el.style.setProperty("--lx", "0px");
      el.style.setProperty("--ly", "0px");
    };
  }, [state]);

  return (
    <svg ref={svgRef} viewBox="0 0 440 200" className={styles.eyes} data-state={state} data-robot={robot} role="img" aria-label={label}>
      <defs>
        <radialGradient id={`${id}-iris`} cx="50%" cy="45%" r="55%">
          <stop offset="0%" style={{ stopColor: "var(--e-core)" }} />
          <stop offset="55%" style={{ stopColor: "var(--e-iris)" }} />
          <stop offset="100%" style={{ stopColor: "var(--e-deep)" }} />
        </radialGradient>
        <radialGradient id={`${id}-halo`} cx="50%" cy="50%" r="50%">
          <stop offset="55%" style={{ stopColor: "var(--e-glow)", stopOpacity: 0 }} />
          <stop offset="78%" style={{ stopColor: "var(--e-glow)", stopOpacity: 0.35 }} />
          <stop offset="100%" style={{ stopColor: "var(--e-glow)", stopOpacity: 0 }} />
        </radialGradient>
      </defs>
      <Eye x={112} id={`${id}-l`} gid={id} robot={robot} side={-1} />
      <Eye x={328} id={`${id}-r`} gid={id} robot={robot} side={1} />
    </svg>
  );
}
