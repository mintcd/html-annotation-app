"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "@/components/design-system/icon-button";
import { ReadingMode } from "@/components/icons";
import { useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";
import { applyReadingMode } from "./dom.ts";

const READING_MODE_STORAGE_KEY = "anno.readingMode";

export type ReadingModePluginState = {
  readonly enabled: boolean;
  readonly available: boolean;
  readonly setEnabled: (enabled: boolean) => void;
  readonly toggle: () => void;
};

function readInitialReadingMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(READING_MODE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function useReadingModePlugin(host: FrameHostContext): ReadingModePluginState {
  const [enabled, setEnabledState] = useState(readInitialReadingMode);
  const cleanupRef = useRef<(() => void) | null>(null);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
  }, []);

  const toggle = useCallback(() => {
    setEnabledState((previous) => !previous);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(READING_MODE_STORAGE_KEY, enabled ? "true" : "false");
    } catch {
      // Ignore storage failures in private browsing or restricted contexts.
    }
  }, [enabled]);

  useEffect(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!enabled || !host.document || !host.root) return;
    const cleanup = applyReadingMode(host.document, host.root);
    cleanupRef.current = cleanup;
    return () => {
      if (cleanupRef.current === cleanup) {
        cleanupRef.current = null;
        cleanup();
      }
    };
  }, [enabled, host.document, host.root]);

  const available = Boolean(host.document && host.root);

  return useMemo(
    () => ({ enabled, available, setEnabled, toggle }),
    [available, enabled, setEnabled, toggle],
  );
}

export function ReadingModeToggle() {
  const state = useFramePlugin(readingModePlugin);
  if (!state) return null;

  return (
    <IconButton
      label={state.enabled ? "Turn off reading mode" : "Turn on reading mode"}
      title={state.enabled ? "Turn off reading mode" : "Turn on reading mode"}
      size="small"
      tone={state.enabled ? "primary" : "neutral"}
      aria-pressed={state.enabled}
      disabled={!state.available}
      onClick={state.toggle}
    >
      <ReadingMode size={13} />
    </IconButton>
  );
}

export const readingModePlugin = defineFramePlugin<ReadingModePluginState>({
  id: "reading-mode",
  usePlugin: useReadingModePlugin,
  ToolbarAction: ReadingModeToggle,
});

const NOOP = () => undefined;

export function useReadingMode(): ReadingModePluginState {
  return (
    useFramePlugin(readingModePlugin) ?? {
      enabled: false,
      available: false,
      setEnabled: NOOP,
      toggle: NOOP,
    }
  );
}

export { applyReadingMode } from "./dom.ts";
