import { findBestContentNode } from "../../browser/dom.ts";
import { INVISIBLE_TEXT_RE } from "../../core/annotation/model.ts";
import { splitTextIntoSentences } from "./tts.ts";

export const READ_ALOUD_STYLE_ID = "annotation-read-aloud-styles";
export const READ_ALOUD_HIGHLIGHT_NAME = "annotation-read-aloud";
export const READ_ALOUD_FALLBACK_ATTR = "data-annotation-read-aloud-active";

const READ_ALOUD_CSS = `
  ::highlight(${READ_ALOUD_HIGHLIGHT_NAME}) {
    background-color: rgba(59, 130, 246, 0.22);
    text-decoration: underline;
    text-decoration-color: rgba(37, 99, 235, 0.72);
    text-decoration-thickness: 2px;
  }

  html.annotation-dark-mode ::highlight(${READ_ALOUD_HIGHLIGHT_NAME}) {
    background-color: rgba(96, 165, 250, 0.28);
    text-decoration: underline;
    text-decoration-color: rgba(147, 197, 253, 0.85);
    text-decoration-thickness: 2px;
  }

  [${READ_ALOUD_FALLBACK_ATTR}="true"] {
    outline: 2px solid rgba(59, 130, 246, 0.55) !important;
    outline-offset: 2px !important;
    border-radius: 4px;
    background-color: rgba(59, 130, 246, 0.1) !important;
  }

  html.annotation-dark-mode [${READ_ALOUD_FALLBACK_ATTR}="true"] {
    outline-color: rgba(147, 197, 253, 0.65) !important;
    background-color: rgba(96, 165, 250, 0.14) !important;
  }
`;

const NON_SPOKEN_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "SVG",
  "IFRAME",
  "OBJECT",
  "CANVAS",
  "AUDIO",
  "VIDEO",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "OPTION",
]);

const BOILERPLATE_TAGS = new Set([
  "NAV",
  "FOOTER",
  "ASIDE",
]);

const BOILERPLATE_ROLES = new Set([
  "navigation",
  "banner",
  "contentinfo",
]);

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "CAPTION",
  "DD",
  "DETAILS",
  "DIALOG",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HGROUP",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

const BLOCK_DISPLAY_VALUES = new Set([
  "block",
  "list-item",
  "table",
  "table-row",
  "table-row-group",
  "table-header-group",
  "table-footer-group",
  "table-cell",
  "table-caption",
  "flex",
  "grid",
  "flow-root",
]);

const EXCLUDED_SELECTOR = [
  "script",
  "style",
  "noscript",
  "template",
  "[hidden]",
  ".MathJax_Preview",
  ".MJX_Assistive_MathML",
  "mjx-assistive-mml",
  ".katex-mathml",
  ".mw-editsection",
  ".headerlink",
].join(",");

const RENDERED_MATH_SELECTOR = "[data-mathml], .MathJax, .MathJax_CHTML, mjx-container, .katex";
const MATH_SEMANTIC_CLASS_RE = /\b(?:mi|mn|mo|mtext|ms|mspace)\b/;
const VINCULUM_ONLY_RE = /^[\s\u2212\-_]+$/;
const ASCII_SAFE_RE = /^[\x20-\x7e\t\n\r\f]*$/;

const GRAPHEME_SEGMENTER = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;

type IndexedChar = {
  char: string;
  startNode: Text;
  startOffset: number;
  endNode: Text;
  endOffset: number;
};

type CssHighlightRegistryLike = {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
};

type HighlightCtorLike = new (...ranges: AbstractRange[]) => unknown;

type WindowWithCustomHighlights = Window & {
  CSS?: { highlights?: CssHighlightRegistryLike };
  Highlight?: HighlightCtorLike;
};

export type ReadAloudSentence = {
  readonly index: number;
  readonly paragraphIndex: number;
  readonly text: string;
  readonly startNode: Text;
  readonly startOffset: number;
  readonly endNode: Text;
  readonly endOffset: number;
  readonly anchorElement: HTMLElement | null;
};

export type ReadAloudHighlighter = {
  readonly highlight: (
    sentence: ReadAloudSentence | null,
    options?: { readonly scroll?: boolean },
  ) => void;
  readonly clear: () => void;
  readonly dispose: () => void;
};

function safeComputedStyle(element: Element): CSSStyleDeclaration | null {
  try {
    return element.ownerDocument?.defaultView?.getComputedStyle(element) ?? null;
  } catch {
    return null;
  }
}

