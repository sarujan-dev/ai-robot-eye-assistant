"use client";

import type { Robot } from "@/lib/robot";
import { ArrowForwardIcon, LogoutIcon } from "../Icons";

interface Labels {
  appName: string;
  chooseTitle: string;
  chooseSubtitle: string;
  boy: string;
  girl: string;
  tagline: string;
  select: string;
  chooseFooter: string;
  signOut: string;
}

/** Boy Robot card art (Stitch "Choose Your Robot Assistant"). */
function BoyArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-auto w-[min(224px,18vw,26dvh)]" aria-hidden>
      <defs>
        <radialGradient id="card-boy-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#00E5FF" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#00E5FF" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="120" cy="95" r="88" fill="url(#card-boy-glow)" />
      <rect x="22" y="68" width="16" height="54" rx="8" fill="#182034" stroke="#0EA5E9" strokeWidth="2" />
      <rect x="202" y="68" width="16" height="54" rx="8" fill="#182034" stroke="#0EA5E9" strokeWidth="2" />
      <path d="M52 46 L72 28 L168 28 L188 46 L194 128 L172 158 L68 158 L46 128 Z" fill="#121828" stroke="#00E5FF" strokeWidth="2.5" />
      <rect x="102" y="36" width="36" height="4" rx="2" fill="#0EA5E9" />
      <rect x="62" y="54" width="116" height="84" rx="18" fill="#070B14" stroke="#0EA5E9" strokeOpacity="0.45" strokeWidth="1.5" />
      <g className="card-blink">
        <rect x="78" y="74" width="28" height="30" rx="9" fill="#00E5FF" />
        <rect x="85" y="80" width="8" height="8" rx="3" fill="#C3F5FF" />
      </g>
      <g className="card-blink">
        <rect x="134" y="74" width="28" height="30" rx="9" fill="#00E5FF" />
        <rect x="141" y="80" width="8" height="8" rx="3" fill="#C3F5FF" />
      </g>
      <g>
        <rect x="92" y="120" width="8" height="6" rx="3" fill="#38BDF8" className="card-mouth" />
        <rect x="104" y="118" width="8" height="10" rx="3" fill="#00E5FF" className="card-mouth" />
        <rect x="116" y="117" width="8" height="12" rx="3" fill="#C3F5FF" className="card-mouth" />
        <rect x="128" y="118" width="8" height="10" rx="3" fill="#00E5FF" className="card-mouth" />
        <rect x="140" y="120" width="8" height="6" rx="3" fill="#38BDF8" className="card-mouth" />
      </g>
    </svg>
  );
}

/** Girl Robot card art (Stitch "Choose Your Robot Assistant"). */
function GirlArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-auto w-[min(224px,18vw,26dvh)]" aria-hidden>
      <defs>
        <radialGradient id="card-girl-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#F472B6" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#C084FC" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="120" cy="95" r="88" fill="url(#card-girl-glow)" />
      <path d="M36 74 C24 82, 24 112, 38 122 L48 114 L48 80 Z" fill="#182034" stroke="#C084FC" strokeWidth="2" />
      <path d="M204 74 C216 82, 216 112, 202 122 L192 114 L192 80 Z" fill="#182034" stroke="#C084FC" strokeWidth="2" />
      <path d="M48 92 C48 44, 80 26, 120 26 C160 26, 192 44, 192 92 C192 138, 158 160, 120 160 C82 160, 48 138, 48 92 Z" fill="#121828" stroke="#C084FC" strokeWidth="2.5" />
      <path d="M88 38 Q120 28 152 38" fill="none" stroke="#F472B6" strokeWidth="3" strokeLinecap="round" />
      <rect x="64" y="54" width="112" height="86" rx="40" fill="#070B14" stroke="#F472B6" strokeOpacity="0.45" strokeWidth="1.5" />
      <g className="card-blink-late">
        <ellipse cx="93" cy="88" rx="14" ry="15" fill="#C084FC" />
        <circle cx="93" cy="88" r="7" fill="#FFE6EE" />
        <circle cx="96" cy="85" r="2.5" fill="#F472B6" />
      </g>
      <g className="card-blink-late">
        <ellipse cx="147" cy="88" rx="14" ry="15" fill="#C084FC" />
        <circle cx="147" cy="88" r="7" fill="#FFE6EE" />
        <circle cx="150" cy="85" r="2.5" fill="#F472B6" />
      </g>
      <path d="M98 122 Q120 132 142 122" fill="none" stroke="#F472B6" strokeWidth="4" strokeLinecap="round" className="card-mouth" />
    </svg>
  );
}

