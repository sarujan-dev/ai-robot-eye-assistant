import type { TransportStatus } from "@/types/assistant";

const DOT: Record<TransportStatus, string> = {
  online: "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]",
  connecting: "bg-amber-300 animate-pulse",
  offline: "bg-rose-400",
  unpaired: "bg-slate-400",
  simulation: "bg-fuchsia-400 shadow-[0_0_10px_rgba(232,121,249,0.8)]",
};

export function ConnectionBadge({ status, label }: { status: TransportStatus; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-slate-700/70 bg-slate-900/60 px-3 py-1 text-xs text-slate-300">
      <span aria-hidden className={`size-2 rounded-full ${DOT[status]}`} />
      {label}
    </span>
  );
}
