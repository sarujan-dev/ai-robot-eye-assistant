import type { Server } from "socket.io";
import type { EventTarget, VoiceEvent } from "../services/types.js";

export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/** Sends voice events to exactly one session's room. There is no broadcast path. */
export interface Notifier {
  send(target: EventTarget, event: VoiceEvent): void;
  closeSession(sessionId: string): void;
}

export class SocketNotifier implements Notifier {
  constructor(private readonly io: Server) {}

  send(target: EventTarget, event: VoiceEvent): void {
    const { type, ...payload } = event;
    this.io.to(sessionRoom(target.sessionId)).emit(type, { ...payload, ...target });
  }

  closeSession(sessionId: string): void {
    this.io.in(sessionRoom(sessionId)).disconnectSockets(true);
  }
}
