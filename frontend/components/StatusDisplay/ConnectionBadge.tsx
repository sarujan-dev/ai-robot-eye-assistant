import type { TransportStatus } from "@/types/assistant";

const DOT: Record<TransportStatus, string> = {
  online: "bg-emerald-400",
  connecting: "bg-amber-300 animate-pulse motion-reduce:animate-none",
  offline: "bg-error",
  unpaired: "bg-outline",
  simulation: "bg-girl-glow",
};

/** Connection state pill (Stitch style). */
export function ConnectionBadge({ status, label }: { status: TransportStatus; label: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 rounded-full border border-outline-variant bg-surface-container px-4 py-1.5 text-on-surface-variant">
      <span aria-hidden className={`size-2 rounded-full ${DOT[status]}`} />
      <span className="font-label text-xs tracking-[0.5px]">{label}</span>
    </span>
  );
}
