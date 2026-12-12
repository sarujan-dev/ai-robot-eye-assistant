import type { Db } from "../database/client.js";
import { randomToken, sha256 } from "./crypto.js";

const LABEL = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Tablet registration, used by the admin CLI (src/cli/tablet.ts). The pairing secret is shown once. */
export class TabletService {
  constructor(private readonly db: Db) {}

  async register(label: string): Promise<{ label: string; secret: string }> {
    if (!LABEL.test(label)) throw new Error("Label must be lowercase letters, digits and dashes (max 32), e.g. tablet-1");
    const secret = randomToken();
    await this.db.tablet.create({ data: { label, secretHash: sha256(secret) } });
    return { label, secret };
  }

  /** Issues a new secret and ends the tablet's sessions. The old secret stops working immediately. */
  async rotate(label: string): Promise<{ label: string; secret: string }> {
    const secret = randomToken();
    const tablet = await this.db.tablet.update({ where: { label }, data: { secretHash: sha256(secret) } });
    await this.db.session.updateMany({ where: { tabletId: tablet.id, endedAt: null }, data: { endedAt: new Date() } });
    return { label, secret };
  }

  async setEnabled(label: string, enabled: boolean): Promise<void> {
    const tablet = await this.db.tablet.update({ where: { label }, data: { enabled } });
    if (!enabled) {
      await this.db.session.updateMany({ where: { tabletId: tablet.id, endedAt: null }, data: { endedAt: new Date() } });
    }
  }

  list() {
    return this.db.tablet.findMany({
      orderBy: { label: "asc" },
      select: { label: true, enabled: true, createdAt: true, lastSeenAt: true },
    });
  }
}
