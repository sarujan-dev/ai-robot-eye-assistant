"use client";

import { languageNames } from "@/lib/i18n";
import { LANGUAGES, type Language, type LanguageChoice } from "@/types/assistant";
import { TranslateIcon } from "../Icons";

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
      <div role="radiogroup" aria-label="Language" className="flex items-center rounded-full border border-outline-variant bg-surface-container p-1 text-on-surface-variant">
        <TranslateIcon className="mx-2 size-4 shrink-0" />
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
              className={`min-h-11 rounded-full px-3 font-body text-sm transition-colors duration-[180ms] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--r-text,#c3f5ff) disabled:opacity-50 sm:px-4 ${
                selected ? "bg-(--r-accent,#0ea5e9)/20 text-on-surface shadow-[inset_0_0_0_1px_var(--r-accent,#0ea5e9)]" : "hover:text-on-surface"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {value === "auto" && detected && (
        <p className="short-hide pr-2 font-body text-xs text-on-surface-variant">
          {detectedLabel}: <span lang={detected} className="text-(--r-text,#c3f5ff)">{languageNames[detected]}</span>
        </p>
      )}
    </div>
  );
}