function isHiddenByStyle(style: CSSStyleDeclaration | null): boolean {
  if (!style) return false;
  return style.display === "none"
    || style.visibility === "hidden"
    || style.visibility === "collapse";
}

function isRenderedMathElement(element: Element): boolean {
  if (typeof element.matches !== "function") return false;
  return element.matches(RENDERED_MATH_SELECTOR);
}

function isDecorativeMathVinculum(node: Text, inMsqrt: boolean): boolean {
  if (!inMsqrt) return false;
  const value = node.nodeValue;
  if (!value || !VINCULUM_ONLY_RE.test(value)) return false;
  const parent = node.parentElement;
  if (!parent) return false;
  const className = parent.getAttribute?.("class") ?? "";
  if (MATH_SEMANTIC_CLASS_RE.test(className)) return false;
  const styleAttr = parent.getAttribute?.("style") ?? "";
  return styleAttr.includes("position: absolute") || value.includes("\u2212");
}

function isExcludedElement(
  element: Element,
  container: HTMLElement,
  inRenderedMath: boolean,
): boolean {
  const tag = element.tagName?.toUpperCase();
  if (tag && NON_SPOKEN_TAGS.has(tag)) return true;

  if (element !== container) {
    if (tag && BOILERPLATE_TAGS.has(tag)) return true;
    const role = element.getAttribute?.("role")?.trim().toLowerCase();
    if (role && BOILERPLATE_ROLES.has(role)) return true;
  }

  if (typeof element.hasAttribute === "function" && element.hasAttribute("hidden")) return true;
  if (typeof element.matches === "function") {
    if (element.matches(EXCLUDED_SELECTOR)) return true;
    if (!inRenderedMath && element.getAttribute?.("aria-hidden") === "true") return true;
  }

  return false;
}

function getGraphemeSegments(value: string): Array<{ segment: string; index: number }> {
  if (GRAPHEME_SEGMENTER) {
    const segments: Array<{ segment: string; index: number }> = [];
    for (const part of GRAPHEME_SEGMENTER.segment(value)) {
      segments.push({ segment: part.segment, index: part.index });
    }
    return segments;
  }

  const segments: Array<{ segment: string; index: number }> = [];
  let index = 0;
  for (const segment of value) {
    segments.push({ segment, index });
    index += segment.length;
  }
  return segments;
}

function appendTextToRun(node: Text, chars: IndexedChar[]): void {
  const value = node.nodeValue ?? "";
  if (!value) return;

  const pushSpace = (startOffset: number, endOffset: number) => {
    const previous = chars[chars.length - 1];
    if (!previous) return;
    if (previous.char === " ") {
      previous.endNode = node;
      previous.endOffset = endOffset;
    } else {
      chars.push({
        char: " ",
        startNode: node,
        startOffset,
        endNode: node,
        endOffset,
      });
    }
  };

  const pushChar = (char: string, startOffset: number, endOffset: number) => {
    chars.push({
      char,
      startNode: node,
      startOffset,
      endNode: node,
      endOffset,
    });
  };

  if (ASCII_SAFE_RE.test(value)) {
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if (code === 32 || code === 9 || code === 10 || code === 13 || code === 12) {
        pushSpace(i, i + 1);
      } else {
        pushChar(value[i], i, i + 1);
      }
    }
    return;
  }

  for (const { segment, index } of getGraphemeSegments(value)) {
    const normalized = segment.normalize("NFC").replace(INVISIBLE_TEXT_RE, "");
    const endOffset = index + segment.length;

    for (let i = 0; i < normalized.length; i++) {
      const char = normalized[i];
      if (/\s/u.test(char)) {
        pushSpace(index, endOffset);
      } else {
        pushChar(char, index, endOffset);
      }
    }
  }
}

function findAnchorElement(node: Text, container: HTMLElement): HTMLElement | null {
  let current = node.parentElement;
  while (current && current !== container) {
    if (BLOCK_TAGS.has(current.tagName.toUpperCase())) {
      return current;
    }
    current = current.parentElement;
  }
  return node.parentElement ?? container;
}

