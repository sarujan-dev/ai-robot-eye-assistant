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
    "min-h-12 w-full rounded-xl border border-cyan-400/30 bg-slate-950/70 px-4 text-base text-slate-100 outline-none focus:border-cyan-300";

  return (
    <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-cyan-400/25 bg-slate-900/70 p-5 backdrop-blur">
      <h2 className="text-lg font-medium text-cyan-100">{labels.title}</h2>
      <p className="text-sm text-slate-400">{labels.help}</p>
      <label className="flex flex-col gap-1 text-sm text-slate-300">
        {labels.tabletId}
        <input className={field} value={tabletId} onChange={(e) => setTabletId(e.target.value)} placeholder="tablet-1" autoCapitalize="none" autoCorrect="off" required />
      </label>
      <label className="flex flex-col gap-1 text-sm text-slate-300">
        {labels.code}
        <input className={field} value={code} onChange={(e) => setCode(e.target.value)} type="password" autoComplete="off" required />
      </label>
      {failed && (
        <p role="alert" className="text-sm text-rose-300">
          {labels.failed}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="min-h-12 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 font-medium text-slate-950 disabled:opacity-50"
      >
        {labels.submit}
      </button>
    </form>
  );
}
