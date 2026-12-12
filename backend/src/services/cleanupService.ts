import type { Logger } from "pino";
import type { Db } from "../database/client.js";
import type { AudioStore } from "./audioStore.js";

/** Deletes expired temporary audio files (retention: AUDIO_RETENTION_MINUTES). */
export class CleanupService {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly db: Db,
    private readonly store: AudioStore,
    private readonly log: Logger,
  ) {}

  async sweep(now = new Date()): Promise<number> {
    const expired = await this.db.audioFile.findMany({
      where: { expiresAt: { lte: now }, deletedAt: null },
      select: { id: true, storagePath: true },
      take: 500,
    });
    for (const f of expired) {
      try {
        await this.store.remove(f.storagePath);
        await this.db.audioFile.update({ where: { id: f.id }, data: { deletedAt: now } });
      } catch (err) {
        this.log.warn({ err, audioId: f.id }, "could not delete expired audio");
      }
    }
    if (expired.length) this.log.info({ count: expired.length }, "expired audio deleted");
    return expired.length;
  }

  start(intervalMs = 60_000): void {
    this.timer = setInterval(() => void this.sweep().catch((err) => this.log.error({ err }, "cleanup failed")), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
