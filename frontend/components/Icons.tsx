/**
 * Inline icons matching the Stitch design's Material Symbols (mic, arrow_back, logout, …). Drawn as SVG so the app
 * needs no icon font from the internet (tablets may be offline, and the page's security policy blocks it).
 */
type P = { className?: string };
const base = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const MicIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <rect x="9" y="2.5" width="6" height="11.5" rx="3" fill="currentColor" stroke="none" />
    <path d="M5.5 10.5a6.5 6.5 0 0 0 13 0M12 17v4M8.5 21h7" />
  </svg>
);
export const MicOffIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M9 9v1.5a3 3 0 0 0 5.1 2.1M15 10V5.5a3 3 0 0 0-5.7-1.3M5.5 10.5a6.5 6.5 0 0 0 10.9 4.8M18.5 10.5a6.5 6.5 0 0 1-.4 2.2M12 17v4M8.5 21h7M3 3l18 18" />
  </svg>
);
export const ArrowBackIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M20 12H4M10 6l-6 6 6 6" />
  </svg>
);
export const ArrowForwardIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M4 12h16M14 6l6 6-6 6" />
  </svg>
);
export const LogoutIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M9 16l-4-4 4-4M5 12h11" />
  </svg>
);
export const TranslateIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M4 5h9M8.5 3v2M11 5c-1 4-3.5 7-7 9M6 9c1.2 2.2 3 3.8 5.5 4.8M13 21l4-9 4 9M14.5 18h5" />
  </svg>
);
export const StopCircleIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <circle cx="12" cy="12" r="9" />
    <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
  </svg>
);
export const VolumeUpIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
  </svg>
);
export const VolumeOffIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
    <path d="m22 9-6 6M16 9l6 6" />
  </svg>
);
export const RefreshIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
  </svg>
);
export const ReplayIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" />
  </svg>
);
export const GraphicEqIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" />
  </svg>
);
export const ErrorIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v5.5M12 16.5v.01" />
  </svg>
);
export const SpinnerIcon = ({ className }: P) => (
  <svg {...base} className={`animate-spin motion-reduce:animate-none ${className ?? ""}`}>
    <path d="M12 3a9 9 0 1 0 9 9" />
  </svg>
);
export const ScreenRotationIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <rect x="8.5" y="4" width="7" height="12" rx="1.5" transform="rotate(-45 12 10)" />
    <path d="M3 13a9 9 0 0 0 6.5 8l-1.3-2.4M21 11a9 9 0 0 0-6.5-8l1.3 2.4" />
  </svg>
);
