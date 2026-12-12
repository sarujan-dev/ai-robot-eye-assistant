/**
 * One shared AudioContext for the recorder and player analysers.
 * Browsers (iOS Safari especially) only allow audio to start after a user gesture,
 * so `unlockAudio()` is called from the microphone tap handler.
 */
let ctx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new Ctor();
  }
  return ctx;
}

export async function unlockAudio(): Promise<void> {
  const c = getAudioContext();
  if (c.state === "suspended") await c.resume();
}
