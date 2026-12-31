export type TocHeading = {
  readonly id: string;
  readonly level: number;
  readonly text: string;
  readonly index: number;
};

export type TocSnapshot = {
  readonly headings: readonly TocHeading[];
  readonly activeHeadingId: string | null;
  readonly headingPath: readonly TocHeading[];
};

export type TableOfContentsTracker = {
  readonly scrollToHeading: (id: string) => void;
  readonly dispose: () => void;
};

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";
const IGNORED_ANCESTOR_SELECTOR = "[hidden], [aria-hidden='true'], script, style, noscript, template";
const IGNORED_CHILD_SELECTOR = "[aria-hidden='true'], .mw-editsection, .headerlink, script, style, noscript, template";
const PERMALINK_SYMBOL_PATTERN = /^[#¶§🔗]+$/;
const DEFAULT_ACTIVATION_OFFSET_PX = 96;
const DEFAULT_SCROLL_TOP_OFFSET_PX = 76;
const MUTATION_DEBOUNCE_MS = 200;
const MANUAL_SCROLL_LOCK_MS = 550;

export function extractHeadingText(element: Element): string {
  const clone = element.cloneNode(true) as Element;

  clone.querySelectorAll(IGNORED_CHILD_SELECTOR).forEach((node) => node.remove());
  clone.querySelectorAll("a").forEach((anchor) => {
    const text = anchor.textContent?.trim() ?? "";
    if (!text || PERMALINK_SYMBOL_PATTERN.test(text)) {
      anchor.remove();
    }
  });

  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function isHeadingHidden(doc: Document, element: HTMLElement): boolean {
  if (element.hidden || element.getAttribute("aria-hidden") === "true") return true;
  if (element.closest(IGNORED_ANCESTOR_SELECTOR)) return true;

  try {
    const style = doc.defaultView?.getComputedStyle(element);
    if (style && (style.display === "none" || style.visibility === "hidden")) {
      return true;
    }
  } catch {
    // Ignore computed style errors on detached documents.
  }

  return false;
}

export function extractDocumentHeadings(
  doc: Document,
  root: HTMLElement,
): {
  readonly headings: readonly TocHeading[];
  readonly elementsById: ReadonlyMap<string, HTMLElement>;
} {
  const rawHeadings = Array.from(root.querySelectorAll<HTMLElement>(HEADING_SELECTOR));
  const headings: TocHeading[] = [];
  const elementsById = new Map<string, HTMLElement>();

  for (const element of rawHeadings) {
    if (isHeadingHidden(doc, element)) continue;
    const text = extractHeadingText(element);
    if (!text) continue;

    const level = Number.parseInt(element.tagName.slice(1), 10);
    if (!Number.isFinite(level) || level < 1 || level > 6) continue;

    const index = headings.length;
    const rawId = element.id.trim();
    const id = rawId && !elementsById.has(rawId) ? rawId : `toc-heading-${index}`;

    headings.push({ id, level, text, index });
    elementsById.set(id, element);
  }

  return { headings, elementsById };
}

/**
 * Computes the active ancestor heading path ending at `headings[activeIndex]`.
 * Uses a monotonic heading-level stack so skipped levels (e.g., H1 -> H3 -> H2)
 * resolve cleanly without breaking hierarchy.
 */
export function computeHeadingPath(
  headings: readonly TocHeading[],
  activeIndex: number,
): readonly TocHeading[] {
  if (headings.length === 0 || activeIndex < 0 || activeIndex >= headings.length) {
    return [];
  }

  const stack: TocHeading[] = [];
  for (let i = 0; i <= activeIndex; i++) {
    const heading = headings[i];
    while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
      stack.pop();
    }
    stack.push(heading);
  }
  return stack;
}

/**
 * Picks the active heading index from viewport-relative `top` coordinates.
 * Returns the last heading whose top has reached or passed `activationOffset`,
 * falling back to `0` when the viewport is above the first heading.
 */
export function findActiveHeadingIndex(
  tops: readonly number[],
  activationOffset = DEFAULT_ACTIVATION_OFFSET_PX,
): number {
  if (tops.length === 0) return -1;

  let active = -1;
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= activationOffset) {
      active = i;
    } else if (active !== -1) {
      break;
    }
  }

  return active === -1 ? 0 : active;
}

export function scrollHeadingIntoView(
  doc: Document,
  element: HTMLElement,
  topOffset = DEFAULT_SCROLL_TOP_OFFSET_PX,
): void {
  const frameWindow = doc.defaultView;
  const scrollingElement = doc.scrollingElement ?? doc.documentElement;
  const windowScrollable = Boolean(
    frameWindow
    && scrollingElement
    && scrollingElement.scrollHeight > frameWindow.innerHeight + 2,
  );

  try {
    if (frameWindow && windowScrollable) {
      const rect = element.getBoundingClientRect();
      const targetTop = Math.max(0, frameWindow.scrollY + rect.top - topOffset);
      frameWindow.scrollTo({ top: targetTop, behavior: "smooth" });
      return;
    }
    element.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch {
    try {
      element.scrollIntoView({ block: "center" });
    } catch {
      // Ignore scroll errors on detached documents.
    }
  }
}

function sameHeadings(a: readonly TocHeading[], b: readonly TocHeading[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].level !== b[i].level || a[i].text !== b[i].text) {
      return false;
    }
  }
  return true;
}

