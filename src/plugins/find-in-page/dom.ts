import {
  buildRangeFromIndexedCharacters,
  getCachedTextIndex,
  type TextIndex,
} from "../../browser/dom.ts";
import {
  findTextMatches,
  MAX_FIND_MATCHES,
  type FindInPageOptions,
} from "./search.ts";

export const FIND_STYLE_ID = "annotation-find-in-page-styles";
export const FIND_MATCH_HIGHLIGHT_NAME = "annotation-find-match";
export const FIND_ACTIVE_HIGHLIGHT_NAME = "annotation-find-active";
export const FIND_FALLBACK_ACTIVE_ATTR = "data-annotation-find-active";

const FIND_IN_PAGE_CSS = `
  ::highlight(${FIND_MATCH_HIGHLIGHT_NAME}) {
    background-color: rgba(250, 204, 21, 0.38);
    color: inherit;
  }

  ::highlight(${FIND_ACTIVE_HIGHLIGHT_NAME}) {
    background-color: rgba(249, 115, 22, 0.62);
    color: #0f172a;
    text-decoration: underline;
    text-decoration-color: rgba(194, 65, 12, 0.85);
    text-decoration-thickness: 2px;
  }

  html.annotation-dark-mode ::highlight(${FIND_MATCH_HIGHLIGHT_NAME}) {
    background-color: rgba(250, 204, 21, 0.28);
    color: inherit;
  }

  html.annotation-dark-mode ::highlight(${FIND_ACTIVE_HIGHLIGHT_NAME}) {
    background-color: rgba(251, 146, 60, 0.56);
    color: #ffffff;
    text-decoration: underline;
    text-decoration-color: rgba(253, 186, 116, 0.92);
    text-decoration-thickness: 2px;
  }

  [${FIND_FALLBACK_ACTIVE_ATTR}="true"] {
    outline: 2px solid rgba(249, 115, 22, 0.72) !important;
    outline-offset: 2px !important;
    border-radius: 4px;
    background-color: rgba(250, 204, 21, 0.18) !important;
  }

  html.annotation-dark-mode [${FIND_FALLBACK_ACTIVE_ATTR}="true"] {
    outline-color: rgba(251, 146, 60, 0.82) !important;
    background-color: rgba(250, 204, 21, 0.16) !important;
  }
`;

type CssHighlightRegistryLike = {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
};

type HighlightCtorLike = new (...ranges: AbstractRange[]) => unknown;

type WindowWithCustomHighlights = Window & {
  CSS?: { highlights?: CssHighlightRegistryLike };
  Highlight?: HighlightCtorLike;
};

export type FindMatchTarget = {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly range: Range;
  readonly anchorElement: HTMLElement | null;
};

export type FindSearchSnapshot = {
  readonly matches: readonly FindMatchTarget[];
  readonly truncated: boolean;
};

export type FindInPageHighlighter = {
  readonly render: (
    matches: readonly FindMatchTarget[],
    activeIndex: number,
    options?: { readonly scroll?: boolean },
  ) => void;
  readonly clear: () => void;
  readonly dispose: () => void;
};

function anchorElementForRange(range: Range): HTMLElement | null {
  const container = range.startContainer;
  if (container.nodeType === 1) return container as HTMLElement;
  return container.parentElement;
}

export function buildDocumentTextIndex(root: HTMLElement): TextIndex | null {
  try {
    return getCachedTextIndex(root);
  } catch {
    return null;
  }
}

export function findMatchesInDocument(
  doc: Document,
  root: HTMLElement,
  query: string,
  options: FindInPageOptions,
  cachedIndex?: TextIndex | null,
  maxMatches = MAX_FIND_MATCHES,
): FindSearchSnapshot {
  const index = cachedIndex ?? buildDocumentTextIndex(root);
  if (!index) {
    return { matches: [], truncated: false };
  }

  const { matches: spans, truncated } = findTextMatches(index.text, query, options, maxMatches);
  if (spans.length === 0) {
    return { matches: [], truncated: false };
  }

  const matches: FindMatchTarget[] = [];
  for (const span of spans) {
    const range = buildRangeFromIndexedCharacters(
      doc,
      index.characters,
      span.start,
      span.end,
    );
    if (!range) continue;

    matches.push({
      index: matches.length,
      start: span.start,
      end: span.end,
      range,
      anchorElement: anchorElementForRange(range),
    });
  }

  return { matches, truncated };
}

function getMatchRect(match: FindMatchTarget): DOMRect | null {
  if (match.range.startContainer.isConnected && match.range.endContainer.isConnected) {
    try {
      const rect = match.range.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) return rect;
    } catch {
      // Fall through to anchor element.
    }
  }

  if (match.anchorElement?.isConnected) {
    const rect = match.anchorElement.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return rect;
  }

  return null;
}

/**
 * Picks the first match visible at or below the current viewport top so typing
 * a search query jumps forward from the reader's current scroll position rather
 * than forcing them back to the top of a long document.
 */
export function findInitialMatchIndex(
  matches: readonly FindMatchTarget[],
  topMargin = 56,
): number {
  if (matches.length === 0) return -1;

  for (let i = 0; i < matches.length; i++) {
    const rect = getMatchRect(matches[i]);
    if (rect && rect.bottom > topMargin) {
      return i;
    }
  }

  return 0;
}

