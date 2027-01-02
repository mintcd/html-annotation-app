"use client";

import { useEffect, useRef, useState } from "react";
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
  const [snapshot, setSnapshot] = useState({
    frameUrl, enabled: false, busy: false, error: null as string | null,
  });
  if (snapshot.frameUrl !== frameUrl) {
    setSnapshot({ frameUrl, enabled: false, busy: false, error: null });
  }
  const { enabled, busy, error } = snapshot;
  const requestRef = useRef<{ writing: boolean } | null>(null);
  const liveDocumentRef = useRef<Document | null>(frameDocument);

  useEffect(() => {
    liveDocumentRef.current = frameDocument;
  }, [frameDocument]);

  useEffect(() => {
    if (!frameUrl) return;
    const syncStatus = () => {
      if (requestRef.current?.writing) return;
      const request = { writing: false };
      requestRef.current = request;
      void isFrameOffline(frameUrl).then((isCached) => {
        if (request !== requestRef.current) return;
        setSnapshot((previous) => ({ ...previous, enabled: isCached }));
      });
    };

    syncStatus();
    const unsubscribe = subscribeOfflineStatus(syncStatus);
    return () => {
      requestRef.current = null;
      unsubscribe();
    };
  }, [frameUrl]);

  async function setEnabled(next: boolean) {
    if (!frameUrl || requestRef.current?.writing) return;
    const request = { writing: true };
    requestRef.current = request;
    setSnapshot({ frameUrl, enabled, busy: true, error: null });

    try {
      if (next) {
        await saveFrameOffline({ frameUrl, routeUrl, liveDocument: liveDocumentRef.current });
      } else {
        await removeFrameOffline({ frameUrl, routeUrl });
      }
      if (request !== requestRef.current) return;
      setSnapshot({ frameUrl, enabled: next, busy: false, error: null });
    } catch (caught) {
      if (request !== requestRef.current) return;
      const message = caught instanceof Error ? caught.message : "Unable to update offline copy.";
      setSnapshot({ frameUrl, enabled, busy: false, error: message });
    }
    requestRef.current = null;
  }

  const toggle = () => setEnabled(!enabled);
  const available = Boolean(frameUrl && typeof caches !== "undefined");
  return { enabled, busy, available, error, setEnabled, toggle };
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
