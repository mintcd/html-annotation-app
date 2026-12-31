"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";
import {
  startTableOfContentsTracker,
  type TableOfContentsTracker,
  type TocHeading,
  type TocSnapshot,
} from "./dom.ts";

const TOC_STORAGE_KEY = "anno.tableOfContents";

const EMPTY_SNAPSHOT: TocSnapshot = {
  headings: [],
  activeHeadingId: null,
  headingPath: [],
};

export type TableOfContentsPluginState = {
  readonly enabled: boolean;
  readonly available: boolean;
  readonly headings: readonly TocHeading[];
  readonly activeHeadingId: string | null;
  readonly headingPath: readonly TocHeading[];
  readonly setEnabled: (enabled: boolean) => void;
  readonly toggle: () => void;
  readonly close: () => void;
  readonly scrollToHeading: (id: string) => void;
};

function readInitialEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(TOC_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function useTableOfContentsPlugin(host: FrameHostContext): TableOfContentsPluginState {
  const [enabled, setEnabledState] = useState(readInitialEnabled);
  const [snapshot, setSnapshot] = useState<TocSnapshot>(EMPTY_SNAPSHOT);
  const trackerRef = useRef<TableOfContentsTracker | null>(null);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
  }, []);

  const toggle = useCallback(() => {
    setEnabledState((previous) => !previous);
  }, []);

  const close = useCallback(() => {
    setEnabledState(false);
  }, []);

  const scrollToHeading = useCallback((id: string) => {
    trackerRef.current?.scrollToHeading(id);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(TOC_STORAGE_KEY, enabled ? "true" : "false");
    } catch {
      // Ignore storage failures in private browsing or restricted contexts.
    }
  }, [enabled]);

  useEffect(() => {
    trackerRef.current?.dispose();
    trackerRef.current = null;

    if (!enabled || !host.document || !host.root) {
      return;
    }

    const tracker = startTableOfContentsTracker(host.document, host.root, (next) => {
      setSnapshot(next);
    });
    trackerRef.current = tracker;

    return () => {
      if (trackerRef.current === tracker) {
        trackerRef.current = null;
      }
      tracker.dispose();
    };
  }, [enabled, host.document, host.root]);

  const available = Boolean(host.document && host.root);
  const activeSnapshot = enabled && available ? snapshot : EMPTY_SNAPSHOT;

  return useMemo(
    () => ({
      enabled,
      available,
      headings: activeSnapshot.headings,
      activeHeadingId: activeSnapshot.activeHeadingId,
      headingPath: activeSnapshot.headingPath,
      setEnabled,
      toggle,
      close,
      scrollToHeading,
    }),
    [
      activeSnapshot.activeHeadingId,
      activeSnapshot.headingPath,
      activeSnapshot.headings,
      available,
      close,
      enabled,
      scrollToHeading,
      setEnabled,
      toggle,
    ],
  );
}

export const tableOfContentsPlugin = defineFramePlugin<TableOfContentsPluginState>({
  id: "table-of-contents",
  usePlugin: useTableOfContentsPlugin,
});

export function useTableOfContents(): TableOfContentsPluginState | undefined {
  return useFramePlugin(tableOfContentsPlugin);
}

export {
  computeHeadingPath,
  extractDocumentHeadings,
  extractHeadingText,
  findActiveHeadingIndex,
  scrollHeadingIntoView,
  startTableOfContentsTracker,
  type TableOfContentsTracker,
  type TocHeading,
  type TocSnapshot,
} from "./dom.ts";
