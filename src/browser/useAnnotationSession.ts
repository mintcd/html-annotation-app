"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefCallback,
} from "react";
import { useDatabase, useLiveQuery } from "../../lib/sync.ts";
import { useSyncTrigger } from "../sync/AuthSyncProvider.tsx";
import {
  createInitialMatchBatchState,
  finalizeMatchBatch,
  handleRelevantMutation,
  recordRetryAttempt,
  startMatchBatch,
  type MatchBatchCommand,
} from "../core/annotation/session.ts";
import { pageFromRow } from "../core/domain/records.ts";
import { normalizeUrl, toAnnotatorPath } from "../core/utils/url.ts";
import type { FrameErrorKind } from "../plugins/types.ts";
import { highlightBoundingRect, removeHighlight as removeHighlightRooted } from "./highlight.ts";
import {
  highlightAnnotations,
  type AnnotationAnchorRepair,
  type AnnotationHighlightFailure,
} from "./highlight.ts";
import { ensureFrameCacheReady, refreshFrameBundle } from "./frameCacheClient.ts";
import {
  framePathFromUrl,
  navigateToFrameFragment,
  prepareFrameDocument,
  startFrameHistory,
} from "./frameRuntime.ts";
import {
  ensurePage,
  ensureWebsiteAvailableForRoute,
  getOrCreateWebsite,
  updateAnnotation,
  updatePageTitle,
} from "../sync/syncWrites.ts";

export type AnnotationSessionOptions = {
  pageId: string;
  pageUrl: string;
  iframeUrl: string;
  initialTitle?: string;
};

export type AnnotationSession = {
  frame: HTMLIFrameElement | null;
  document: Document | null;
  root: HTMLElement | null;
  ready: boolean;
  error: string;
  errorKind: FrameErrorKind;
  title: string;
  framePath: string;
  attachFrame: RefCallback<HTMLIFrameElement>;
  reportFrameError: (message?: string, kind?: Exclude<FrameErrorKind, null>) => void;
  reloadFrame: () => Promise<void>;
  openInAnnotator: (href: string) => Promise<void>;
  openOriginal: (href: string) => void;
  applyAnnotations: (
    annotations: Annotation[],
    resolveColor?: (color: string) => string,
  ) => Promise<void>;
  removeHighlight: (id: string) => void;
  updateHighlightColor: (id: string, color: string) => void;
  scrollToHighlight: (id: string) => void;
  getHighlightRect: (id: string) => DOMRect | null;
};

export type AnnotationSessionResult = AnnotationSession & {
  frameSourceUrl?: string;
};

type SessionSnapshot = {
  frame: HTMLIFrameElement | null;
  document: Document | null;
  root: HTMLElement | null;
  ready: boolean;
  error: string;
  errorKind: FrameErrorKind;
};

const EMPTY_SNAPSHOT: SessionSnapshot = {
  frame: null,
  document: null,
  root: null,
  ready: false,
  error: "",
  errorKind: null,
};

const MATCH_MUTATION_ATTRIBUTES = ["class", "style", "hidden", "aria-hidden", "data-mathml", "open"];
const MEANINGFUL_MUTATION_ATTRIBUTES = new Set(MATCH_MUTATION_ATTRIBUTES);
const ANNOTATOR_OWNED_SELECTOR = [
  "#annotation-highlight-styles",
  "#annotation-resize-preview-styles",
  "#annotation-read-aloud-styles",
  "#annotation-find-in-page-styles",
  "span.highlighted-text[data-highlight-id]",
].join(",");
const NON_CONTENT_SELECTOR = "script, style, noscript, template";

export function storedPageTitle(value: string | null | undefined): string {
  return value?.trim() ?? '';
}

export function shouldAdoptPreparedPageTitle(
  storedTitle: string | null | undefined,
  preparedTitle: string,
): boolean {
  const prepared = preparedTitle.trim();
  if (!prepared) return false;

  const stored = storedPageTitle(storedTitle);
  return !stored || stored === prepared;
}


