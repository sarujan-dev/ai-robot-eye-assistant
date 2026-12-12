import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env.js";
import { AudioStore, sniffAudio } from "../src/services/audioStore.js";
import { UrlSigner } from "../src/services/crypto.js";

describe("sniffAudio", () => {
  const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc(16)]);
  it("recognises the formats tablets record", () => {
    expect(sniffAudio(pad(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])))?.mime).toBe("audio/webm");
    expect(sniffAudio(pad(Buffer.from("OggS")))?.mime).toBe("audio/ogg");
    expect(sniffAudio(pad(Buffer.from("\0\0\0\x20ftypM4A ")))?.mime).toBe("audio/mp4");
    expect(sniffAudio(pad(Buffer.from("RIFF\0\0\0\0WAVE")))?.mime).toBe("audio/wav");
  });
  it("rejects everything else", () => {
    expect(sniffAudio(pad(Buffer.from("<html>")))).toBeNull();
    expect(sniffAudio(Buffer.from([0x1a]))).toBeNull();
  });
});

describe("AudioStore", () => {
  it("refuses paths that escape the storage directory", () => {
    const store = new AudioStore("/tmp/robot-eye-store");
    expect(() => store.resolvePath("../../etc/passwd")).toThrow();
    expect(() => store.resolvePath("/etc/passwd")).toThrow();
    expect(store.resolvePath("abc.webm")).toBe("/tmp/robot-eye-store/abc.webm");
  });
});

describe("UrlSigner", () => {
  const signer = new UrlSigner("k".repeat(32));
  const exp = Math.floor(Date.now() / 1000) + 60;
  it("verifies only the exact audio, session and expiry", () => {
    const sig = signer.sign("a1", "s1", exp);
    expect(signer.verify("a1", "s1", exp, sig)).toBe(true);
    expect(signer.verify("a2", "s1", exp, sig)).toBe(false);
    expect(signer.verify("a1", "s2", exp, sig)).toBe(false);
    expect(signer.verify("a1", "s1", exp + 1, sig)).toBe(false);
  });
  it("rejects expired signatures", () => {
    const past = Math.floor(Date.now() / 1000) - 1;
    expect(signer.verify("a1", "s1", past, signer.sign("a1", "s1", past))).toBe(false);
  });
});

describe("config", () => {
  it("rejects invalid values and names only the key", () => {
    expect(() => loadEnv({ PORT: "not-a-port" } as NodeJS.ProcessEnv)).toThrow(/PORT/);
  });
});
