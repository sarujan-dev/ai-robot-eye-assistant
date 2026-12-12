import { mkdir, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { randomToken } from "./crypto.js";

export interface SniffedAudio {
  mime: string;
  ext: string;
}

/**
 * Identifies audio by its magic bytes. The declared Content-Type is not trusted.
 * Accepts what tablet browsers' MediaRecorder produces (WebM, Ogg, MP4/AAC) plus WAV.
 */
export function sniffAudio(buf: Buffer): SniffedAudio | null {
  if (buf.length < 12) return null;
  if (buf.readUInt32BE(0) === 0x1a45dfa3) return { mime: "audio/webm", ext: ".webm" };
  if (buf.toString("ascii", 0, 4) === "OggS") return { mime: "audio/ogg", ext: ".ogg" };
  if (buf.toString("ascii", 4, 8) === "ftyp") return { mime: "audio/mp4", ext: ".m4a" };
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") return { mime: "audio/wav", ext: ".wav" };
  return null;
}

/** Temporary audio files with random names, owner-only permissions, and no path input from clients. */
export class AudioStore {
  readonly root: string;

  constructor(dir: string) {
    this.root = resolve(dir);
  }

  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
  }

  async save(data: Buffer, ext: string): Promise<string> {
    const name = `${randomToken(18)}${ext}`;
    await writeFile(join(this.root, name), data, { mode: 0o600, flag: "wx" });
    return name;
  }

  /** Absolute path for a stored file. Rejects anything that escapes the storage directory. */
  resolvePath(storagePath: string): string {
    const full = resolve(this.root, storagePath);
    const rel = relative(this.root, full);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("invalid storage path");
    return full;
  }

  async remove(storagePath: string): Promise<void> {
    await rm(this.resolvePath(storagePath), { force: true });
  }
}
