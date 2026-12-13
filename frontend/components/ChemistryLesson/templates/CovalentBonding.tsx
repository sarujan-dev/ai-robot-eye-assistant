import type { CSSProperties } from "react";
import { MOLECULES, lonePairAngles, type Molecule } from "@/lib/molecules";
import type { Lesson } from "@/types/assistant";
import { SvgFormula } from "../Formula";
import styles from "../LessonView.module.css";

const S = 84; // pixels per bond length: close enough that the outer shells overlap once bonded
const CX = 320;
const CY = 185;

function Electron({ x, y, cross, style }: { x: number; y: number; cross: boolean; style?: CSSProperties }) {
  return (
    <g className={styles.move} style={{ transform: `translate(${x}px, ${y}px)`, ...style }}>
      {cross ? <path d="M-4 -4 L4 4 M4 -4 L-4 4" className={styles.cross} /> : <circle r={4} className={styles.dot} />}
    </g>
  );
}

/**
 * Covalent bonding, dot-and-cross model: the first (central) atom's electrons are dots, the others' crosses. Steps:
 * atoms (apart, outer electrons) → approach (shells overlap) → share (bonding pairs between the atoms) → bonds
 * (each shared pair drawn as a line) → molecule (name and formula). A flat sketch, not the 3D shape.
 */
export function CovalentBonding({ step, lesson }: { step: number; lesson: Lesson }) {
  const m: Molecule = MOLECULES[lesson.molecule?.formula ?? lesson.params.molecule ?? "H2O"] ?? MOLECULES.H2O!;
  const apart = step === 0 ? 2.2 : 1;
  const pos = m.atoms.map((a) => ({ x: CX + a.x * S * apart, y: CY + a.y * S * apart }));
  const shell = (el: string) => (el === "H" ? 38 : 48);
  const shared = step >= 2;
  const lines = step >= 3;
  const els: React.ReactNode[] = [];

  m.atoms.forEach((a, i) => {
    const p = pos[i]!;
    const cross = i !== 0;
    // lone pairs stay with their atom
    lonePairAngles(m, i).forEach((ang, k) => {
      const r = shell(a.el);
      const px = Math.cos(ang + Math.PI / 2) * 5;
      const py = Math.sin(ang + Math.PI / 2) * 5;
      for (const sgn of [1, -1]) els.push(<Electron key={`lp${i}-${k}-${sgn}`} x={p.x + Math.cos(ang) * r + sgn * px} y={p.y + Math.sin(ang) * r + sgn * py} cross={cross} />);
    });
  });
  m.bonds.forEach((b, j) => {
    const A = pos[b.a]!;
    const B = pos[b.b]!;
    const ang = Math.atan2(B.y - A.y, B.x - A.x);
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    for (let k = 0; k < b.order; k++) {
      const off = (k - (b.order - 1) / 2) * 14; // pairs side by side across the bond
      const spread = (k - (b.order - 1) / 2) * 0.35; // before sharing: around each atom's shell
      const mx = (A.x + B.x) / 2 - uy * off;
      const my = (A.y + B.y) / 2 + ux * off;
      const fade = lines ? { opacity: 0 } : undefined;
      // Before sharing, each atom's bonding electron sits just inside its own shell, so dots and crosses stay
      // apart where the shells overlap.
      const ra = shell(m.atoms[b.a]!.el) * 0.72;
      const rb = shell(m.atoms[b.b]!.el) * 0.72;
      const ea = shared ? { x: mx - ux * 5, y: my - uy * 5 } : { x: A.x + Math.cos(ang + spread) * ra, y: A.y + Math.sin(ang + spread) * ra };
      const eb = shared ? { x: mx + ux * 5, y: my + uy * 5 } : { x: B.x - Math.cos(ang - spread) * rb, y: B.y - Math.sin(ang - spread) * rb };
      els.push(<Electron key={`b${j}-${k}-a`} {...ea} cross={b.a !== 0} style={fade} />);
      els.push(<Electron key={`b${j}-${k}-b`} {...eb} cross={b.b !== 0} style={fade} />);
    }
  });

  return (
    <svg viewBox="0 0 640 400" className={styles.svg} role="img" aria-label={`Covalent bonding in ${m.name}`}>
      {/* bonds as lines (one per shared pair) */}
      {m.bonds.map((b, j) => {
        const A = pos[b.a]!;
        const B = pos[b.b]!;
        const ang = Math.atan2(B.y - A.y, B.x - A.x);
        return Array.from({ length: b.order }, (_, k) => {
          const off = (k - (b.order - 1) / 2) * 10;
          const dx = -Math.sin(ang) * off;
          const dy = Math.cos(ang) * off;
          return <line key={`l${j}-${k}`} x1={A.x + dx} y1={A.y + dy} x2={B.x + dx} y2={B.y + dy} className={styles.bond} style={{ opacity: lines ? 1 : 0 }} />;
        });
      })}
      {/* outer shells and atoms */}
      {m.atoms.map((a, i) => (
        <g key={`a${i}`} className={styles.move} style={{ transform: `translate(${pos[i]!.x}px, ${pos[i]!.y}px)` }}>
          <circle r={shell(a.el)} className={styles.shell} style={{ opacity: lines ? 0.15 : 0.6 }} />
          <circle r={a.el === "H" ? 20 : 26} className={i === 0 ? styles.atomA : styles.atomB} />
          <text y={7} textAnchor="middle" className={styles.atomText}>{a.el}</text>
        </g>
      ))}
      {els}
      <text x={20} y={30} className={styles.tiny}>
        ● electrons from {m.atoms[0]!.el}{"   "}× electrons from {[...new Set(m.atoms.slice(1).map((x) => x.el))].join(", ")}
      </text>
      {step >= 4 && (
        <g className={styles.fadeIn}>
          <SvgFormula text={`${m.formula}: ${m.name}`} x={320} y={370} size={22} className={styles.eqText} />
          <text x={320} y={392} textAnchor="middle" className={styles.tiny}>every atom has a full outer shell (H: 2 electrons, the others: 8)</text>
        </g>
      )}
    </svg>
  );
}