/** "Choose Your Robot Assistant": picks the character (look + voice) for this device. */
export function RobotSelect({ labels, onSelect, onSignOut }: { labels: Labels; onSelect: (robot: Robot) => void; onSignOut: () => void }) {
  const card = (robot: Robot) => {
    const boy = robot === "boy";
    return (
      <article
        key={robot}
        className={`flex min-h-0 flex-col items-center justify-between gap-[clamp(12px,2.5dvh,24px)] rounded-[32px] border bg-surface-container p-[clamp(16px,3dvh,32px)] shadow-xl transition-transform duration-[180ms] ease-out hover:scale-[1.01] ${
          boy ? "border-boy-accent/40" : "border-girl-accent/40"
        }`}
      >
        <button
          type="button"
          onClick={() => onSelect(robot)}
          aria-label={`${boy ? labels.boy : labels.girl}: ${labels.select}`}
          className={`flex w-full items-center justify-center rounded-[24px] border bg-surface-container-lowest py-[clamp(8px,2.5dvh,24px)] ${boy ? "border-boy-accent/25" : "border-girl-accent/25"}`}
        >
          {boy ? <BoyArt /> : <GirlArt />}
        </button>
        <div className="flex flex-col gap-1 text-center">
          <h2 className="font-headline text-[clamp(24px,4dvh,32px)] leading-tight font-semibold tracking-[-0.25px] text-on-surface">{boy ? labels.boy : labels.girl}</h2>
          <p className="font-body text-base text-on-surface-variant">{labels.tagline}</p>
        </div>
        <button
          type="button"
          onClick={() => onSelect(robot)}
          data-robot-select={robot}
          className={`inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl px-6 font-label text-[15px] font-semibold tracking-[0.25px] transition-transform duration-[180ms] ease-out hover:scale-[1.02] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-4 ${
            boy
              ? "bg-primary-container text-on-primary-container focus-visible:outline-primary"
              : "border border-girl-accent/40 bg-secondary-container text-on-secondary-container focus-visible:outline-secondary"
          }`}
        >
          {labels.select}
          <ArrowForwardIcon className="size-5" />
        </button>
      </article>
    );
  };

  return (
    <main className="flex h-dvh flex-col justify-between gap-[clamp(8px,2dvh,24px)] overflow-hidden bg-background p-[clamp(16px,3vw,32px)] text-on-surface">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span aria-hidden className="size-2.5 rounded-full bg-primary-container" />
          <span className="font-label text-xs tracking-[0.5px] text-on-surface-variant">{labels.appName}</span>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-outline-variant bg-surface-container px-4 text-on-surface-variant transition-colors duration-[180ms] hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
        >
          <LogoutIcon className="size-4" />
          <span className="font-label text-xs tracking-[0.5px]">{labels.signOut}</span>
        </button>
      </header>

      <section className="flex flex-col items-center gap-1 text-center">
        <h1 className="font-display text-[clamp(28px,5.5dvh,44px)] leading-tight font-bold tracking-[-0.5px] text-balance text-on-surface">{labels.chooseTitle}</h1>
        <p className="font-body text-base text-on-surface-variant">{labels.chooseSubtitle}</p>
      </section>

      <section className="mx-auto grid min-h-0 w-full max-w-5xl grid-cols-2 items-stretch gap-[clamp(16px,3vw,32px)]">
        {card("boy")}
        {card("girl")}
      </section>

      <footer className="text-center">
        <span className="font-label text-xs tracking-[0.5px] text-outline">{labels.chooseFooter}</span>
      </footer>
    </main>
  );
}