function extractSentencesFromContainer(
  doc: Document,
  container: HTMLElement,
): ReadAloudSentence[] {
  const sentences: ReadAloudSentence[] = [];
  const locale = doc.documentElement?.lang?.trim() || undefined;
  let currentRun: IndexedChar[] = [];
  let paragraphIndex = 0;

  const flushRun = () => {
    if (currentRun.length === 0) return;

    let startIdx = 0;
    let endIdx = currentRun.length;
    while (startIdx < endIdx && currentRun[startIdx].char === " ") startIdx++;
    while (endIdx > startIdx && currentRun[endIdx - 1].char === " ") endIdx--;

    if (startIdx < endIdx) {
      const slice = currentRun.slice(startIdx, endIdx);
      const blockText = slice.map((item) => item.char).join("");
      const spans = splitTextIntoSentences(blockText, { locale });
      let emittedInParagraph = 0;

      for (const span of spans) {
        const first = slice[span.start];
        const last = slice[span.end - 1];
        if (!first || !last) continue;

        sentences.push({
          index: sentences.length,
          paragraphIndex,
          text: span.text,
          startNode: first.startNode,
          startOffset: first.startOffset,
          endNode: last.endNode,
          endOffset: last.endOffset,
          anchorElement: findAnchorElement(first.startNode, container),
        });
        emittedInParagraph += 1;
      }

      if (emittedInParagraph > 0) {
        paragraphIndex += 1;
      }
    }

    currentRun = [];
  };

  const visit = (node: Node, inRenderedMath: boolean, inMsqrt: boolean): void => {
    if (node.nodeType === 3) {
      const textNode = node as Text;
      if (!isDecorativeMathVinculum(textNode, inMsqrt)) {
        appendTextToRun(textNode, currentRun);
      }
      return;
    }

    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.tagName.toUpperCase();

    if (tag === "BR") {
      flushRun();
      return;
    }

    const entersMath = !inRenderedMath && isRenderedMathElement(element);
    const nextInMath = inRenderedMath || entersMath;

    if (isExcludedElement(element, container, nextInMath)) return;

    let isBlock = false;
    if (!inRenderedMath) {
      const style = safeComputedStyle(element);
      if (isHiddenByStyle(style)) return;
      isBlock = BLOCK_TAGS.has(tag)
        || Boolean(style?.display && BLOCK_DISPLAY_VALUES.has(style.display));
    } else {
      const inlineStyle = (element as HTMLElement).style;
      if (
        inlineStyle
        && (inlineStyle.display === "none"
          || inlineStyle.visibility === "hidden"
          || inlineStyle.visibility === "collapse")
      ) {
        return;
      }
    }

    if (isBlock) flushRun();

    const nextInMsqrt = inMsqrt
      || (nextInMath && element.classList?.contains("msqrt"));

    for (let child = element.firstChild; child; child = child.nextSibling) {
      visit(child, nextInMath, nextInMsqrt);
    }

    if (isBlock) flushRun();
  };

  const rootInMath = isRenderedMathElement(container);
  for (let child = container.firstChild; child; child = child.nextSibling) {
    visit(child, rootInMath, false);
  }
  flushRun();

  return sentences;
}

export function extractDocumentSentences(
  doc: Document,
  root: HTMLElement,
): ReadAloudSentence[] {
  const isReadingMode = Boolean(doc.documentElement?.classList.contains("annotation-reading-mode"));
  const primaryContainer = !isReadingMode && root === doc.body
    ? findBestContentNode(root)
    : root;

  const sentences = extractSentencesFromContainer(doc, primaryContainer);
  if (sentences.length > 0 || primaryContainer === root) {
    return sentences;
  }

  return extractSentencesFromContainer(doc, root);
}

export function createSentenceRange(
  doc: Document,
  sentence: ReadAloudSentence,
): Range | null {
  if (!sentence.startNode.isConnected || !sentence.endNode.isConnected) {
    return null;
  }

  const startLength = sentence.startNode.nodeValue?.length ?? 0;
  const endLength = sentence.endNode.nodeValue?.length ?? 0;
  if (
    sentence.startOffset < 0
    || sentence.startOffset > startLength
    || sentence.endOffset < 0
    || sentence.endOffset > endLength
  ) {
    return null;
  }

  try {
    const range = doc.createRange();
    range.setStart(sentence.startNode, sentence.startOffset);
    range.setEnd(sentence.endNode, sentence.endOffset);
    return range;
  } catch {
    return null;
  }
}

const RANGE_START_TO_START = 0;
const RANGE_START_TO_END = 1;
const RANGE_END_TO_END = 2;
const RANGE_END_TO_START = 3;

