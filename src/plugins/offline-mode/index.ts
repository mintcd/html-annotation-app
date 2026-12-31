"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  isFrameOffline,
  removeFrameOffline,
  saveFrameOffline,
  subscribeOfflineStatus,
} from "../../browser/frameCacheClient.ts";
import { useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";

export type OfflineModePluginState = {
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly available: boolean;
  readonly error: string | null;
  readonly setEnabled: (enabled: boolean) => Promise<void>;
  readonly toggle: () => Promise<void>;
};

function useOfflineModePlugin(host: FrameHostContext): OfflineModePluginState {
  const { frameUrl, routeUrl, document: frameDocument } = host;
  const [enabled, setEnabledState] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const busyRef = useRef(false);
  const enabledRef = useRef(false);
  const liveDocumentRef = useRef<Document | null>(frameDocument);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    liveDocumentRef.current = frameDocument;
  }, [frameDocument]);

  useEffect(() => {
    if (!frameUrl) {
      setEnabledState(false);
      setError(null);
      return;
    }

    let active = true;
    const syncStatus = () => {
      void isFrameOffline(frameUrl).then((cached) => {
        if (active) setEnabledState(cached);
      });
    };

    syncStatus();
    const unsubscribe = subscribeOfflineStatus(syncStatus);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [frameUrl]);

  const setEnabled = useCallback(
    async (next: boolean) => {
      if (!frameUrl || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setError(null);

      try {
        if (next) {
          await saveFrameOffline({
            frameUrl,
            routeUrl,
            liveDocument: liveDocumentRef.current,
          });
          setEnabledState(true);
        } else {
          await removeFrameOffline({ frameUrl, routeUrl });
          setEnabledState(false);
        }
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : "Unable to update offline copy.";
        setError(message);
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [frameUrl, routeUrl],
  );

  const toggle = useCallback(async () => {
    await setEnabled(!enabledRef.current);
  }, [setEnabled]);

  const available = Boolean(frameUrl && typeof caches !== "undefined");

  return useMemo(
    () => ({
      enabled,
      busy,
      available,
      error,
      setEnabled,
      toggle,
    }),
    [available, busy, enabled, error, setEnabled, toggle],
  );
}

export const offlineModePlugin = defineFramePlugin<OfflineModePluginState>({
  id: "offline-mode",
  usePlugin: useOfflineModePlugin,
});

export function useOfflineMode(): OfflineModePluginState | undefined {
  return useFramePlugin(offlineModePlugin);
}

export {
  isFrameOffline,
  listOfflineFrameIds,
  removeFrameOffline,
  saveFrameOffline,
  subscribeOfflineStatus,
  type SaveFrameOfflineOptions,
} from "../../browser/frameCacheClient.ts";