export function scrollFindMatchIntoView(
  doc: Document,
  match: FindMatchTarget,
): void {
  const frameWindow = doc.defaultView;
  const rect = getMatchRect(match);

  if (frameWindow && rect) {
    const viewportHeight = frameWindow.innerHeight || 0;
    const comfortableTop = 92;
    const comfortableBottom = Math.max(comfortableTop + 60, viewportHeight - 96);

    if (rect.top >= comfortableTop && rect.bottom <= comfortableBottom) {
      return;
    }

    const scrollingElement = doc.scrollingElement ?? doc.documentElement;
    const windowScrollable = Boolean(
      scrollingElement && scrollingElement.scrollHeight > viewportHeight + 2,
    );

    if (windowScrollable) {
      const targetOffset = Math.round(viewportHeight * 0.4);
      const targetTop = Math.max(0, frameWindow.scrollY + rect.top - targetOffset);
      try {
        frameWindow.scrollTo({ top: targetTop, behavior: "smooth" });
        return;
      } catch {
        // Fall through to scrollIntoView.
      }
    }
  }

  if (match.anchorElement?.isConnected) {
    try {
      match.anchorElement.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      try {
        match.anchorElement.scrollIntoView({ block: "center" });
      } catch {
        // Ignore scroll errors on detached documents.
      }
    }
  }
}

export function readSelectedFindText(doc: Document): string {
  const selection = doc.defaultView?.getSelection?.() ?? doc.getSelection?.();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return "";
  const raw = selection.toString().replace(/\s+/g, " ").trim();
  if (!raw || raw.length > 120) return "";
  return raw;
}

export function createFindInPageHighlighter(doc: Document): FindInPageHighlighter {
  let styleElement: HTMLStyleElement | null = null;
  let createdStyle = false;
  let activeFallbackElement: HTMLElement | null = null;
  let disposed = false;

  const ensureStyle = () => {
    if (styleElement && styleElement.isConnected) return;
    const existing = doc.getElementById(FIND_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      styleElement = existing;
      createdStyle = false;
      return;
    }

    const parent = doc.head ?? doc.documentElement;
    if (!parent) return;

    const style = doc.createElement("style");
    style.id = FIND_STYLE_ID;
    style.textContent = FIND_IN_PAGE_CSS;
    parent.appendChild(style);
    styleElement = style;
    createdStyle = true;
  };

  const getCustomHighlightApi = (): {
    registry: CssHighlightRegistryLike;
    HighlightCtor: HighlightCtorLike;
  } | null => {
    const win = doc.defaultView as WindowWithCustomHighlights | null;
    const registry = win?.CSS?.highlights;
    const HighlightCtor = win?.Highlight;
    if (registry && typeof registry.set === "function" && typeof HighlightCtor === "function") {
      return { registry, HighlightCtor };
    }
    return null;
  };

  const clear = () => {
    try {
      const api = getCustomHighlightApi();
      api?.registry.delete(FIND_MATCH_HIGHLIGHT_NAME);
      api?.registry.delete(FIND_ACTIVE_HIGHLIGHT_NAME);
    } catch {
      // Ignore highlight registry errors on detached iframes.
    }

    if (activeFallbackElement) {
      try {
        activeFallbackElement.removeAttribute(FIND_FALLBACK_ACTIVE_ATTR);
      } catch {
        // Ignore cleanup errors.
      }
      activeFallbackElement = null;
    }
  };

  const render = (
    matches: readonly FindMatchTarget[],
    activeIndex: number,
    options: { readonly scroll?: boolean } = {},
  ) => {
    if (disposed) return;
    clear();
    if (matches.length === 0) return;

    ensureStyle();

    const activeMatch = activeIndex >= 0 && activeIndex < matches.length
      ? matches[activeIndex]
      : null;

    let renderedCustomHighlights = false;
    const api = getCustomHighlightApi();
    if (api) {
      try {
        const inactiveRanges: Range[] = [];
        for (let i = 0; i < matches.length; i++) {
          const item = matches[i];
          if (!item.range.startContainer.isConnected || !item.range.endContainer.isConnected) {
            continue;
          }
          if (i !== activeIndex) {
            inactiveRanges.push(item.range);
          }
        }

        if (inactiveRanges.length > 0) {
          api.registry.set(FIND_MATCH_HIGHLIGHT_NAME, new api.HighlightCtor(...inactiveRanges));
        }

        if (
          activeMatch
          && activeMatch.range.startContainer.isConnected
          && activeMatch.range.endContainer.isConnected
        ) {
          api.registry.set(FIND_ACTIVE_HIGHLIGHT_NAME, new api.HighlightCtor(activeMatch.range));
        }
        renderedCustomHighlights = true;
      } catch {
        renderedCustomHighlights = false;
      }
    }

    if (!renderedCustomHighlights && activeMatch?.anchorElement?.isConnected) {
      try {
        activeMatch.anchorElement.setAttribute(FIND_FALLBACK_ACTIVE_ATTR, "true");
        activeFallbackElement = activeMatch.anchorElement;
      } catch {
        // Ignore fallback attribute errors.
      }
    }

    if (options.scroll && activeMatch) {
      scrollFindMatchIntoView(doc, activeMatch);
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clear();
    if (createdStyle && styleElement) {
      try {
        styleElement.remove();
      } catch {
        // Ignore cleanup errors.
      }
    }
    styleElement = null;
  };

  return { render, clear, dispose };
}
