import type { Db } from "../database/client.js";
import { AppError } from "../middleware/errors.js";
import { randomToken, safeEqual, sha256 } from "./crypto.js";
import type { SessionContext } from "./types.js";

export interface CreatedSession {
  context: SessionContext;
  token: string;
  expiresAt: Date;
  /** Sessions of the same tablet that were ended by this login (their sockets must be closed). */
  endedSessionIds: string[];
}

/**
 * Tablet sessions. A tablet has at most one active session: logging in again ends the previous one,
 * so a leaked old token stops working and conversations never overlap.
 */
export class SessionService {
  /** Wrong pairing codes per tablet since the server started. At MAX_FAILURES that tablet's pairing is locked
   *  (tablets already paired keep working); restarting the server unlocks it. Guards the short 6-digit codes. */
  static readonly MAX_FAILURES = 10;
  private readonly failures = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly ttlHours: number,
  ) {}

  async create(label: string, secret: string): Promise<CreatedSession> {
    if ((this.failures.get(label) ?? 0) >= SessionService.MAX_FAILURES) {
      throw new AppError(429, "pairing_locked", "Pairing for this tablet is locked after too many wrong codes. Ask the operator.");
    }
    const tablet = await this.db.tablet.findUnique({ where: { label } });
    // Same error for unknown tablet, wrong secret and disabled tablet: reveals nothing to a guesser.
    // A dummy comparison keeps timing similar when the tablet does not exist.
    const valid = safeEqual(sha256(secret), tablet?.secretHash ?? sha256(`missing:${randomToken(8)}`));
    if (!tablet || !valid || !tablet.enabled) {
      if (tablet && !valid) this.failures.set(label, (this.failures.get(label) ?? 0) + 1);
      throw new AppError(401, "invalid_credentials", "This tablet is not paired with the server.");
    }

    this.failures.delete(label);
    const now = new Date();
    const previous = await this.db.session.findMany({ where: { tabletId: tablet.id, endedAt: null }, select: { id: true } });
    const token = randomToken();
    const expiresAt = new Date(now.getTime() + this.ttlHours * 3600_000);

    const session = await this.db.$transaction(async (tx) => {
      await tx.session.updateMany({ where: { tabletId: tablet.id, endedAt: null }, data: { endedAt: now } });
      await tx.tablet.update({ where: { id: tablet.id }, data: { lastSeenAt: now } });
      return tx.session.create({ data: { tabletId: tablet.id, tokenHash: sha256(token), expiresAt } });
    });

    return {
      context: { sessionId: session.id, tabletId: tablet.label, tabletDbId: tablet.id },
      token,
      expiresAt,
      endedSessionIds: previous.map((p) => p.id),
    };
  }

  /** Resolves a bearer token to its session, or null if unknown, ended, expired or the tablet is disabled. */
  async authenticate(token: string | undefined | null): Promise<SessionContext | null> {
    if (!token || token.length > 128) return null;
    const session = await this.db.session.findUnique({ where: { tokenHash: sha256(token) }, include: { tablet: true } });
    if (!session || session.endedAt || session.expiresAt <= new Date() || !session.tablet.enabled) return null;
    return { sessionId: session.id, tabletId: session.tablet.label, tabletDbId: session.tablet.id };
  }

  async end(sessionId: string): Promise<void> {
    await this.db.session.updateMany({ where: { id: sessionId, endedAt: null }, data: { endedAt: new Date() } });
  }

  countActive(): Promise<number> {
    return this.db.session.count({ where: { endedAt: null, expiresAt: { gt: new Date() } } });
  }
}