function elementForNode(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function matchesSelector(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

function isAnnotatorOwnedNode(node: Node): boolean {
  const element = elementForNode(node);
  if (!element) return false;
  try {
    return Boolean(element.closest(ANNOTATOR_OWNED_SELECTOR));
  } catch {
    return false;
  }
}

function isNonContentElement(element: Element): boolean {
  return matchesSelector(element, NON_CONTENT_SELECTOR);
}

function nodeHasIndexableContent(node: Node): boolean {
  if (isAnnotatorOwnedNode(node)) return false;
  if (node.nodeType === Node.TEXT_NODE) return Boolean(node.nodeValue?.trim());
  if (node.nodeType !== Node.ELEMENT_NODE) return false;

  const element = node as Element;
  if (isNonContentElement(element)) return false;
  return Boolean(element.textContent?.trim());
}

function isMeaningfulAnnotationMutation(mutation: MutationRecord): boolean {
  if (mutation.type === "characterData") {
    return nodeHasIndexableContent(mutation.target);
  }
  if (mutation.type === "childList") {
    return [...Array.from(mutation.addedNodes), ...Array.from(mutation.removedNodes)].some(
      nodeHasIndexableContent,
    );
  }
  if (mutation.type === "attributes") {
    const attributeName = mutation.attributeName;
    if (!attributeName || !MEANINGFUL_MUTATION_ATTRIBUTES.has(attributeName)) return false;
    const element = elementForNode(mutation.target);
    if (!element || isAnnotatorOwnedNode(element) || isNonContentElement(element)) return false;
    if (attributeName === "data-mathml") return true;
    return Boolean(element.textContent?.trim());
  }
  return false;
}

function reportUnmatchedAnnotations(failures: readonly AnnotationHighlightFailure[]) {
  if (failures.length === 0) return;
  console.warn(
    "Annotation recovery finished with unmatched annotations:",
    failures.map(({ annotation, error }) => ({
      id: annotation.id,
      reason: error instanceof Error ? error.message : String(error),
    })),
  );
}

function escapeAttrValue(value: string): string {
  const esc = (globalThis as unknown as { CSS?: { escape?: (s: string) => string } }).CSS?.escape;
  return esc ? esc(value) : value.replace(/["\\]/g, "\\$&");
}

export function useAnnotationSession({
  pageId,
  pageUrl,
  iframeUrl,
  initialTitle = "",
}: AnnotationSessionOptions): AnnotationSessionResult {
  const db = useDatabase();
  const sync = useSyncTrigger();
  const livePageQuery = useLiveQuery((q) => q.from("Page").select().whereId(pageId));

  const [snapshot, setSnapshot] = useState<SessionSnapshot>(EMPTY_SNAPSHOT);
  const [discoveredTitle, setDiscoveredTitle] = useState("");
  const [loadedFrameSource, setLoadedFrameSource] = useState<{
    requestUrl: string;
    sourceUrl: string;
  } | null>(null);

  const attachedFrameRef = useRef<HTMLIFrameElement | null>(null);
  const frameLoadCleanupRef = useRef<(() => void) | null>(null);
  const documentCleanupRef = useRef<(() => void) | null>(null);
  const annotationMatchCleanupRef = useRef<(() => void) | null>(null);
  const matchStateRef = useRef(createInitialMatchBatchState());
  const frameLoadIdRef = useRef(0);
  const handleFrameLoadRef = useRef<(iframe: HTMLIFrameElement) => Promise<void>>(
    async () => undefined,
  );

  const livePage = useMemo(
    () => (livePageQuery.rows[0] ? pageFromRow(livePageQuery.rows[0]) : undefined),
    [livePageQuery.rows],
  );
  const initialStoredTitle = storedPageTitle(initialTitle);
  const persistedTitle = livePage ? storedPageTitle(livePage.title) : initialStoredTitle;
  const title = persistedTitle || discoveredTitle;
  const titleRef = useRef(title);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  useEffect(() => {
    document.title = title || "Annotated page";
  }, [title]);

  const hasCurrentFrameSource = loadedFrameSource?.requestUrl === iframeUrl;
  const frameSourceUrl = hasCurrentFrameSource ? loadedFrameSource.sourceUrl : undefined;
  const activeDocument = hasCurrentFrameSource ? snapshot.document : null;
  const activeRoot = hasCurrentFrameSource ? snapshot.root : null;
  const activeReady = hasCurrentFrameSource && snapshot.ready;
  const activeError = hasCurrentFrameSource ? snapshot.error : "";
  const activeErrorKind = hasCurrentFrameSource ? snapshot.errorKind : null;

  useEffect(() => {
    if (!activeDocument) return;
    return startFrameHistory(activeDocument, window);
  }, [activeDocument]);

  const disposeAnnotationMatching = useCallback(() => {
    matchStateRef.current = createInitialMatchBatchState(matchStateRef.current.generation + 1);
    annotationMatchCleanupRef.current?.();
    annotationMatchCleanupRef.current = null;
  }, []);

  const disposeDocumentSession = useCallback(() => {
    disposeAnnotationMatching();
    documentCleanupRef.current?.();
    documentCleanupRef.current = null;
  }, [disposeAnnotationMatching]);

  const clearDocumentSnapshot = useCallback(
    (error = "", errorKind: FrameErrorKind = error ? "document" : null) => {
      disposeDocumentSession();
      setSnapshot((previous) => ({
        ...previous,
        document: null,
        root: null,
        ready: false,
        error,
        errorKind,
      }));
    },
    [disposeDocumentSession],
  );

  useEffect(() => {
    let cancelled = false;
    frameLoadIdRef.current++;
    disposeDocumentSession();

    async function loadFrameSource() {
      try {
        await ensureFrameCacheReady();
        if (!cancelled) setLoadedFrameSource({ requestUrl: iframeUrl, sourceUrl: iframeUrl });
      } catch (error) {
        if (!cancelled) {
          setSnapshot((previous) => ({
            ...previous,
            document: null,
            root: null,
            ready: false,
            error: error instanceof Error ? error.message : "Failed to prepare the page frame.",
            errorKind: "document",
          }));
        }
      }
    }

    void loadFrameSource();
    return () => {
      cancelled = true;
    };
  }, [disposeDocumentSession, iframeUrl]);

  const handleFrameLoad = useCallback(
    async (iframe: HTMLIFrameElement) => {
      const doc = iframe.contentDocument;
      if (!iframe.getAttribute("src") || !doc) return;

      const loadId = ++frameLoadIdRef.current;
      clearDocumentSnapshot("", null);

      const prepared = await prepareFrameDocument(iframe);
      const stale = () =>
        frameLoadIdRef.current !== loadId
        || attachedFrameRef.current !== iframe
        || iframe.contentDocument !== doc;

      if ("error" in prepared) {
        if (prepared.error && !stale()) {
          setSnapshot((previous) => ({
            ...previous,
            frame: iframe,
            document: null,
            root: null,
            ready: false,
            error: prepared.error,
            errorKind: "document",
          }));
        }
        return;
      }

      if (stale()) {
        prepared.cleanup();
        return;
      }

      const preparedTitle = prepared.title.trim();
      const page = await ensurePage(db, pageUrl, titleRef.current || preparedTitle);

      if (stale()) {
        prepared.cleanup();
        return;
      }

      const storedTitle = storedPageTitle(page.title);
      if (shouldAdoptPreparedPageTitle(storedTitle, preparedTitle)) {
        setDiscoveredTitle(preparedTitle);
      }

      if (preparedTitle && !storedTitle && page.title !== preparedTitle) {
        await updatePageTitle(db, page.id, preparedTitle);
      }

      if (stale()) {
        prepared.cleanup();
        return;
      }

      documentCleanupRef.current = prepared.cleanup;
      setSnapshot({
        frame: iframe,
        document: prepared.document,
        root: prepared.root,
        ready: true,
        error: "",
        errorKind: null,
      });
    },
    [clearDocumentSnapshot, db, pageUrl],
  );

  useEffect(() => {
    handleFrameLoadRef.current = handleFrameLoad;
  }, [handleFrameLoad]);

  const attachFrame = useCallback<RefCallback<HTMLIFrameElement>>(
    (frame) => {
      if (attachedFrameRef.current === frame) return;

      frameLoadCleanupRef.current?.();
      frameLoadCleanupRef.current = null;
      attachedFrameRef.current = frame;
      frameLoadIdRef.current++;
      disposeDocumentSession();

      if (!frame) {
        setSnapshot(EMPTY_SNAPSHOT);
        return;
      }

      setSnapshot({
        frame,
        document: null,
        root: null,
        ready: false,
        error: "",
        errorKind: null,
      });

      const onLoad = () => {
        void handleFrameLoadRef.current(frame);
      };
      frame.addEventListener("load", onLoad);
      frameLoadCleanupRef.current = () => frame.removeEventListener("load", onLoad);

      if (frame.getAttribute("src")) {
        void handleFrameLoadRef.current(frame);
      }
    },
    [disposeDocumentSession],
  );

  useEffect(() => {
    return () => {
      frameLoadCleanupRef.current?.();
      frameLoadCleanupRef.current = null;
      disposeDocumentSession();
    };
  }, [disposeDocumentSession]);

  const reportFrameError = useCallback(
    (message = "Failed to load page", kind: Exclude<FrameErrorKind, null> = "frameLoad") => {
      frameLoadIdRef.current++;
      clearDocumentSnapshot(message, kind);
    },
    [clearDocumentSnapshot],
  );

  const reloadFrame = useCallback(async () => {
    frameLoadIdRef.current++;
    clearDocumentSnapshot("", null);

    const frame = attachedFrameRef.current;
    if (!frame) return;

    try {
      await refreshFrameBundle(iframeUrl, frame);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to reload page";
      setSnapshot((previous) => ({
        ...previous,
        ready: false,
        error: message,
        errorKind: "document",
      }));
    }
  }, [clearDocumentSnapshot, iframeUrl]);

  const openInAnnotator = useCallback(
    async (href: string) => {
      if (activeDocument && navigateToFrameFragment(activeDocument, href, pageUrl, window)) {
        return;
      }

      const normalized = normalizeUrl(href);
      await ensurePage(db, normalized, "");

      const sourceUrl = new URL(href);
      const website = await getOrCreateWebsite(db, sourceUrl.origin);
      await ensureWebsiteAvailableForRoute(website, sync);
      window.location.href = toAnnotatorPath(website.id, href, normalized);
    },
    [activeDocument, db, pageUrl, sync],
  );

  const openOriginal = useCallback((href: string) => {
    window.open(href, "_blank", "noopener");
  }, []);

  const persistAnchorRepairs = useCallback(
    (repairs: readonly AnnotationAnchorRepair[]) => {
      if (repairs.length === 0) return;
      void (async () => {
        for (const { annotation, resolvedPosition } of repairs) {
          try {
            await updateAnnotation(db, annotation.id, {
              position: resolvedPosition,
              updatedAt: annotation.updated_at,
            });
          } catch (error) {
            console.error(`Failed to persist annotation anchor ${annotation.id}:`, error);
          }
        }
      })();
    },
    [db],
  );

  const applyAnnotations = useCallback(
    async (annotations: Annotation[], resolveColor?: (color: string) => string) => {
      const root = activeRoot;
      if (!root) return;
      const contentRoot = root;

      disposeAnnotationMatching();
      if (annotations.length === 0) return;

      const loadId = frameLoadIdRef.current;
      const byId = new Map(annotations.map((ann) => [ann.id, ann]));
      let lastFailures: readonly AnnotationHighlightFailure[] = [];
      let observer: MutationObserver | null = null;
      let retryTimer: number | null = null;
      let idleTimer: number | null = null;
      let maxTimer: number | null = null;
      let disposed = false;

      const clearTimer = (ref: "retry" | "idle" | "max") => {
        if (ref === "retry" && retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
        if (ref === "idle" && idleTimer !== null) {
          window.clearTimeout(idleTimer);
          idleTimer = null;
        }
        if (ref === "max" && maxTimer !== null) {
          window.clearTimeout(maxTimer);
          maxTimer = null;
        }
      };

      const cleanup = () => {
        disposed = true;
        observer?.disconnect();
        observer = null;
        clearTimer("retry");
        clearTimer("idle");
        clearTimer("max");
        if (annotationMatchCleanupRef.current === cleanup) {
          annotationMatchCleanupRef.current = null;
        }
      };

      const initialResult = highlightAnnotations(annotations, contentRoot, {
        logFailures: false,
        resolveColor,
      });
      persistAnchorRepairs(initialResult.anchorRepairs);
      lastFailures = initialResult.failed;

      const initialTransition = startMatchBatch(matchStateRef.current, {
        annotationIds: annotations.map((a) => a.id),
        matchedIds: initialResult.matched.map((a) => a.id),
        now: Date.now(),
      });
      matchStateRef.current = initialTransition.state;
      const generation = initialTransition.state.generation;

      const isCurrent = () =>
        !disposed
        && matchStateRef.current.generation === generation
        && frameLoadIdRef.current === loadId
        && contentRoot.isConnected;

      const observe = () => {
        if (!observer || !isCurrent() || matchStateRef.current.status !== "watching") return;
        try {
          observer.observe(contentRoot, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: MATCH_MUTATION_ATTRIBUTES,
          });
        } catch (error) {
          console.warn("Annotation recovery observer failed:", error);
          const done = finalizeMatchBatch(matchStateRef.current);
          matchStateRef.current = done.state;
          runCommands(done.commands);
        }
      };

      const runRetry = () => {
        if (!isCurrent() || matchStateRef.current.status !== "watching") return;
        observer?.disconnect();
        const pendingAnnotations = matchStateRef.current.pendingIds
          .map((id) => byId.get(id))
          .filter((ann): ann is Annotation => ann !== undefined);

        const result = highlightAnnotations(pendingAnnotations, contentRoot, {
          logFailures: false,
          resolveColor,
        });
        persistAnchorRepairs(result.anchorRepairs);
        lastFailures = result.failed;

        const next = recordRetryAttempt(matchStateRef.current, {
          generation,
          newlyMatchedIds: result.matched.map((a) => a.id),
          now: Date.now(),
        });
        matchStateRef.current = next.state;
        runCommands(next.commands);
        if (next.state.status === "watching") observe();
      };

      const runFinalize = () => {
        if (!isCurrent() || matchStateRef.current.status !== "watching") return;
        runRetry();
        if (!isCurrent() || matchStateRef.current.status !== "watching") return;
        const done = finalizeMatchBatch(matchStateRef.current);
        matchStateRef.current = done.state;
        runCommands(done.commands);
      };

      const runCommands = (commands: readonly MatchBatchCommand[]) => {
        for (const cmd of commands) {
          if (cmd.type === "scheduleRetry") {
            clearTimer("retry");
            retryTimer = window.setTimeout(() => {
              retryTimer = null;
              runRetry();
            }, cmd.delayMs);
          } else if (cmd.type === "scheduleIdleFinalize") {
            clearTimer("idle");
            idleTimer = window.setTimeout(() => {
              idleTimer = null;
              runFinalize();
            }, cmd.delayMs);
          } else if (cmd.type === "scheduleMaxFinalize") {
            clearTimer("max");
            maxTimer = window.setTimeout(() => {
              maxTimer = null;
              runFinalize();
            }, cmd.delayMs);
          } else if (cmd.type === "finalize") {
            if (cmd.unmatchedIds.length > 0) {
              reportUnmatchedAnnotations(lastFailures);
            }
            cleanup();
          }
        }
      };

      annotationMatchCleanupRef.current = cleanup;
      runCommands(initialTransition.commands);
      if (!isCurrent() || matchStateRef.current.status !== "watching") return;

      observer = new MutationObserver((mutations) => {
        if (!isCurrent() || matchStateRef.current.status !== "watching") return;
        if (!mutations.some(isMeaningfulAnnotationMutation)) return;
        const next = handleRelevantMutation(matchStateRef.current, Date.now());
        matchStateRef.current = next.state;
        runCommands(next.commands);
      });
      observe();
    },
    [activeRoot, disposeAnnotationMatching, persistAnchorRepairs],
  );

  const removeHighlight = useCallback(
    (id: string) => {
      if (activeRoot) removeHighlightRooted(activeRoot, id);
    },
    [activeRoot],
  );

  const updateHighlightColor = useCallback(
    (id: string, color: string) => {
      if (!activeRoot) return;
      const escaped = escapeAttrValue(id);
      const spans = activeRoot.querySelectorAll<HTMLSpanElement>(
        `span.highlighted-text[data-highlight-id="${escaped}"]`,
      );
      spans.forEach((span) => {
        span.style.backgroundColor = color;
        span.style.setProperty("--highlight-color", color);
      });
    },
    [activeRoot],
  );

  const scrollToHighlight = useCallback(
    (id: string) => {
      if (!activeRoot) return;
      try {
        const escaped = escapeAttrValue(id);
        const span = activeRoot.querySelector<HTMLSpanElement>(
          `[data-highlight-id="${escaped}"]`,
        );
        if (span) span.scrollIntoView({ behavior: "instant", block: "center" });
      } catch {
        // Ignore scroll errors on detached iframes.
      }
    },
    [activeRoot],
  );

  const getHighlightRect = useCallback(
    (id: string): DOMRect | null => {
      if (!activeDocument) return null;
      try {
        const rect = highlightBoundingRect(id, activeDocument);
        const iframeBounds = attachedFrameRef.current?.getBoundingClientRect();
        const left = rect.left + (iframeBounds?.left ?? 0);
        const top = rect.top + (iframeBounds?.top ?? 0);
        const translated = new DOMRect(left, top, rect.width, rect.height);

        if (
          iframeBounds
          && (translated.bottom < iframeBounds.top
            || translated.top > iframeBounds.bottom
            || translated.right < iframeBounds.left
            || translated.left > iframeBounds.right)
        ) {
          return null;
        }

        return translated;
      } catch {
        return null;
      }
    },
    [activeDocument],
  );

  return useMemo(
    () => ({
      frame: snapshot.frame,
      document: activeDocument,
      root: activeRoot,
      ready: activeReady,
      error: activeError,
      errorKind: activeErrorKind,
      title,
      framePath: framePathFromUrl(iframeUrl),
      frameSourceUrl,
      attachFrame,
      reportFrameError,
      reloadFrame,
      openInAnnotator,
      openOriginal,
      applyAnnotations,
      removeHighlight,
      updateHighlightColor,
      scrollToHighlight,
      getHighlightRect,
    }),
    [
      snapshot.frame,
      activeDocument,
      activeRoot,
      activeReady,
      activeError,
      activeErrorKind,
      title,
      iframeUrl,
      frameSourceUrl,
      attachFrame,
      reportFrameError,
      reloadFrame,
      openInAnnotator,
      openOriginal,
      applyAnnotations,
      removeHighlight,
      updateHighlightColor,
      scrollToHighlight,
      getHighlightRect,
    ],
  );
}
