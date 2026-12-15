"use client";

import type { Robot } from "@/lib/robot";
import { ArrowForwardIcon, LogoutIcon } from "../Icons";
import { RobotEyes } from "../RobotEyes/RobotEyes";

interface Labels {
  appName: string;
  chooseTitle: string;
  chooseSubtitle: string;
  boy: string;
  girl: string;
  boyTagline: string;
  girlTagline: string;
  select: string;
  chooseFooter: string;
  signOut: string;
}

const still = { current: 0 };

/** Card art: the robot's own LED eyes, calm (Cara first, Mira second). */
function CardEyes({ robot }: { robot: Robot }) {
  return (
    <div aria-hidden className="h-[calc(min(260px,calc(var(--app-w)*0.22),calc(var(--app-h)*0.3))/2.2)] w-[min(260px,calc(var(--app-w)*0.22),calc(var(--app-h)*0.3))]">
      <RobotEyes robot={robot} state="idle" levelRef={still} label="" />
    </div>
  );
}

/** "Choose Your Robot Assistant": picks the character (look + voice) for this device. */
export function RobotSelect({ labels, onSelect, onSignOut }: { labels: Labels; onSelect: (robot: Robot) => void; onSignOut: () => void }) {
  const card = (robot: Robot) => {
    const boy = robot === "boy";
    return (
      <article
        key={robot}
        className={`flex min-h-0 flex-col items-center justify-between gap-[clamp(12px,calc(var(--app-h)*0.025),24px)] rounded-[32px] border bg-surface-container p-[clamp(16px,3dvh,32px)] shadow-xl transition-transform duration-[180ms] ease-out hover:scale-[1.01] ${
          boy ? "border-boy-accent/40" : "border-girl-accent/40"
        }`}
      >
        <button
          type="button"
          onClick={() => onSelect(robot)}
          aria-label={`${boy ? labels.boy : labels.girl}: ${labels.select}`}
          className={`flex w-full items-center justify-center rounded-[24px] border bg-surface-container-lowest py-[clamp(8px,calc(var(--app-h)*0.025),24px)] ${boy ? "border-boy-accent/25" : "border-girl-accent/25"}`}
        >
          <CardEyes robot={robot} />
        </button>
        <div className="flex flex-col gap-1 text-center">
          <h2 className="font-headline text-[clamp(24px,calc(var(--app-h)*0.04),32px)] leading-tight font-semibold tracking-[-0.25px] text-on-surface">{boy ? labels.boy : labels.girl}</h2>
          <p className="font-body text-base text-on-surface-variant">{boy ? labels.boyTagline : labels.girlTagline}</p>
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
    <main className="flex h-(--app-h) w-(--app-w) flex-col justify-between gap-[clamp(8px,calc(var(--app-h)*0.02),24px)] overflow-hidden bg-background p-[clamp(16px,calc(var(--app-w)*0.03),32px)] text-on-surface">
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
        <h1 className="font-display text-[clamp(28px,calc(var(--app-h)*0.055),44px)] leading-tight font-bold tracking-[-0.5px] text-balance text-on-surface">{labels.chooseTitle}</h1>
        <p className="font-body text-base text-on-surface-variant">{labels.chooseSubtitle}</p>
      </section>

      <section className="mx-auto grid min-h-0 w-full max-w-5xl grid-cols-2 items-stretch gap-[clamp(16px,calc(var(--app-w)*0.03),32px)]">
        {card("boy")}
        {card("girl")}
      </section>

      <footer className="text-center">
        <span className="font-label text-xs tracking-[0.5px] text-outline">{labels.chooseFooter}</span>
      </footer>
    </main>
  );
}
