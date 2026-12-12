"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { Robot } from "@/lib/robot";
import type { EyeState } from "@/types/assistant";
import styles from "./RobotEyes.module.css";

/** States in which the eyes follow the live audio level (microphone while listening, voice while speaking). */
const REACTIVE: ReadonlySet<EyeState> = new Set(["listening", "speaking", "wake_detected"]);

interface Props {
  robot: Robot;
  state: EyeState;
  /** Live 0–1 audio level. */
  levelRef: RefObject<number>;
  label: string;
}

/** One mechanical optical-lens eye, geometry from the Stitch design (centred at 0,0, radius 78). */
function Eye({ x, id }: { x: number; id: string }) {
  return (
    <g transform={`translate(${x}, 95)`}>
      <rect className={styles.mount} x={-86} y={-12} width={14} height={24} rx={4} />
      <rect className={styles.mount} x={72} y={-12} width={14} height={24} rx={4} />
      <circle className={styles.chassis} r={78} fill={`url(#${id}-metal)`} />
      <circle className={styles.dashed} r={70} />
      <circle className={styles.breath} r={64} fill={`url(#${id}-outer)`} />
      <circle className={styles.ring} r={56} />
      <circle className={styles.well} r={50} />
      <circle className={styles.aperture} r={42} />
      <g className={styles.iris}>
        <circle className={styles.breath} r={36} fill={`url(#${id}-iris)`} />
        <circle className={styles.irisRing} r={24} />
        <circle className={styles.irisHi} r={24} />
        <circle className={styles.pupil} r={14} />
      </g>
      <path className={styles.errorX} d="M-9 -9 L9 9 M9 -9 L-9 9" />
      <path className={styles.reflection} d="M-38 -22 A44 44 0 0 1 18 -40 L8 -20 A24 24 0 0 0 -22 -10 Z" />
      <circle className={styles.glint} cx={-12} cy={-12} r={4} />
    </g>
  );
}

/**
 * The robot's two eyes (no face, no mouth: the microphone below replaces the mouth, as in the Stitch design).
 * Look and motion come from `state` and `robot` through data attributes; the audio level drives one CSS
 * variable (--level) per animation frame without React re-renders.
 */
export function RobotEyes({ robot, state, levelRef, label }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const id = `eyes-${robot}`;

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

  return (
    <svg ref={svgRef} viewBox="0 0 440 190" className={styles.eyes} data-state={state} data-robot={robot} role="img" aria-label={label}>
      <defs>
        <radialGradient id={`${id}-iris`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" style={{ stopColor: "#070B14" }} />
          <stop offset="48%" style={{ stopColor: "var(--e-iris-mid)" }} />
          <stop offset="72%" style={{ stopColor: "var(--e-ring)", stopOpacity: 0.65 }} />
          <stop offset="100%" style={{ stopColor: "#070B14", stopOpacity: 0 }} />
        </radialGradient>
        <radialGradient id={`${id}-outer`} cx="50%" cy="50%" r="50%">
          <stop offset="68%" style={{ stopColor: "#070B14", stopOpacity: 0 }} />
          <stop offset="84%" style={{ stopColor: "var(--e-ring)", stopOpacity: 0.55 }} />
          <stop offset="100%" style={{ stopColor: "#070B14", stopOpacity: 0 }} />
        </radialGradient>
        <linearGradient id={`${id}-metal`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#4A5568" />
          <stop offset="50%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>
      </defs>
      <Eye x={115} id={id} />
      <Eye x={325} id={id} />
    </svg>
  );
}
