import { SvgFormula } from "../Formula";
import styles from "../LessonView.module.css";

/**
 * Electrolysis of water (conceptual): battery, wires, two electrodes in water with a little electrolyte. Steps:
 * apparatus → power_on (electrons flow) → cathode (H2 bubbles) → anode (O2 bubbles, half as many) → ratio (gas
 * collected 2 : 1 by volume) → equation. Cathode is joined to the battery's negative terminal (short thick plate).
 */
export function ElectrolysisWater({ step }: { step: number }) {
  const on = step >= 1;
  const h2 = step >= 2;
  const o2 = step >= 3;
  const tubes = step >= 4;
  const bubble = (x: number, i: number, n: number, key: string) => (
    <circle key={key} className={styles.bubble} cx={x + ((i * 7) % 14) - 7} cy={318} r={3 + (i % 3)} style={{ animationDelay: `${(i * 1.6) / n}s` }} />
  );
  return (
    <svg viewBox="0 0 640 400" className={styles.svg} role="img" aria-label="Electrolysis of water apparatus">
      {/* wires */}
      <path d="M306 52 H200 V170" className={`${styles.wire} ${on ? styles.live : ""}`} />
      <path d="M440 170 V52 H334" className={`${styles.wire} ${on ? styles.live : ""}`} />
      {/* battery: short thick plate = negative, long thin plate = positive */}
      <rect x={306} y={36} width={8} height={32} className={styles.batteryNeg} />
      <rect x={328} y={24} width={4} height={56} className={styles.batteryPos} />
      <text x={292} y={30} className={styles.small}>−</text>
      <text x={340} y={22} className={styles.small}>+</text>
      <text x={320} y={100} textAnchor="middle" className={styles.small}>{on ? "Battery on" : "Battery off"}</text>
      {on && (
        <g className={styles.electrons}>
          {[0, 1, 2].map((i) => (
            <circle key={`a${i}`} r={4} className={styles.electron}>
              <animateMotion dur="2.4s" begin={`${i * 0.8}s`} repeatCount="indefinite" path="M306 52 H200 V170" />
            </circle>
          ))}
          {[0, 1, 2].map((i) => (
            <circle key={`b${i}`} r={4} className={styles.electron}>
              <animateMotion dur="2.4s" begin={`${i * 0.8}s`} repeatCount="indefinite" path="M440 170 V52 H334" />
            </circle>
          ))}
          <text x={250} y={44} textAnchor="middle" className={styles.tiny}>← electrons</text>
          <text x={390} y={44} textAnchor="middle" className={styles.tiny}>← electrons</text>
        </g>
      )}
      {/* beaker and water */}
      <rect x={124} y={196} width={392} height={168} className={styles.water} />
      <path d="M120 150 V368 H520 V150" className={styles.glass} />
      {/* collection tubes (inverted, open at the bottom) */}
      {tubes && (
        <g>
          <rect x={178} y={150} width={44} height={170} rx={6} className={styles.tube} />
          <rect x={418} y={150} width={44} height={170} rx={6} className={styles.tube} />
          <rect x={180} y={152} width={40} height={84} className={`${styles.gas} ${styles.grow}`} />
          <rect x={420} y={152} width={40} height={42} className={`${styles.gas} ${styles.grow}`} />
          <text x={150} y={186} textAnchor="end" className={styles.label}>2 volumes</text>
          <text x={490} y={176} className={styles.label}>1 volume</text>
        </g>
      )}
      {/* electrodes */}
      <rect x={192} y={170} width={16} height={160} rx={2} className={styles.electrode} />
      <rect x={432} y={170} width={16} height={160} rx={2} className={styles.electrode} />
      <text x={200} y={390} textAnchor="middle" className={styles.label}>Cathode (−)</text>
      <text x={440} y={390} textAnchor="middle" className={styles.label}>Anode (+)</text>
      {h2 && <g>{Array.from({ length: 10 }, (_, i) => bubble(200, i, 10, `h${i}`))}</g>}
      {o2 && <g>{Array.from({ length: 5 }, (_, i) => bubble(440, i, 5, `o${i}`))}</g>}
      {h2 && <SvgFormula text="H2" x={250} y={250} size={22} className={styles.gasLabel} />}
      {o2 && <SvgFormula text="O2" x={392} y={250} size={22} className={styles.gasLabel} />}
      {step >= 5 && (
        <g className={styles.fadeIn}>
          <rect x={228} y={296} width={184} height={40} rx={20} className={styles.eqBox} />
          <SvgFormula text="2H2O → 2H2 + O2" x={320} y={322} size={19} className={styles.eqText} />
        </g>
      )}
      <text x={320} y={226} textAnchor="middle" className={styles.tiny}>water + a little electrolyte</text>
    </svg>
  );
}
