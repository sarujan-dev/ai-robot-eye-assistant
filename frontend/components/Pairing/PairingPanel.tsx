"use client";

import { useState, type FormEvent } from "react";

interface Labels {
  title: string;
  help: string;
  tabletId: string;
  code: string;
  submit: string;
  failed: string;
}

/** Shown only when this tablet has no valid pairing. Normally the operator's pairing link fills this in. */
export function PairingPanel({ onPair, labels }: { onPair: (tabletId: string, secret: string) => Promise<void>; labels: Labels }) {
  const [tabletId, setTabletId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFailed(false);
    try {
      await onPair(tabletId, code);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const field =
    "min-h-12 w-full rounded-2xl border border-outline-variant bg-surface-container-lowest px-4 font-body text-base text-on-surface outline-none transition-colors focus:border-boy-glow";

  return (
    <form onSubmit={submit} className="flex w-full max-w-md flex-col gap-4 rounded-[32px] border border-boy-accent/40 bg-surface-container p-8 shadow-xl">
      <h2 className="font-headline text-2xl font-semibold text-on-surface">{labels.title}</h2>
      <p className="font-body text-sm text-on-surface-variant">{labels.help}</p>
      <label className="flex flex-col gap-1.5 font-label text-xs tracking-[0.5px] text-on-surface-variant">
        {labels.tabletId}
        <input className={field} value={tabletId} onChange={(e) => setTabletId(e.target.value)} placeholder="tablet-1" autoCapitalize="none" autoCorrect="off" required />
      </label>
      <label className="flex flex-col gap-1.5 font-label text-xs tracking-[0.5px] text-on-surface-variant">
        {labels.code}
        <input className={field} value={code} onChange={(e) => setCode(e.target.value)} type="password" autoComplete="off" required />
      </label>
      {failed && (
        <p role="alert" className="font-body text-sm text-error">
          {labels.failed}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="mt-1 min-h-14 rounded-2xl bg-primary-container font-label text-[15px] font-semibold tracking-[0.25px] text-on-primary-container transition-transform duration-[180ms] ease-out hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
      >
        {labels.submit}
      </button>
    </form>
  );
}
