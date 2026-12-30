import {
  syncSessionForUserId,
  type SyncSession,
} from "../../core/auth/syncIdentity.ts";

export const SYNC_SESSION_CACHE_KEY = "html-annotation:last-verified-session";

export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function readCachedSyncSession(
  storage: SessionStorageLike | undefined,
): SyncSession | undefined {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(SYNC_SESSION_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { userId?: unknown; username?: unknown };
    if (typeof parsed.userId !== "string") return undefined;
    const session = syncSessionForUserId(parsed.userId);
    if (!session.authenticated) return undefined;
    return typeof parsed.username === "string" && parsed.username.trim()
      ? { ...session, username: parsed.username }
      : session;
  } catch {
    return undefined;
  }
}

export function cacheVerifiedSyncSession(
  storage: SessionStorageLike | undefined,
  session: SyncSession,
): void {
  if (!storage) return;
  try {
    if (!session.authenticated) {
      storage.removeItem(SYNC_SESSION_CACHE_KEY);
      return;
    }
    storage.setItem(
      SYNC_SESSION_CACHE_KEY,
      JSON.stringify({ userId: session.userId, username: session.username }),
    );
  } catch {
    // Storage exceptions must not fail an otherwise verified login/logout.
  }
}

export function browserSessionStorage(): SessionStorageLike | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}
