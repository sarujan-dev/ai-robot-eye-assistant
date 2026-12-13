/**
 * Covalent molecules the lesson can draw (same list as chemistry/visual_learning/templates.py MOLECULES).
 * Positions are a flat 2D sketch (units of one bond length), not 3D shapes; electron counts follow the
 * dot-and-cross model and are checked by tests/molecules.test.ts (every atom ends with a full outer shell).
 */
export interface MolAtom {
  el: string;
  x: number;
  y: number;
  /** Outer-shell (valence) electrons of the free atom. */
  valence: number;
}
export interface MolBond {
  a: number;
  b: number;
  order: 1 | 2 | 3;
}
export interface Molecule {
  formula: string;
  name: string;
  atoms: MolAtom[];
  bonds: MolBond[];
}

const VALENCE: Record<string, number> = { H: 1, C: 4, N: 5, O: 6, Cl: 7 };
const a = (el: string, x: number, y: number): MolAtom => ({ el, x, y, valence: VALENCE[el]! });

export const MOLECULES: Record<string, Molecule> = {
  H2: { formula: "H2", name: "hydrogen", atoms: [a("H", -0.5, 0), a("H", 0.5, 0)], bonds: [{ a: 0, b: 1, order: 1 }] },
  Cl2: { formula: "Cl2", name: "chlorine", atoms: [a("Cl", -0.5, 0), a("Cl", 0.5, 0)], bonds: [{ a: 0, b: 1, order: 1 }] },
  HCl: { formula: "HCl", name: "hydrogen chloride", atoms: [a("H", -0.5, 0), a("Cl", 0.5, 0)], bonds: [{ a: 0, b: 1, order: 1 }] },
  H2O: { formula: "H2O", name: "water", atoms: [a("O", 0, -0.25), a("H", -0.8, 0.35), a("H", 0.8, 0.35)], bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }] },
  NH3: {
    formula: "NH3",
    name: "ammonia",
    atoms: [a("N", 0, -0.1), a("H", -0.95, 0.25), a("H", 0.95, 0.25), a("H", 0, 0.9)],
    bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }, { a: 0, b: 3, order: 1 }],
  },
  CH4: {
    formula: "CH4",
    name: "methane",
    atoms: [a("C", 0, 0), a("H", -1, 0), a("H", 1, 0), a("H", 0, -1), a("H", 0, 1)],
    bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }, { a: 0, b: 3, order: 1 }, { a: 0, b: 4, order: 1 }],
  },
  O2: { formula: "O2", name: "oxygen", atoms: [a("O", -0.5, 0), a("O", 0.5, 0)], bonds: [{ a: 0, b: 1, order: 2 }] },
  // The central atom comes first: its electrons are the dots, every other atom's the crosses.
  CO2: { formula: "CO2", name: "carbon dioxide", atoms: [a("C", 0, 0), a("O", -1, 0), a("O", 1, 0)], bonds: [{ a: 0, b: 1, order: 2 }, { a: 0, b: 2, order: 2 }] },
};

/** Bonding electrons an atom gives (sum of its bond orders) and the lone pairs it keeps. */
export function electronsOf(m: Molecule, i: number): { bonding: number; lonePairs: number } {
  const bonding = m.bonds.filter((b) => b.a === i || b.b === i).reduce((s, b) => s + b.order, 0);
  return { bonding, lonePairs: (m.atoms[i]!.valence - bonding) / 2 };
}

/** Electrons around an atom once bonded: its lone pairs plus both electrons of every shared pair. */
export function shellCount(m: Molecule, i: number): number {
  const { bonding, lonePairs } = electronsOf(m, i);
  return lonePairs * 2 + bonding * 2;
}

/** Directions (radians) for an atom's lone pairs: the free directions furthest from its bonds. */
export function lonePairAngles(m: Molecule, i: number): number[] {
  const me = m.atoms[i]!;
  const bondDirs = m.bonds
    .filter((b) => b.a === i || b.b === i)
    .map((b) => {
      const o = m.atoms[b.a === i ? b.b : b.a]!;
      return Math.atan2(o.y - me.y, o.x - me.x);
    });
  const n = electronsOf(m, i).lonePairs;
  const chosen: number[] = [];
  const diff = (x: number, y: number) => Math.abs(Math.atan2(Math.sin(x - y), Math.cos(x - y)));
  for (let k = 0; k < n; k++) {
    let best = 0;
    let bestScore = -1;
    for (let c = 0; c < 24; c++) {
      const ang = -Math.PI / 2 + (c * Math.PI) / 12;
      const score = Math.min(...[...bondDirs, ...chosen].map((d) => diff(ang, d)), Math.PI);
      if (score > bestScore + 1e-9) {
        best = ang;
        bestScore = score;
      }
    }
    chosen.push(best);
  }
  return chosen;
}
