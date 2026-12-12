import type { Db } from "../database/client.js";
import type { Language } from "./types.js";

export interface ConversationTurn {
  role: "user" | "assistant";
  text: string;
  language: Language;
}

/**
 * Conversation history, always scoped to one session. There is deliberately no method that
 * reads across sessions, so one tablet's history can never leak into another tablet's prompt.
 */
export class ConversationService {
  constructor(private readonly db: Db) {}

  async append(sessionId: string, turn: ConversationTurn, requestId?: string): Promise<void> {
    await this.db.conversationMessage.create({
      data: { sessionId, role: turn.role, text: turn.text, language: turn.language, requestId: requestId ?? null },
    });
  }

  /** The most recent `maxTurns` user+assistant pairs, oldest first. */
  async history(sessionId: string, maxTurns: number): Promise<ConversationTurn[]> {
    if (maxTurns <= 0) return [];
    const rows = await this.db.conversationMessage.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: maxTurns * 2,
      select: { role: true, text: true, language: true },
    });
    return rows.reverse().map((r) => ({ role: r.role as ConversationTurn["role"], text: r.text, language: r.language as Language }));
  }
}
