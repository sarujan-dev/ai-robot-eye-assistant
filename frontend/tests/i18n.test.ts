import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dictionaries } from "@/lib/i18n";

/** Every error code the backend can send, read from its source, so a new code without a translation fails here. */
function backendErrorCodes(): string[] {
  const codes = new Set<string>();
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) {
        if (f !== "generated") walk(p);
      } else if (p.endsWith(".ts")) {
        const src = readFileSync(p, "utf8");
        for (const m of src.matchAll(/PipelineError\(\s*"([a-z_]+)"/g)) codes.add(m[1]!);
        for (const m of src.matchAll(/(?:^|\s)code = "([a-z_]+)"/g)) codes.add(m[1]!);
        for (const m of src.matchAll(/new AppError\(\s*\d+,\s*"([a-z_]+)"/g)) codes.add(m[1]!);
      }
    }
  };
  walk(join(__dirname, "../../backend/src"));
  // Speech-recognition codes that come from the AI service and are passed through by name.
  for (const c of ["no_speech", "audio_too_short", "audio_too_long", "unreadable_audio", "empty_audio"]) codes.add(c);
  return [...codes].sort();
}

describe("error translations", () => {
  const codes = backendErrorCodes();

  it("finds the backend's codes", () => {
    expect(codes).toEqual(expect.arrayContaining(["llm_timeout", "stt_unavailable", "tts_failed", "not_ready"]));
  });

  it.each(["en", "ta", "si"] as const)("every pipeline error code is translated in %s", (lang) => {
    const pipeline = codes.filter((c) => /^(stt|llm|tts|audio|no_speech|not_ready|timeout|input|internal|unreadable|empty)/.test(c));
    const missing = pipeline.filter((c) => !dictionaries[lang].errors[c]);
    expect(missing).toEqual([]);
  });
});

describe("hands-free text", () => {
  it.each(["en", "ta", "si"] as const)("%s has every state, wake-mode hint and wake error", (lang) => {
    const d = dictionaries[lang];
    for (const s of ["inactive", "starting", "waiting_wake", "wake_detected", "paused"] as const) expect(d.states[s]).toBeTruthy();
    for (const h of ["sayWake", "enable", "enableNote", "resume", "micWake", "micRecording"] as const) expect(d.hints[h]).toBeTruthy();
    for (const c of ["kws_unavailable", "kws_failed", "mic_lost", "paused_hidden", "no_question"]) expect(d.errors[c]).toBeTruthy();
  });

  it("uses the owner's greeting texts, identical to the backend's", async () => {
    const { readFileSync } = await import("node:fs");
    const backend = readFileSync(join(__dirname, "../../backend/src/services/greetingService.ts"), "utf8");
    for (const lang of ["en", "ta", "si"] as const) expect(backend).toContain(`"${dictionaries[lang].greeting}"`);
    expect(dictionaries.ta.greeting).toBe("வணக்கம்! நான் உங்களுக்கு எப்படி உதவலாம்?");
    expect(dictionaries.si.greeting).toBe("ආයුබෝවන්! මම ඔබට උදව් කරන්නේ කෙසේද?");
  });

  it("fills in the wake phrase", async () => {
    const { withWake } = await import("@/lib/i18n");
    expect(withWake(dictionaries.en.states.waiting_wake)).toBe("Say “Hey Robot”");
  });
});
