"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { EyeState } from "@/types/assistant";
import styles from "./RobotFace.module.css";

/** States in which the face follows the live audio level (microphone while listening, voice while speaking). */
const REACTIVE: ReadonlySet<EyeState> = new Set(["listening", "speaking", "wake_detected"]);
/** Mouth bar heights relative to the level: the middle moves most, like a voice meter. */
const BARS = [0.45, 0.7, 0.9, 1, 0.9, 0.7, 0.45];

interface Props {
  state: EyeState;
  /** Live 0–1 audio level. */
  levelRef: RefObject<number>;
  label: string;
}

function Eye({ cx }: { cx: number }) {
  return (
    <g className={styles.eye} style={{ transformOrigin: `${cx}px 170px` }}>
      <circle className={styles.eyeRing} cx={cx} cy={170} r={44} />
      <circle className={styles.eyeLoading} cx={cx} cy={170} r={44} />
      <g className={styles.iris}>
        <circle cx={cx} cy={170} r={31} fill="url(#rf-iris)" />
        <circle className={styles.pupil} cx={cx} cy={170} r={12} />
        <circle className={styles.glint} cx={cx - 10} cy={160} r={5} />
      </g>
      <path className={styles.eyeX} d={`M${cx - 18} 152 L${cx + 18} 188 M${cx + 18} 152 L${cx - 18} 188`} />
    </g>
  );
}

/**
 * The robot face: two eyes and one mouth. Every visual state comes from `state` (a data attribute styled in CSS);
 * the audio level drives one CSS variable (--level) per animation frame, without React re-renders.
 */
export function RobotFace({ state, levelRef, label }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);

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
    <svg ref={svgRef} viewBox="0 0 400 400" className={styles.face} data-state={state} role="img" aria-label={label}>
      <defs>
        <radialGradient id="rf-glow">
          <stop offset="0" style={{ stopColor: "var(--face-primary)", stopOpacity: 0.35 }} />
          <stop offset="0.6" style={{ stopColor: "var(--face-secondary)", stopOpacity: 0.1 }} />
          <stop offset="1" style={{ stopColor: "var(--face-secondary)", stopOpacity: 0 }} />
        </radialGradient>
        <radialGradient id="rf-iris">
          <stop offset="0" style={{ stopColor: "var(--face-core)" }} />
          <stop offset="0.5" style={{ stopColor: "var(--face-primary)" }} />
          <stop offset="1" style={{ stopColor: "var(--face-deep)" }} />
        </radialGradient>
        <linearGradient id="rf-head" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#0f1f3a" />
          <stop offset="1" stopColor="#050b18" />
        </linearGradient>
        <linearGradient id="rf-scan" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" style={{ stopColor: "var(--face-primary)", stopOpacity: 0 }} />
          <stop offset="0.5" style={{ stopColor: "var(--face-core)", stopOpacity: 0.9 }} />
          <stop offset="1" style={{ stopColor: "var(--face-primary)", stopOpacity: 0 }} />
        </linearGradient>
        <clipPath id="rf-visor">
          <rect x={62} y={110} width={276} height={120} rx={56} />
        </clipPath>
      </defs>

      <circle className={styles.glow} cx={200} cy={210} r={195} fill="url(#rf-glow)" />

      {/* antenna */}
      <line className={styles.antenna} x1={200} y1={58} x2={200} y2={22} />
      <circle className={styles.bulb} cx={200} cy={18} r={9} />

      {/* head */}
      <rect className={styles.ear} x={22} y={160} width={22} height={70} rx={10} />
      <rect className={styles.ear} x={356} y={160} width={22} height={70} rx={10} />
      <rect className={styles.head} x={40} y={58} width={320} height={300} rx={78} fill="url(#rf-head)" />
      <rect className={styles.visor} x={62} y={110} width={276} height={120} rx={56} />

      {/* brows: tilt for thinking / error */}
      <line className={`${styles.brow} ${styles.browLeft}`} x1={112} y1={112} x2={168} y2={112} />
      <line className={`${styles.brow} ${styles.browRight}`} x1={232} y1={112} x2={288} y2={112} />

      <g className={styles.eyes}>
        <Eye cx={140} />
        <Eye cx={260} />
      </g>

      <g clipPath="url(#rf-visor)">
        <rect className={styles.scan} x={62} y={110} width={60} height={120} fill="url(#rf-scan)" />
      </g>

      {/* mouth: one of these shapes is visible, per state */}
      <g className={styles.mouth}>
        <path className={styles.mouthNeutral} d="M150 292 Q200 302 250 292" />
        <path className={styles.mouthSmile} d="M140 284 Q200 326 260 284" />
        <path className={styles.mouthFrown} d="M150 306 Q200 280 250 306" />
        <ellipse className={styles.mouthListen} cx={200} cy={294} rx={20} ry={14} />
        <g className={styles.mouthThink}>
          <circle cx={178} cy={294} r={5} />
          <circle cx={200} cy={294} r={5} />
          <circle cx={222} cy={294} r={5} />
        </g>
        <g className={styles.mouthBars}>
          {BARS.map((k, i) => (
            <rect
              key={i}
              className={styles.bar}
              x={155 + i * 13}
              y={272}
              width={8}
              height={44}
              rx={4}
              style={{ ["--k" as string]: k, transformOrigin: `${159 + i * 13}px 294px` }}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
