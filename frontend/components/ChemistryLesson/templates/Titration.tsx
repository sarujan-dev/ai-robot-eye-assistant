import type { Lesson } from "@/types/assistant";
import { SvgFormula } from "../Formula";
import styles from "../LessonView.module.css";

const COLOURS: Record<string, { acid: string; end: string; acidName: string; endName: string }> = {
  phenolphthalein: { acid: "rgba(220,235,255,0.18)", end: "#f47bb6", acidName: "colourless", endName: "pink" },
  methyl_orange: { acid: "#e0483c", end: "#f39a34", acidName: "red", endName: "orange" },
};

/**
 * Acid–base titration (simplified school practical): burette of NaOH(aq) over a conical flask of acid plus
 * indicator. Steps: setup → add_base (drops, swirling, burette level falls) → neutralise (H⁺ + OH⁻ → H2O inset,
 * pH marker rises) → endpoint (indicator colour changes) → result (volume used, equation).
 */
export function Titration({ step, lesson }: { step: number; lesson: Lesson }) {
  const acid = lesson.params.acid === "H2SO4" ? "H2SO4" : "HCl";
  const ind = COLOURS[lesson.params.indicator ?? ""] ?? COLOURS.phenolphthalein!;
  const end = step >= 3;
  const level = step === 0 ? 1 : step <= 2 ? 0.72 : 0.64; // burette liquid remaining (fraction)
  const ph = step === 0 ? 0.08 : step === 1 ? 0.14 : step === 2 ? 0.25 : 0.5; // marker: 0 = pH 0, 0.5 = pH 7
  return (
    <svg viewBox="0 0 640 400" className={styles.svg} role="img" aria-label="Titration apparatus">
      {/* stand */}
      <rect x={150} y={20} width={8} height={360} className={styles.stand} />
      <rect x={110} y={376} width={260} height={10} rx={3} className={styles.stand} />
      <rect x={154} y={120} width={150} height={6} className={styles.stand} />
      {/* burette */}
      <rect x={302} y={20} width={28} height={232} rx={4} className={styles.glass} />
      <rect x={305} y={30 + 218 * (1 - level)} width={22} height={218 * level} className={styles.alkali} style={{ transition: "all 1.2s ease" }} />
      {Array.from({ length: 10 }, (_, i) => (
        <line key={i} x1={302} x2={312} y1={36 + i * 21} y2={36 + i * 21} className={styles.tick} />
      ))}
      <rect x={298} y={252} width={36} height={8} rx={2} className={styles.stand} />
      <rect x={313} y={260} width={6} height={22} className={styles.glass} />
      <text x={344} y={40} className={styles.label}>Burette:</text>
      <SvgFormula text="NaOH(aq)" x={344} y={62} size={16} anchor="start" className={styles.labelText} />
      {/* drops */}
      {step >= 1 && step <= 3 && <circle cx={316} cy={290} r={4} className={`${styles.alkali} ${styles.drop}`} />}
      {/* flask (swirls while alkali is added) */}
      <g className={step >= 1 && step <= 2 ? styles.swirl : undefined}>
        <path d="M300 296 V318 L238 378 H394 L332 318 V296" className={styles.glass} />
        <path d="M262 354 L242 375 H390 L370 354 Z" style={{ fill: end ? ind.end : ind.acid, transition: "fill 0.8s ease" }} className={styles.flaskLiquid} />
      </g>
      <text x={420} y={340} className={styles.label}>Flask:</text>
      <SvgFormula text={`${acid}(aq) + indicator`} x={420} y={362} size={16} anchor="start" className={styles.labelText} />
      <text x={420} y={384} className={styles.tiny}>colour: {end ? ind.endName : ind.acidName}</text>
      {/* pH scale */}
      <defs>
        <linearGradient id="ph-scale" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#e5413a" />
          <stop offset="0.5" stopColor="#3cb371" />
          <stop offset="1" stopColor="#6a4bc4" />
        </linearGradient>
      </defs>
      <rect x={590} y={40} width={16} height={240} rx={8} fill="url(#ph-scale)" />
      <text x={584} y={50} textAnchor="end" className={styles.tiny}>pH 0</text>
      <text x={584} y={164} textAnchor="end" className={styles.tiny}>7</text>
      <text x={584} y={280} textAnchor="end" className={styles.tiny}>14</text>
      <path d="M612 0 l12 -7 v14 z" className={styles.marker} style={{ transform: `translateY(${40 + 240 * ph}px)`, transition: "transform 1.2s ease" }} />
      {/* ions combining (neutralise step) */}
      {step === 2 && (
        <g className={styles.fadeIn}>
          <circle cx={470} cy={150} r={70} className={styles.inset} />
          <g className={styles.ionLeft}>
            <circle cx={430} cy={150} r={16} className={styles.ionH} />
            <text x={430} y={155} textAnchor="middle" className={styles.ionText}>H⁺</text>
          </g>
          <g className={styles.ionRight}>
            <circle cx={510} cy={150} r={20} className={styles.ionOH} />
            <text x={510} y={155} textAnchor="middle" className={styles.ionText}>OH⁻</text>
          </g>
          <SvgFormula text="→ H2O" x={470} y={205} size={16} className={`${styles.labelText} ${styles.late}`} />
        </g>
      )}
      {step >= 4 && (
        <g className={styles.fadeIn}>
          <text x={344} y={120} className={styles.label}>Volume used =</text>
          <text x={344} y={140} className={styles.tiny}>final reading − first reading</text>
        </g>
      )}
    </svg>
  );
}
