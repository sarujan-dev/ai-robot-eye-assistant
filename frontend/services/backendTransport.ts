import { io, type Socket } from "socket.io-client";
import type { Language, ServerEvent, TransportStatus } from "@/types/assistant";
import type { RobotVoice } from "@/lib/robot";
import {
  backendBase,
  clearPairing,
  clearSession,
  consumePairingFragment,
  loadPairing,
  loadSession,
  savePairing,
  saveSession,
  type Pairing,
  type StoredSession,
} from "./pairing";
import { TransportError, type AssistantTransport, type SubmitInput } from "./transport";

const EVENT_NAMES = [
  "voice:accepted",
  "voice:queued",
  "voice:transcribing",
  "voice:thinking",
  "voice:generating-audio",
  "voice:completed",
  "voice:error",
] as const;

const EXT: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/wav": "wav" };

interface StatusBody {
  requestId: string;
  clientKey: string;
  status: string;
  position: number | null;
  transcript: string | null;
  language: Language | null;
  answerText: string | null;
  audioUrl: string | null;
  error: { code: string; message: string; retryable: boolean } | null;
}

/**
 * The real connection to the laptop backend: pairing, session, REST upload and Socket.IO events.
 */
export function createBackendTransport(): AssistantTransport {
  const base = backendBase();
  const listeners = new Set<(e: ServerEvent) => void>();
  const statusListeners = new Set<(s: TransportStatus) => void>();
  /** Requests still in flight: after a reconnect their status is fetched, in case events were missed. */
  const inflight = new Map<string, string>(); // requestId -> clientKey
  let status: TransportStatus = "connecting";
  let session: StoredSession | null = null;
  let socket: Socket | null = null;
  let disposed = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = 2000;
  let loginInFlight: Promise<StoredSession | null> | null = null;
  let lastKickAt = 0;

  const setStatus = (s: TransportStatus) => {
    status = s;
    statusListeners.forEach((l) => l(s));
  };

  const emit = (e: ServerEvent) => {
    if (e.type === "voice:completed" && e.audioUrl) e = { ...e, audioUrl: new URL(e.audioUrl, base).toString() };
    if (e.type === "voice:completed" || e.type === "voice:error") inflight.delete(e.requestId);
    listeners.forEach((l) => l(e));
  };

  async function login(pairing: Pairing): Promise<StoredSession | null> {
    const res = await fetch(`${base}/api/session/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tabletId: pairing.tabletId, secret: pairing.secret }),
    });
    if (res.status === 401 || res.status === 400) {
      clearPairing();
      setStatus("unpaired");
      return null;
    }
    if (!res.ok) throw new TransportError("server_unavailable");
    const body = (await res.json()) as StoredSession;
    saveSession(body);
    return body;
  }

  /** One login at a time, even if several callers notice an expired session together. */
  function relogin(): Promise<StoredSession | null> {
    const pairing = loadPairing();
    if (!pairing) {
      setStatus("unpaired");
      return Promise.resolve(null);
    }
    loginInFlight ??= login(pairing).finally(() => (loginInFlight = null));
    return loginInFlight;
  }

  function openSocket(s: StoredSession) {
    socket?.disconnect();
    const sock = io(base, { auth: { token: s.token }, transports: ["websocket", "polling"], reconnectionDelayMax: 10_000 });
    socket = sock;
    for (const name of EVENT_NAMES) {
      sock.on(name, (data: Omit<ServerEvent, "type">) => {
        // Defence in depth: the server only sends this session's events, but check anyway.
        if (!data || data.sessionId !== session?.sessionId) return;
        emit({ ...data, type: name } as ServerEvent);
      });
    }
    sock.on("connect", () => {
      retryDelay = 2000;
      setStatus("online");
      void resync();
    });
    sock.on("disconnect", (reason) => {
      if (disposed) return;
      setStatus("offline");
      // A server-side disconnect means the session ended (expired, rotated, or a newer login).
      // Log in again, unless this keeps happening (e.g. the same tablet open in two tabs, which
      // would otherwise keep logging each other out). In that case wait for the next user action.
      if (reason === "io server disconnect") {
        const now = Date.now();
        const repeated = now - lastKickAt < 60_000;
        lastKickAt = now;
        session = null;
        if (!repeated) retryTimer = setTimeout(() => void start(true), 1000);
      }
    });
    sock.on("connect_error", (err) => {
      if (disposed) return;
      setStatus("offline");
      if (err.message === "unauthorized") {
        sock.disconnect();
        void start(true);
      }
    });
  }

  async function start(forceLogin = false) {
    if (disposed) return;
    clearTimeout(retryTimer);
    const pairing = consumePairingFragment() ?? loadPairing();
    if (!pairing) return setStatus("unpaired");
    try {
      if (forceLogin) clearSession();
      session = (!forceLogin && loadSession(pairing.tabletId)) || (await relogin());
      if (!session || disposed) return;
      setStatus("connecting");
      openSocket(session);
    } catch {
      setStatus("offline");
      retryTimer = setTimeout(() => void start(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
    }
  }

  /** Replays the current state of in-flight requests (events may have been missed while offline). */
  async function resync() {
    for (const [requestId, clientKey] of [...inflight]) {
      try {
        const res = await authedFetch(`/api/voice/status/${requestId}`);
        if (!res.ok) continue;
        const b = (await res.json()) as StatusBody;
        const ids = { requestId, clientKey, tabletId: session!.tabletId, sessionId: session!.sessionId };
        if (b.status === "completed" && b.answerText && b.language) {
          emit({ ...ids, type: "voice:completed", audioUrl: b.audioUrl, answerText: b.answerText, language: b.language });
        } else if (b.status === "error" && b.error) {
          emit({ ...ids, type: "voice:error", ...b.error });
        } else if (b.status === "transcribing") emit({ ...ids, type: "voice:transcribing" });
        else if (b.status === "thinking" && b.transcript && b.language) emit({ ...ids, type: "voice:thinking", transcript: b.transcript, language: b.language });
        else if (b.status === "generating_audio") emit({ ...ids, type: "voice:generating-audio" });
        else if (b.position) emit({ ...ids, type: "voice:queued", position: b.position });
      } catch {
        /* next reconnect will try again */
      }
    }
  }

  async function authedFetch(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
    if (!session) session = await relogin();
    if (!session) throw new TransportError("unauthorized", false);
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${session.token}` },
    });
    if (res.status === 401 && !retried) {
      session = await relogin();
      if (session) openSocket(session);
      return authedFetch(path, init, true);
    }
    return res;
  }

  void start();

  /** Greeting audio per language, downloaded once per page load and kept as a local blob. */
  const greetings = new Map<string, string>();

  return {
    kind: "backend",
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      listener(status);
      return () => statusListeners.delete(listener);
    },
    async submit({ audio, mimeType, clientKey, language, voice, stopReason, recordedMs }: SubmitInput) {
      const form = new FormData();
      const baseMime = mimeType.split(";")[0]!.trim();
      form.append("language", language);
      if (voice) form.append("voice", voice);
      if (stopReason) form.append("stopReason", stopReason);
      if (recordedMs !== undefined) form.append("recordedMs", String(recordedMs));
      form.append("audio", audio, `recording.${EXT[baseMime] ?? "webm"}`);
      let res: Response;
      try {
        // The same Idempotency-Key on a retry returns the same request, so no duplicates are created.
        res = await authedFetch("/api/voice/submit", { method: "POST", body: form, headers: { "Idempotency-Key": clientKey } });
      } catch (err) {
        if (err instanceof TransportError) throw err;
        throw new TransportError("server_unavailable");
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; retryable?: boolean };
        throw new TransportError(body.error ?? "upload_failed", body.retryable ?? res.status >= 500);
      }
      const body = (await res.json()) as { requestId: string };
      inflight.set(body.requestId, clientKey);
      return { requestId: body.requestId };
    },
    async greeting(language: Language, voice?: RobotVoice) {
      const key = `${language}:${voice ?? ""}`;
      const hit = greetings.get(key);
      if (hit) return hit;
      try {
        const res = await authedFetch(`/api/greeting/${language}${voice ? `?voice=${voice}` : ""}`);
        if (!res.ok) return null;
        const url = URL.createObjectURL(await res.blob());
        greetings.set(key, url);
        return url;
      } catch {
        return null; // the robot still greets in text and listens
      }
    },
    async pair(tabletId: string, secret: string) {
      const pairing = { tabletId: tabletId.trim(), secret: secret.trim() };
      const s = await login(pairing);
      if (!s) throw new TransportError("invalid_credentials", false);
      savePairing(pairing);
      session = s;
      openSocket(s);
    },
    unpair() {
      clearTimeout(retryTimer);
      socket?.disconnect();
      socket = null;
      session = null;
      clearSession();
      clearPairing();
      setStatus("unpaired");
    },
    dispose() {
      disposed = true;
      clearTimeout(retryTimer);
      socket?.disconnect();
      greetings.forEach((u) => URL.revokeObjectURL(u));
      greetings.clear();
      listeners.clear();
      statusListeners.clear();
    },
  };
}
