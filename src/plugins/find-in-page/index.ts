"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";
import {
  buildDocumentTextIndex,
  createFindInPageHighlighter,
  FIND_STYLE_ID,
  findInitialMatchIndex,
  findMatchesInDocument,
  readSelectedFindText,
  type FindInPageHighlighter,
  type FindSearchSnapshot,
} from "./dom.ts";

const MATCH_CASE_STORAGE_KEY = "anno.findInPage.matchCase";
const WHOLE_WORD_STORAGE_KEY = "anno.findInPage.wholeWord";
const MUTATION_REFRESH_DEBOUNCE_MS = 180;

const EMPTY_SEARCH: FindSearchSnapshot = {
  matches: [],
  truncated: false,
};

export type FindInPagePluginState = {
  readonly open: boolean;
  readonly available: boolean;
  readonly query: string;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly matchCount: number;
  readonly activeIndex: number;
  readonly truncated: boolean;
  readonly focusVersion: number;
  readonly openBar: (initialQuery?: string) => void;
  readonly toggleBar: () => void;
  readonly close: () => void;
  readonly setQuery: (query: string) => void;
  readonly toggleMatchCase: () => void;
  readonly toggleWholeWord: () => void;
  readonly next: () => void;
  readonly previous: () => void;
};

function readStoredBoolean(key: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function writeStoredBoolean(key: string, value: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value ? "true" : "false");
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function isFindOwnedMutation(mutation: MutationRecord): boolean {
  const target = mutation.target;
  if (target.nodeType === 1 && (target as Element).id === FIND_STYLE_ID) {
    return true;
  }
  for (const node of Array.from(mutation.addedNodes)) {
    if (node.nodeType === 1 && (node as Element).id === FIND_STYLE_ID) {
      return true;
    }
  }
  for (const node of Array.from(mutation.removedNodes)) {
    if (node.nodeType === 1 && (node as Element).id === FIND_STYLE_ID) {
      return true;
    }
  }
  return false;
}

function useFindInPagePlugin(host: FrameHostContext): FindInPagePluginState {
  const [open, setOpen] = useState(false);
  const [query, setQueryState] = useState("");
  const [matchCase, setMatchCase] = useState(() => readStoredBoolean(MATCH_CASE_STORAGE_KEY));
  const [wholeWord, setWholeWord] = useState(() => readStoredBoolean(WHOLE_WORD_STORAGE_KEY));
  const [navigatedIndex, setNavigatedIndex] = useState<number | null>(null);
  const [focusVersion, setFocusVersion] = useState(0);
  const [indexVersion, setIndexVersion] = useState(0);

  const highlighterRef = useRef<FindInPageHighlighter | null>(null);
  const shouldScrollRef = useRef(false);

  const available = Boolean(host.document && host.root);

  const textIndex = useMemo(() => {
    void indexVersion;
    if (!open || !host.document || !host.root) return null;
    return buildDocumentTextIndex(host.root);
  }, [host.document, host.root, indexVersion, open]);

  const searchSnapshot = useMemo<FindSearchSnapshot>(() => {
    if (!open || !host.document || !host.root || !query) {
      return EMPTY_SEARCH;
    }
    return findMatchesInDocument(
      host.document,
      host.root,
      query,
      { matchCase, wholeWord },
      textIndex,
    );
  }, [host.document, host.root, matchCase, open, query, textIndex, wholeWord]);

  const matchCount = searchSnapshot.matches.length;
  const activeIndex = useMemo(() => {
    if (matchCount === 0) return -1;
    if (navigatedIndex !== null && navigatedIndex >= 0 && navigatedIndex < matchCount) {
      return navigatedIndex;
    }
    if (navigatedIndex !== null && navigatedIndex >= matchCount) {
      return matchCount - 1;
    }
    return findInitialMatchIndex(searchSnapshot.matches);
  }, [matchCount, navigatedIndex, searchSnapshot.matches]);

  const openBar = useCallback(
    (initialQuery?: string) => {
      if (!host.document || !host.root) return;
      if (initialQuery !== undefined) {
        setQueryState(initialQuery);
        setNavigatedIndex(null);
        shouldScrollRef.current = Boolean(initialQuery.trim());
      } else {
        const selected = readSelectedFindText(host.document);
        if (selected) {
          setQueryState(selected);
          setNavigatedIndex(null);
          shouldScrollRef.current = true;
        }
      }
      setOpen(true);
      setFocusVersion((version) => version + 1);
    },
    [host.document, host.root],
  );

  const close = useCallback(() => {
    shouldScrollRef.current = false;
    setOpen(false);
    setNavigatedIndex(null);
    highlighterRef.current?.clear();
  }, []);

  const toggleBar = useCallback(() => {
    if (open) {
      close();
    } else {
      openBar();
    }
  }, [close, open, openBar]);

  const setQuery = useCallback((nextQuery: string) => {
    shouldScrollRef.current = Boolean(nextQuery.trim());
    setQueryState(nextQuery);
    setNavigatedIndex(null);
  }, []);

  const toggleMatchCase = useCallback(() => {
    shouldScrollRef.current = true;
    setMatchCase((previous) => {
      const next = !previous;
      writeStoredBoolean(MATCH_CASE_STORAGE_KEY, next);
      return next;
    });
    setNavigatedIndex(null);
  }, []);

  const toggleWholeWord = useCallback(() => {
    shouldScrollRef.current = true;
    setWholeWord((previous) => {
      const next = !previous;
      writeStoredBoolean(WHOLE_WORD_STORAGE_KEY, next);
      return next;
    });
    setNavigatedIndex(null);
  }, []);

  const next = useCallback(() => {
    if (matchCount === 0) return;
    shouldScrollRef.current = true;
    const target = activeIndex < 0 ? 0 : (activeIndex + 1) % matchCount;
    setNavigatedIndex(target);
  }, [activeIndex, matchCount]);

  const previous = useCallback(() => {
    if (matchCount === 0) return;
    shouldScrollRef.current = true;
    const target = activeIndex <= 0 ? matchCount - 1 : activeIndex - 1;
    setNavigatedIndex(target);
  }, [activeIndex, matchCount]);

  // Manage iframe highlighter lifecycle per iframe document.
  useEffect(() => {
    highlighterRef.current?.dispose();
    highlighterRef.current = null;

    if (!host.document || !host.root) {
      return;
    }

    const highlighter = createFindInPageHighlighter(host.document);
    highlighterRef.current = highlighter;

    return () => {
      if (highlighterRef.current === highlighter) {
        highlighterRef.current = null;
      }
      highlighter.dispose();
    };
  }, [host.document, host.root]);

  // Render match highlights and scroll the active match into view.
  useEffect(() => {
    const highlighter = highlighterRef.current;
    if (!highlighter) return;

    if (!open || searchSnapshot.matches.length === 0) {
      highlighter.clear();
      shouldScrollRef.current = false;
      return;
    }

    const shouldScroll = shouldScrollRef.current;
    shouldScrollRef.current = false;
    highlighter.render(searchSnapshot.matches, activeIndex, { scroll: shouldScroll });
  }, [activeIndex, open, searchSnapshot]);

  // Re-index matches when page content mutates while Find is open (e.g. toggling
  // Reading Mode or adding a highlight) without moving the user's scroll position.
  useEffect(() => {
    if (!open || !host.document || !host.root) return;
    const doc = host.document;
    const root = host.root;
    const frameWindow = doc.defaultView;
    const ObserverCtor = frameWindow?.MutationObserver ?? globalThis.MutationObserver;
    if (!ObserverCtor) return;

    let timerId: number | null = null;
    const setTimer = frameWindow
      ? (fn: () => void, ms: number) => frameWindow.setTimeout(fn, ms)
      : (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms) as unknown as number;
    const clearTimer = frameWindow
      ? (id: number) => frameWindow.clearTimeout(id)
      : (id: number) => globalThis.clearTimeout(id);

    const scheduleRefresh = () => {
      if (timerId !== null) return;
      timerId = setTimer(() => {
        timerId = null;
        shouldScrollRef.current = false;
        setIndexVersion((version) => version + 1);
      }, MUTATION_REFRESH_DEBOUNCE_MS);
    };

    const observer = new ObserverCtor((mutations) => {
      for (const mutation of mutations) {
        if (
          (mutation.type === "childList" || mutation.type === "characterData")
          && !isFindOwnedMutation(mutation)
        ) {
          scheduleRefresh();
          return;
        }
      }
    });

    try {
      observer.observe(root, { childList: true, subtree: true, characterData: true });
    } catch {
      // Ignore observer errors on detached documents.
    }

    return () => {
      observer.disconnect();
      if (timerId !== null) {
        clearTimer(timerId);
        timerId = null;
      }
    };
  }, [host.document, host.root, open]);

  // Global & iframe keyboard shortcuts: Ctrl/Cmd+F to open, F3 / Ctrl/Cmd+G for next/prev.
  useEffect(() => {
    if (!available) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      if (mod && !event.altKey && key === "f") {
        event.preventDefault();
        openBar();
        return;
      }

      if (!open) return;

      if (event.key === "F3" || (mod && !event.altKey && key === "g")) {
        event.preventDefault();
        if (event.shiftKey) previous();
        else next();
        return;
      }

      if (event.key === "Escape" && event.currentTarget === host.document) {
        event.preventDefault();
        close();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    host.document?.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      host.document?.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [available, close, host.document, next, open, openBar, previous]);

  return useMemo(
    () => ({
      open,
      available,
      query,
      matchCase,
      wholeWord,
      matchCount,
      activeIndex,
      truncated: searchSnapshot.truncated,
      focusVersion,
      openBar,
      toggleBar,
      close,
      setQuery,
      toggleMatchCase,
      toggleWholeWord,
      next,
      previous,
    }),
    [
      activeIndex,
      available,
      close,
      focusVersion,
      matchCase,
      matchCount,
      next,
      open,
      openBar,
      previous,
      query,
      searchSnapshot.truncated,
      setQuery,
      toggleBar,
      toggleMatchCase,
      toggleWholeWord,
      wholeWord,
    ],
  );
}

export const findInPagePlugin = defineFramePlugin<FindInPagePluginState>({
  id: "find-in-page",
  usePlugin: useFindInPagePlugin,
});

export function useFindInPage(): FindInPagePluginState | undefined {
  return useFramePlugin(findInPagePlugin);
}

export {
  buildDocumentTextIndex,
  createFindInPageHighlighter,
  FIND_ACTIVE_HIGHLIGHT_NAME,
  FIND_FALLBACK_ACTIVE_ATTR,
  FIND_MATCH_HIGHLIGHT_NAME,
  FIND_STYLE_ID,
  findInitialMatchIndex,
  findMatchesInDocument,
  readSelectedFindText,
  scrollFindMatchIntoView,
  type FindInPageHighlighter,
  type FindMatchTarget,
  type FindSearchSnapshot,
} from "./dom.ts";

export {
  findTextMatches,
  MAX_FIND_MATCHES,
  normalizeFindQuery,
  type FindInPageOptions,
  type FindMatchSpan,
  type FindTextResult,
} from "./search.ts";
