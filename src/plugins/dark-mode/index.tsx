"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "@/components/design-system/icon-button";
import { DarkMode, LightMode } from "@/components/icons";
import { useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";
import { applyFrameDarkMode } from "./dom.ts";

const DARK_MODE_STORAGE_KEY = "anno.darkMode";

export type DarkModePluginState = {
  readonly enabled: boolean;
  readonly available: boolean;
  readonly setEnabled: (enabled: boolean) => void;
  readonly toggle: () => void;
};

function readInitialDarkMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(DARK_MODE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function useDarkModePlugin(host: FrameHostContext): DarkModePluginState {
  const [enabled, setEnabledState] = useState(readInitialDarkMode);
  const cleanupRef = useRef<(() => void) | null>(null);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
  }, []);

  const toggle = useCallback(() => {
    setEnabledState((previous) => !previous);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(DARK_MODE_STORAGE_KEY, enabled ? "true" : "false");
    } catch {
      // Ignore storage failures in private browsing or restricted contexts.
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    const previousTheme = root.getAttribute("data-theme");
    root.setAttribute("data-theme", "dark");
    return () => {
      if (previousTheme === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", previousTheme);
    };
  }, [enabled]);

  useEffect(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!enabled || !host.document || !host.root) return;
    const cleanup = applyFrameDarkMode(host.document, host.root);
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

export function DarkModeToggle() {
  const state = useFramePlugin(darkModePlugin);
  if (!state) return null;

  return (
    <IconButton
      label={state.enabled ? "Turn off dark mode" : "Turn on dark mode"}
      title={state.enabled ? "Turn off dark mode" : "Turn on dark mode"}
      size="small"
      tone={state.enabled ? "primary" : "neutral"}
      aria-pressed={state.enabled}
      disabled={!state.available}
      onClick={state.toggle}
    >
      {state.enabled ? <LightMode size={13} /> : <DarkMode size={13} />}
    </IconButton>
  );
}

export const darkModePlugin = defineFramePlugin<DarkModePluginState>({
  id: "dark-mode",
  usePlugin: useDarkModePlugin,
  ToolbarAction: DarkModeToggle,
});

const NOOP = () => undefined;

export function useDarkMode(): DarkModePluginState {
  return (
    useFramePlugin(darkModePlugin) ?? {
      enabled: false,
      available: false,
      setEnabled: NOOP,
      toggle: NOOP,
    }
  );
}

export { applyFrameDarkMode } from "./dom.ts";
export { injectFrameDarkModeStyles } from "./proxy.ts";
export {
  DARK_MODE_CLASS,
  DARK_MODE_STYLE_ID,
  FRAME_DARK_MODE_CSS,
} from "./styles.ts";