export function findSentenceIndexForSelection(
  doc: Document,
  sentences: readonly ReadAloudSentence[],
): number {
  if (sentences.length === 0) return -1;

  const selection = doc.defaultView?.getSelection?.() ?? doc.getSelection?.();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return -1;
  }

  let selectedRange: Range;
  try {
    selectedRange = selection.getRangeAt(0);
  } catch {
    return -1;
  }

  for (let i = 0; i < sentences.length; i++) {
    const sentenceRange = createSentenceRange(doc, sentences[i]);
    if (!sentenceRange) continue;

    try {
      const startsBeforeSelectionEnds =
        sentenceRange.compareBoundaryPoints(RANGE_END_TO_START, selectedRange) < 0;
      const endsAfterSelectionStarts =
        sentenceRange.compareBoundaryPoints(RANGE_START_TO_END, selectedRange) > 0;
      if (startsBeforeSelectionEnds && endsAfterSelectionStarts) {
        return i;
      }
    } catch {
      // Ignore comparison errors if nodes moved across documents.
    }
  }

  return -1;
}

type CaretPositionLike = {
  readonly offsetNode: Node | null;
  readonly offset: number;
};

type DocumentWithCaretApis = Document & {
  caretPositionFromPoint?: (x: number, y: number) => CaretPositionLike | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

function caretRangeFromCoordinates(
  doc: Document,
  clientX: number,
  clientY: number,
): Range | null {
  const extendedDoc = doc as DocumentWithCaretApis;

  try {
    if (typeof extendedDoc.caretPositionFromPoint === "function") {
      const position = extendedDoc.caretPositionFromPoint(clientX, clientY);
      if (position?.offsetNode) {
        const range = doc.createRange();
        range.setStart(position.offsetNode, position.offset);
        range.collapse(true);
        return range;
      }
    }
  } catch {
    // Fall through to caretRangeFromPoint.
  }

  try {
    if (typeof extendedDoc.caretRangeFromPoint === "function") {
      const range = extendedDoc.caretRangeFromPoint(clientX, clientY);
      if (range) return range;
    }
  } catch {
    // Ignore unsupported coordinate queries.
  }

  return null;
}

function pointNearRect(rect: DOMRect, x: number, y: number, tolerance = 4): boolean {
  if (rect.width === 0 && rect.height === 0) return false;
  return (
    x >= rect.left - tolerance
    && x <= rect.right + tolerance
    && y >= rect.top - tolerance
    && y <= rect.bottom + tolerance
  );
}

/**
 * Resolves the sentence index corresponding to a double-click point or target
 * element inside the iframe document.
 */
export function findSentenceIndexAtPoint(
  doc: Document,
  sentences: readonly ReadAloudSentence[],
  clientX: number,
  clientY: number,
  target?: EventTarget | null,
): number {
  if (sentences.length === 0) return -1;

  // 1. Exact caret hit test (standard in modern browsers).
  const caretRange = caretRangeFromCoordinates(doc, clientX, clientY);
  if (caretRange) {
    for (let i = 0; i < sentences.length; i++) {
      const sentenceRange = createSentenceRange(doc, sentences[i]);
      if (!sentenceRange) continue;
      try {
        const afterOrAtStart =
          sentenceRange.compareBoundaryPoints(RANGE_START_TO_START, caretRange) <= 0;
        const beforeOrAtEnd =
          sentenceRange.compareBoundaryPoints(RANGE_END_TO_END, caretRange) >= 0;
        if (afterOrAtStart && beforeOrAtEnd) {
          return i;
        }
      } catch {
        // Ignore cross-tree comparison errors.
      }
    }
  }

  // 2. Hit test against each sentence's visual line rects (handles clicks on
  // trailing spaces or slightly outside glyph bounds).
  for (let i = 0; i < sentences.length; i++) {
    const sentenceRange = createSentenceRange(doc, sentences[i]);
    if (!sentenceRange) continue;
    try {
      const rects = typeof sentenceRange.getClientRects === "function"
        ? Array.from(sentenceRange.getClientRects())
        : [sentenceRange.getBoundingClientRect()];
      for (const rect of rects) {
        if (pointNearRect(rect, clientX, clientY)) {
          return i;
        }
      }
    } catch {
      // Ignore layout errors on detached ranges.
    }
  }

  // 3. Fallback to any active selection range created by the double-click.
  const selectedIdx = findSentenceIndexForSelection(doc, sentences);
  if (selectedIdx >= 0) return selectedIdx;

  // 4. Fallback to matching the clicked DOM node or its enclosing block element.
  const targetNode = target && typeof (target as Node).nodeType === "number"
    ? (target as Node)
    : null;
  if (targetNode) {
    for (let i = 0; i < sentences.length; i++) {
      const sentence = sentences[i];
      if (
        targetNode.contains(sentence.startNode)
        || targetNode.contains(sentence.endNode)
        || sentence.startNode.parentElement?.contains(targetNode)
      ) {
        return i;
      }
    }

    const targetElement = targetNode.nodeType === 1
      ? (targetNode as Element)
      : targetNode.parentElement;
    if (targetElement) {
      for (let i = 0; i < sentences.length; i++) {
        const anchor = sentences[i].anchorElement;
        if (anchor && (anchor === targetElement || anchor.contains(targetElement))) {
          return i;
        }
      }
    }
  }

  return -1;
}

function getSentenceRect(
  doc: Document,
  sentence: ReadAloudSentence,
): DOMRect | null {
  const range = createSentenceRange(doc, sentence);
  if (range) {
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return rect;
  }

  if (sentence.anchorElement?.isConnected) {
    const rect = sentence.anchorElement.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return rect;
  }

  return null;
}

export function findFirstVisibleSentenceIndex(
  doc: Document,
  sentences: readonly ReadAloudSentence[],
  topMargin = 56,
): number {
  if (sentences.length === 0) return -1;

  for (let i = 0; i < sentences.length; i++) {
    const rect = getSentenceRect(doc, sentences[i]);
    if (rect && rect.bottom > topMargin) {
      return i;
    }
  }

  return 0;
}

export function scrollSentenceIntoView(
  doc: Document,
  sentence: ReadAloudSentence,
): void {
  const frameWindow = doc.defaultView;
  const rect = getSentenceRect(doc, sentence);

  if (frameWindow && rect) {
    const viewportHeight = frameWindow.innerHeight || 0;
    const comfortableTop = 84;
    const comfortableBottom = Math.max(comfortableTop + 60, viewportHeight - 136);

    if (rect.top >= comfortableTop && rect.bottom <= comfortableBottom) {
      return;
    }

    const scrollingElement = doc.scrollingElement ?? doc.documentElement;
    const windowScrollable = Boolean(
      scrollingElement && scrollingElement.scrollHeight > viewportHeight + 2,
    );

    if (windowScrollable) {
      const targetOffset = Math.round(viewportHeight * 0.36);
      const targetTop = Math.max(0, frameWindow.scrollY + rect.top - targetOffset);
      try {
        frameWindow.scrollTo({ top: targetTop, behavior: "smooth" });
        return;
      } catch {
        // Fall through to scrollIntoView.
      }
    }
  }

  if (sentence.anchorElement?.isConnected) {
    try {
      sentence.anchorElement.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      try {
        sentence.anchorElement.scrollIntoView({ block: "center" });
      } catch {
        // Ignore scroll errors on detached documents.
      }
    }
  }
}

export function createReadAloudHighlighter(doc: Document): ReadAloudHighlighter {
  let styleElement: HTMLStyleElement | null = null;
  let createdStyle = false;
  let activeFallbackElement: HTMLElement | null = null;
  let disposed = false;

  const ensureStyle = () => {
    if (styleElement && styleElement.isConnected) return;
    const existing = doc.getElementById(READ_ALOUD_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      styleElement = existing;
      createdStyle = false;
      return;
    }

    const parent = doc.head ?? doc.documentElement;
    if (!parent) return;

    const style = doc.createElement("style");
    style.id = READ_ALOUD_STYLE_ID;
    style.textContent = READ_ALOUD_CSS;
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
      api?.registry.delete(READ_ALOUD_HIGHLIGHT_NAME);
    } catch {
      // Ignore highlight registry errors on detached iframes.
    }

    if (activeFallbackElement) {
      try {
        activeFallbackElement.removeAttribute(READ_ALOUD_FALLBACK_ATTR);
      } catch {
        // Ignore cleanup errors.
      }
      activeFallbackElement = null;
    }
  };

  const highlight = (
    sentence: ReadAloudSentence | null,
    options: { readonly scroll?: boolean } = {},
  ) => {
    if (disposed) return;
    clear();
    if (!sentence) return;

    ensureStyle();

    let highlightedRange = false;
    const api = getCustomHighlightApi();
    if (api) {
      const range = createSentenceRange(doc, sentence);
      if (range) {
        try {
          const highlightObj = new api.HighlightCtor(range);
          api.registry.set(READ_ALOUD_HIGHLIGHT_NAME, highlightObj);
          highlightedRange = true;
        } catch {
          highlightedRange = false;
        }
      }
    }

    if (!highlightedRange && sentence.anchorElement?.isConnected) {
      try {
        sentence.anchorElement.setAttribute(READ_ALOUD_FALLBACK_ATTR, "true");
        activeFallbackElement = sentence.anchorElement;
      } catch {
        // Ignore attribute errors on detached elements.
      }
    }

    if (options.scroll) {
      scrollSentenceIntoView(doc, sentence);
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

  return { highlight, clear, dispose };
}
