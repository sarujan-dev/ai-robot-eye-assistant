import { formulaRuns } from "@/lib/lesson";

/** A formula or equation with proper subscripts (H2O → H₂O) in HTML. */
export function Formula({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className}>
      {formulaRuns(text).map((r, i) => (r.sub ? <sub key={i}>{r.t}</sub> : <span key={i}>{r.t}</span>))}
    </span>
  );
}

/** The same inside SVG: subscripts are smaller and shifted down. */
export function SvgFormula({ text, x, y, size = 18, anchor = "middle", className }: { text: string; x: number; y: number; size?: number; anchor?: "start" | "middle" | "end"; className?: string }) {
  const runs = formulaRuns(text);
  return (
    <text x={x} y={y} fontSize={size} textAnchor={anchor} className={className}>
      {runs.map((r, i) => {
        const before = i > 0 && runs[i - 1]!.sub;
        const dy = r.sub && !before ? size * 0.3 : !r.sub && before ? -size * 0.3 : 0;
        return (
          <tspan key={i} dy={dy || undefined} fontSize={r.sub ? size * 0.7 : undefined}>
            {r.t}
          </tspan>
        );
      })}
    </text>
  );
}