export function startTableOfContentsTracker(
  doc: Document,
  root: HTMLElement,
  onUpdate: (snapshot: TocSnapshot) => void,
): TableOfContentsTracker {
  const frameWindow = doc.defaultView;
  let headings: readonly TocHeading[] = [];
  let elementsById: ReadonlyMap<string, HTMLElement> = new Map();
  let activeIndex = -1;
  let disposed = false;
  let scrollFrameId: number | null = null;
  let mutationTimerId: number | null = null;
  let manualLockUntil = 0;

  const emit = () => {
    const activeHeadingId = activeIndex >= 0 && activeIndex < headings.length
      ? headings[activeIndex].id
      : null;
    const headingPath = computeHeadingPath(headings, activeIndex);
    onUpdate({ headings, activeHeadingId, headingPath });
  };

  const computeCurrentActiveIndex = (): number => {
    if (headings.length === 0) return -1;
    const tops: number[] = [];
    for (const heading of headings) {
      const el = elementsById.get(heading.id);
      tops.push(el ? el.getBoundingClientRect().top : Number.POSITIVE_INFINITY);
    }
    return findActiveHeadingIndex(tops, DEFAULT_ACTIVATION_OFFSET_PX);
  };

  const syncActiveFromScroll = (forceEmit = false) => {
    if (disposed) return;
    if (!forceEmit && Date.now() < manualLockUntil) return;

    const nextActive = computeCurrentActiveIndex();
    if (forceEmit || nextActive !== activeIndex) {
      activeIndex = nextActive;
      emit();
    }
  };

  const refreshHeadings = (forceEmit = false) => {
    if (disposed) return;
    const extracted = extractDocumentHeadings(doc, root);
    const headingsChanged = !sameHeadings(headings, extracted.headings);
    headings = extracted.headings;
    elementsById = extracted.elementsById;

    const nextActive = computeCurrentActiveIndex();
    if (forceEmit || headingsChanged || nextActive !== activeIndex) {
      activeIndex = nextActive;
      emit();
    }
  };

  const setTimer = frameWindow
    ? (fn: () => void, ms: number) => frameWindow.setTimeout(fn, ms)
    : (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms) as unknown as number;
  const clearTimer = frameWindow
    ? (id: number) => frameWindow.clearTimeout(id)
    : (id: number) => globalThis.clearTimeout(id);

  const scheduleScrollSync = () => {
    if (disposed || scrollFrameId !== null) return;
    const raf = frameWindow?.requestAnimationFrame?.bind(frameWindow)
      ?? globalThis.requestAnimationFrame?.bind(globalThis);
    if (raf) {
      scrollFrameId = raf(() => {
        scrollFrameId = null;
        syncActiveFromScroll(false);
      });
    } else {
      syncActiveFromScroll(false);
    }
  };

  const scheduleHeadingRefresh = () => {
    if (disposed || mutationTimerId !== null) return;
    mutationTimerId = setTimer(() => {
      mutationTimerId = null;
      refreshHeadings(false);
    }, MUTATION_DEBOUNCE_MS);
  };

  refreshHeadings(true);

  const listenerOptions: AddEventListenerOptions = { capture: true, passive: true };
  frameWindow?.addEventListener("scroll", scheduleScrollSync, listenerOptions);
  frameWindow?.addEventListener("resize", scheduleScrollSync, { passive: true });
  doc.addEventListener("scroll", scheduleScrollSync, listenerOptions);

  const ObserverCtor = frameWindow?.MutationObserver ?? globalThis.MutationObserver;
  const observer = ObserverCtor
    ? new ObserverCtor((mutations) => {
        for (const mutation of mutations) {
          if (mutation.type === "childList" || mutation.type === "characterData") {
            scheduleHeadingRefresh();
            return;
          }
        }
      })
    : null;

  try {
    observer?.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  } catch {
    // Ignore observer failures on detached documents.
  }

  const scrollToHeading = (id: string) => {
    if (disposed) return;
    const element = elementsById.get(id);
    if (!element) return;

    const idx = headings.findIndex((heading) => heading.id === id);
    if (idx !== -1) {
      manualLockUntil = Date.now() + MANUAL_SCROLL_LOCK_MS;
      if (idx !== activeIndex) {
        activeIndex = idx;
        emit();
      }
    }
    scrollHeadingIntoView(doc, element, DEFAULT_SCROLL_TOP_OFFSET_PX);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    observer?.disconnect();
    frameWindow?.removeEventListener("scroll", scheduleScrollSync, listenerOptions);
    frameWindow?.removeEventListener("resize", scheduleScrollSync);
    doc.removeEventListener("scroll", scheduleScrollSync, listenerOptions);
    if (scrollFrameId !== null) {
      const cancelRaf = frameWindow?.cancelAnimationFrame?.bind(frameWindow)
        ?? globalThis.cancelAnimationFrame?.bind(globalThis);
      cancelRaf?.(scrollFrameId);
      scrollFrameId = null;
    }
    if (mutationTimerId !== null) {
      clearTimer(mutationTimerId);
      mutationTimerId = null;
    }
  };

  return { scrollToHeading, dispose };
}
