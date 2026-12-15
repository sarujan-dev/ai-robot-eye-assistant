/**
 * Tablet credentials on the device.
 * - Pairing (tablet ID + secret) lives in localStorage, so it survives reboots.
 * - The session token lives in sessionStorage and is replaced whenever it stops working.
 * The pairing link carries the secret in the #fragment, which browsers never send to any server.
 */
export interface Pairing {
  tabletId: string;
  secret: string;
}

export interface StoredSession {
  token: string;
  sessionId: string;
  tabletId: string;
  expiresAt: string;
}

const PAIRING_KEY = "robot-eye.pairing";
const SESSION_KEY = "robot-eye.session";

function read<T>(storage: Storage, key: string): T | null {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function loadPairing(): Pairing | null {
  const p = read<Pairing>(localStorage, PAIRING_KEY);
  return p && typeof p.tabletId === "string" && typeof p.secret === "string" ? p : null;
}

export function savePairing(p: Pairing): void {
  localStorage.setItem(PAIRING_KEY, JSON.stringify(p));
}

export function clearPairing(): void {
  localStorage.removeItem(PAIRING_KEY);
  clearSession();
}

export function loadSession(tabletId: string): StoredSession | null {
  const s = read<StoredSession>(sessionStorage, SESSION_KEY);
  if (!s || s.tabletId !== tabletId || Date.parse(s.expiresAt) <= Date.now() + 60_000) return null;
  return s;
}

export function saveSession(s: StoredSession): void {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

/** Reads `#pair=<tabletId>.<secret>`, stores it, and removes it from the address bar. */
export function consumePairingFragment(): Pairing | null {
  const m = /^#pair=([^.]+)\.(\d{6}|[A-Za-z0-9_-]{16,128})$/.exec(window.location.hash);
  if (!m) return null;
  const pairing = { tabletId: decodeURIComponent(m[1]!), secret: m[2]! };
  savePairing(pairing);
  history.replaceState(null, "", window.location.pathname + window.location.search);
  return pairing;
}

/** Backend origin: the page's own origin in the HTTPS build (served by the backend), else NEXT_PUBLIC_BACKEND_URL,
 * else the same host as the page on port 4000 (development). */
export function backendBase(): string {
  if (process.env.NEXT_PUBLIC_SAME_ORIGIN === "1") return window.location.origin;
  const configured = process.env.NEXT_PUBLIC_BACKEND_URL;
  if (configured) return configured.replace(/\/$/, "");
  return `${window.location.protocol}//${window.location.hostname}:4000`;
}
