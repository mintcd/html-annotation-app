"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { defaultBrowserEngineRegistry } from "@mintcd/sync-engine/client";
import { SyncProvider, useSyncStatus } from "../../lib/sync.ts";
import {
  syncSessionForUserId,
  type SyncSession,
} from "../core/auth/syncIdentity.ts";
import {
  browserSessionStorage,
  cacheVerifiedSyncSession,
  readCachedSyncSession,
} from "./syncSessionCache.ts";
import { resetLocalSyncStorage } from "./resetSyncReplica.ts";

export type AuthSessionContextValue = {
  readonly session: SyncSession;
  readonly sessionReady: boolean;
  readonly verified: boolean;
  readonly sessionError: unknown;
  readonly refreshSession: () => Promise<SyncSession>;
  readonly resetLocalSync: () => Promise<void>;
};

const AuthSessionContext = createContext<AuthSessionContextValue | undefined>(undefined);
const SyncTriggerContext = createContext<(() => Promise<unknown>) | null>(null);

function SyncTriggerBridge({
  onSyncChange,
}: {
  readonly onSyncChange: (sync: () => Promise<unknown>) => void;
}) {
  const { sync } = useSyncStatus();
  useEffect(() => {
    onSyncChange(sync);
  }, [onSyncChange, sync]);
  return null;
}

function SyncTriggerProvider({ children }: { readonly children: ReactNode }) {
  const syncRef = useRef<() => Promise<unknown>>(async () => undefined);
  const handleSyncChange = useCallback((nextSync: () => Promise<unknown>) => {
    syncRef.current = nextSync;
  }, []);
  const triggerSync = useCallback(() => syncRef.current(), []);

  return (
    <SyncTriggerContext.Provider value={triggerSync}>
      <SyncTriggerBridge onSyncChange={handleSyncChange} />
      {children}
    </SyncTriggerContext.Provider>
  );
}

type ResolvedSession = {
  readonly session: SyncSession;
  readonly verified: boolean;
};

export function AuthSyncProvider({ children }: { readonly children: ReactNode }) {
  const [resolved, setResolved] = useState<ResolvedSession>(() => ({
    session: syncSessionForUserId(undefined),
    verified: false,
  }));
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionError, setSessionError] = useState<unknown>();
  const lastSessionRef = useRef<SyncSession | undefined>(undefined);
  const requestSeqRef = useRef(0);

  const loadSession = useCallback(async (): Promise<ResolvedSession> => {
    const storage = browserSessionStorage();
    const cached = lastSessionRef.current ?? readCachedSyncSession(storage);
    const offlineFallback = (): ResolvedSession => ({
      session: cached ?? syncSessionForUserId(undefined),
      verified: false,
    });

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return offlineFallback();
    }

    try {
      const response = await fetch("/api/auth/session", {
        cache: "no-store",
        credentials: "same-origin",
        headers: { accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`Session endpoint returned HTTP ${response.status}`);
      }
      const body = (await response.json()) as Partial<SyncSession>;
      const identity = syncSessionForUserId(
        typeof body.userId === "string" ? body.userId : undefined,
      );
      const session =
        typeof body.username === "string" && body.username.trim()
          ? { ...identity, username: body.username }
          : identity;
      return { session, verified: true };
    } catch (error) {
      if (
        error instanceof TypeError
        || (typeof navigator !== "undefined" && !navigator.onLine)
      ) {
        return offlineFallback();
      }
      throw error;
    }
  }, []);

  const applySession = useCallback((next: ResolvedSession) => {
    const previous = lastSessionRef.current;
    if (
      previous
      && (previous.userId !== next.session.userId || previous.streamId !== next.session.streamId)
    ) {
      defaultBrowserEngineRegistry.clear();
    }
    lastSessionRef.current = next.session;
    if (next.verified) {
      cacheVerifiedSyncSession(browserSessionStorage(), next.session);
    }
    setSessionError(undefined);
    setResolved(next);
    setSessionReady(true);
  }, []);

  const refreshSession = useCallback(async (): Promise<SyncSession> => {
    const req = ++requestSeqRef.current;
    const next = await loadSession();
    if (req === requestSeqRef.current) applySession(next);
    return next.session;
  }, [applySession, loadSession]);

  const resetLocalSync = useCallback(async (): Promise<void> => {
    const active = lastSessionRef.current ?? resolved.session;
    if (!active.authenticated) {
      throw new Error("Sign in before resetting local sync data.");
    }
    const next = await loadSession();
    if (!next.verified || !next.session.authenticated) {
      throw new Error("Connect and sign in before resetting local sync data.");
    }
    if (
      next.session.userId !== active.userId
      || next.session.streamId !== active.streamId
    ) {
      applySession(next);
      throw new Error("The active account changed. Reload before resetting local sync data.");
    }

    await resetLocalSyncStorage({ scope: active.streamId });
    window.location.reload();
  }, [applySession, loadSession, resolved.session]);

  useEffect(() => {
    let cancelled = false;
    const req = ++requestSeqRef.current;
    void loadSession()
      .then((next) => {
        if (!cancelled && req === requestSeqRef.current) applySession(next);
      })
      .catch((error: unknown) => {
        if (cancelled || req !== requestSeqRef.current) return;
        setSessionError(error);
        setResolved({
          session:
            lastSessionRef.current
            ?? readCachedSyncSession(browserSessionStorage())
            ?? syncSessionForUserId(undefined),
          verified: false,
        });
        setSessionReady(true);
      });

    const onOnline = () => {
      void refreshSession().catch(setSessionError);
    };
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
    };
  }, [applySession, loadSession, refreshSession]);

  const value = useMemo<AuthSessionContextValue>(
    () => ({
      session: resolved.session,
      sessionReady,
      verified: resolved.verified,
      sessionError,
      refreshSession,
      resetLocalSync,
    }),
    [resolved.session, resolved.verified, sessionReady, sessionError, refreshSession, resetLocalSync],
  );

  // Share dbName "html-annotation" with public/sw.js (attachSyncWorker) and
  // isolate per account via scope="user:<userId>". Registration is owned by
  // ServiceWorkerRegister.tsx, so pass swUrl={false}.
  return (
    <AuthSessionContext.Provider value={value}>
      {sessionReady && resolved.session.authenticated ? (
        <SyncProvider scope={resolved.session.streamId} swUrl={false}>
          <SyncTriggerProvider>{children}</SyncTriggerProvider>
        </SyncProvider>
      ) : (
        children
      )}
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession(): AuthSessionContextValue {
  const ctx = useContext(AuthSessionContext);
  if (!ctx) {
    throw new Error("useAuthSession() must be called inside <AuthSyncProvider>");
  }
  return ctx;
}

/**
 * Returns a permanently stable `sync()` trigger without subscribing the caller
 * to `useSyncStatus()` re-renders on `idle ↔ syncing` transitions.
 */
export function useSyncTrigger(): () => Promise<unknown> {
  const trigger = useContext(SyncTriggerContext);
  if (!trigger) {
    throw new Error("useSyncTrigger() must be called inside an authenticated <AuthSyncProvider>");
  }
  return trigger;
}
