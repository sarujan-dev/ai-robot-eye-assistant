import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/** 256-bit random token, URL-safe. Used for tablet secrets and session tokens. */
/** A random 6-digit pairing code, e.g. "048213" (leading zeros kept). */
export function randomCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/**
 * SHA-256 hex digest. Enough for high-entropy random secrets (not for human passwords),
 * so only hashes are stored and a database leak does not reveal usable credentials.
 */
export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Short-lived signed URLs for audio. <audio> elements cannot send Authorization headers,
 * so the URL itself carries a signature that is bound to the audio ID, session and expiry.
 */
export class UrlSigner {
  constructor(private readonly secret: string) {}

  sign(audioId: string, sessionId: string, expiresAtSec: number): string {
    return createHmac("sha256", this.secret).update(`${audioId}.${sessionId}.${expiresAtSec}`).digest("base64url");
  }

  verify(audioId: string, sessionId: string, expiresAtSec: number, signature: string, nowSec = Date.now() / 1000): boolean {
    if (!Number.isFinite(expiresAtSec) || expiresAtSec < nowSec) return false;
    return safeEqual(this.sign(audioId, sessionId, expiresAtSec), signature);
  }
}
