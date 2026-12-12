"use client";

/**
 * DEVELOPMENT ONLY. Loaded via next/dynamic behind NODE_ENV === "development", and shown only with ?sim.
 * - Chooses the simulator scenario (success / queued / error).
 * - Can force any eye state for visual review. `?state=<name>` forces one on load (used for screenshots).
 * - "Synthetic level" drives the eye's audio level with a sine wave when no real audio is present.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import type { AssistantAction, AssistantModel } from "@/lib/assistantMachine";
import { getSimScenario, setSimScenario, type SimScenario } from "@/services/dev/simulatedTransport";
import type { EyeState } from "@/types/assistant";

const STATES: EyeState[] = ["inactive", "starting", "waiting_wake", "wake_detected", "paused", "idle", "listening", "uploading", "transcribing", "thinking", "generating_audio", "speaking", "completed", "error"];

const PATCHES: Partial<Record<EyeState, Partial<AssistantModel>>> = {
  uploading: { queuePosition: 2 },
  thinking: { transcript: "[SIMULATED] What is the weather today?", detectedLanguage: "en", answer: null },
  speaking: { transcript: "[SIMULATED] What is the weather today?", answer: "[SIMULATED] This is a test response.", audioUrl: "sim" },
  error: { error: { code: "server_unavailable", message: "", retryable: true } },
};

export default function DevPanel({ dispatch, levelRef }: { dispatch: (a: AssistantAction) => void; levelRef: RefObject<number> }) {
  const [open, setOpen] = useState(false);
  const [scenario, setScenario] = useState<SimScenario>(getSimScenario());
  const [synthetic, setSynthetic] = useState(false);
  const raf = useRef(0);

  // ?state=thinking forces a state on load (for screenshots)
  useEffect(() => {
    const forced = new URLSearchParams(window.location.search).get("state") as EyeState | null;
    if (forced && STATES.includes(forced)) {
      dispatch({ type: "dev_force", eye: forced, patch: PATCHES[forced] });
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time init from URL, dev only
      if (forced === "listening" || forced === "speaking") setSynthetic(true);
    }
  }, [dispatch]);

  useEffect(() => {
    if (!synthetic) return;
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      levelRef.current = Math.max(0, 0.45 + 0.35 * Math.sin(t * 7) + 0.2 * Math.sin(t * 2.3));
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf.current);
      levelRef.current = 0;
    };
  }, [synthetic, levelRef]);

  return (
    <div className="fixed right-3 bottom-3 z-50 flex flex-col items-end max-w-[calc(100vw-1.5rem)] text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="rounded-full border border-fuchsia-400/60 bg-fuchsia-950/80 px-3 py-1.5 font-mono text-fuchsia-200"
      >
        DEV SIMULATION {open ? "▾" : "▸"}
      </button>
      {open && (
        <div className="mt-2 flex w-72 flex-col gap-3 rounded-xl border border-fuchsia-400/40 bg-slate-950/95 p-3 font-mono text-slate-200">
          <p className="text-fuchsia-300">Development only. Simulated events, no AI.</p>
          <label className="flex items-center justify-between gap-2">
            Scenario
            <select
              value={scenario}
              onChange={(e) => {
                const s = e.target.value as SimScenario;
                setSimScenario(s);
                setScenario(s);
              }}
              className="rounded bg-slate-800 px-2 py-1"
            >
              <option value="success">success</option>
              <option value="queued">queued</option>
              <option value="error">error</option>
            </select>
          </label>
          <div>
            <p className="mb-1 text-slate-400">Force state (visual only)</p>
            <div className="flex flex-wrap gap-1">
              {STATES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => dispatch({ type: "dev_force", eye: s, patch: PATCHES[s] })}
                  className="rounded bg-slate-800 px-2 py-1 hover:bg-fuchsia-900"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={synthetic} onChange={(e) => setSynthetic(e.target.checked)} />
            Synthetic audio level
          </label>
        </div>
      )}
    </div>
  );
}
