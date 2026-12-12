"use client";

import { languageNames } from "@/lib/i18n";
import { LANGUAGES, type Language, type LanguageChoice } from "@/types/assistant";

interface Props {
  value: LanguageChoice;
  onChange: (value: LanguageChoice) => void;
  detected: Language | null;
  autoLabel: string;
  detectedLabel: string;
  disabled?: boolean;
}

export function LanguageSelector({ value, onChange, detected, autoLabel, detectedLabel, disabled }: Props) {
  const options: { id: LanguageChoice; label: string; lang?: Language }[] = [
    { id: "auto", label: autoLabel },
    ...LANGUAGES.map((l) => ({ id: l, label: languageNames[l], lang: l })),
  ];
  return (
    <div className="flex flex-col items-end gap-1">
      <div role="radiogroup" aria-label="Language" className="flex rounded-full border border-cyan-400/25 bg-slate-950/60 p-1 backdrop-blur">
        {options.map((o) => {
          const selected = value === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={selected}
              lang={o.lang}
              disabled={disabled}
              onClick={() => onChange(o.id)}
              className={`min-h-11 rounded-full px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:opacity-50 sm:px-4 sm:text-base ${
                selected ? "bg-cyan-400/20 text-cyan-100 shadow-[inset_0_0_0_1px_rgba(103,232,249,0.6)]" : "text-slate-300 hover:text-cyan-100"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {value === "auto" && detected && (
        <p className="pr-2 text-xs text-slate-400">
          {detectedLabel}: <span lang={detected} className="text-cyan-200">{languageNames[detected]}</span>
        </p>
      )}
    </div>
  );
}
