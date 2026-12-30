import {
  INVISIBLE_TEXT_RE,
  createTextAnchorModel,
  durableTextAnchorsEqual,
  findOccurrences,
  findTextAnchorRange,
  normalizeAnchorText,
} from '../core/annotation/model/index.ts';
import { sanitizeAnnotationHtml } from '../core/annotation/dom/sanitizeHtml.ts';

export {
  findTextAnchorMatch,
  findTextAnchorRange,
  normalizeAnchorText,
} from '../core/annotation/model/index.ts';

const EXCLUDED_TEXT_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
]);

const NON_WRAPPABLE_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'IFRAME',
  'OBJECT',
  'CANVAS',
  'TEXTAREA',
  'SELECT',
  'OPTION',
]);

const STRUCTURAL_PARENT_TAGS = new Set([
  'TABLE',
  'THEAD',
  'TBODY',
  'TFOOT',
  'TR',
  'COLGROUP',
  'UL',
  'OL',
  'DL',
  'SELECT',
  'OPTGROUP',
]);

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'CAPTION',
  'DD',
  'DETAILS',
  'DIALOG',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'FORM',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HGROUP',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SUMMARY',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);

const BLOCK_DISPLAY_VALUES = new Set([
  'block',
  'list-item',
  'table',
  'table-row',
  'table-row-group',
  'table-header-group',
  'table-footer-group',
  'table-cell',
  'table-caption',
  'flex',
  'grid',
  'flow-root',
]);

const EXCLUDED_TEXT_SELECTOR = [
  'script',
  'style',
  'noscript',
  'template',
  '[hidden]',
  '.MathJax_Preview',
  '.MJX_Assistive_MathML',
  'mjx-assistive-mml',
  '.katex-mathml',
].join(',');

const RENDERED_MATH_SELECTOR = '[data-mathml], .MathJax, .MathJax_CHTML, mjx-container, .katex';
const MATH_SEMANTIC_CLASS_RE = /\b(?:mi|mn|mo|mtext|ms|mspace)\b/;
const VINCULUM_ONLY_RE = /^[\s\u2212\-_]+$/;
const ASCII_SAFE_RE = /^[\x20-\x7e\t\n\r\f]*$/;

const GRAPHEME_SEGMENTER = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

export function convertRangeToHtml(range: Range): string {
  const clonedRange = range.cloneRange();
  const fragment = clonedRange.cloneContents();
  const tempDiv = document.createElement('div');
  tempDiv.appendChild(fragment);

  return tempDiv.innerHTML;
}

function safeComputedStyle(element: Element): CSSStyleDeclaration | null {
  try {
    return element.ownerDocument?.defaultView?.getComputedStyle(element) ?? null;
  } catch {
    return null;
  }
}

function isHiddenByStyle(style: CSSStyleDeclaration | null): boolean {
  if (!style) return false;
  return style.display === 'none'
    || style.visibility === 'hidden'
    || style.visibility === 'collapse';
}

function isExcludedElement(element: Element, inRenderedMath: boolean): boolean {
  const tag = element.tagName?.toUpperCase();
  if (tag && EXCLUDED_TEXT_TAGS.has(tag)) return true;
  if (typeof element.hasAttribute === 'function' && element.hasAttribute('hidden')) return true;
  if (typeof element.matches === 'function') {
    if (element.matches(EXCLUDED_TEXT_SELECTOR)) return true;
    if (!inRenderedMath && element.getAttribute?.('aria-hidden') === 'true') return true;
  }
  return false;
}

function isRenderedMathElement(element: Element): boolean {
  if (typeof element.matches !== 'function') return false;
  return element.matches(RENDERED_MATH_SELECTOR);
}

function visibleContentLength(root: Element): number {
  let total = 0;

  const visit = (node: Node, inRenderedMath: boolean): void => {
    if (node.nodeType === 3) {
      const value = (node as Text).nodeValue;
      if (value) total += value.trim().length;
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const entersMath = !inRenderedMath && isRenderedMathElement(el);
    const nextInMath = inRenderedMath || entersMath;
    if (isExcludedElement(el, nextInMath)) return;
    if (!inRenderedMath) {
      if (isHiddenByStyle(safeComputedStyle(el))) return;
    } else {
      const inlineStyle = (el as HTMLElement).style;
      if (
        inlineStyle
        && (inlineStyle.display === 'none'
          || inlineStyle.visibility === 'hidden'
          || inlineStyle.visibility === 'collapse')
      ) {
        return;
      }
    }
    for (let child = el.firstChild; child; child = child.nextSibling) {
      visit(child, nextInMath);
    }
  };

  visit(root, false);
  return total;
}

function hasSignificantSiblingProse(parent: HTMLElement, dominantChild: HTMLElement): boolean {
  let siblingProseChars = 0;
  for (const child of Array.from(parent.children)) {
    if (child === dominantChild) continue;
    const tag = child.tagName.toUpperCase();
    if (EXCLUDED_TEXT_TAGS.has(tag) || tag === 'HEADER' || tag === 'FOOTER' || tag === 'NAV' || tag === 'ASIDE') {
      continue;
    }
    // Never descend past the container that owns the article's primary <h1> heading.
    if (tag === 'H1' && visibleContentLength(child) > 0) return true;

    const idAndClass = `${child.id || ''} ${child.getAttribute('class') || ''}`.toLowerCase();
    if (/(?:^|[\s_-])(?:header|footer|nav|sidebar|banner|copyright|cookie|consent)(?:$|[\s_-])/.test(idAndClass)) {
      continue;
    }

    if (tag === 'P' || child.querySelector?.('p')) {
      siblingProseChars += visibleContentLength(child);
      if (siblingProseChars >= 400) return true;
    }
  }
  return false;
}

/**
 * Find the deepest content container under `root` such that no single direct
 * visible child accounts for more than `threshold` fraction of visible text,
 * excluding non-content elements (`<script>`, `<style>`, hidden subtrees) and
 * stopping before dropping an article's `<h1>` heading or sibling prose.
 */
export function findBestContentNode(
  root: HTMLElement,
  threshold: number = 0.9,
  minTotal: number = 20,
): HTMLElement {
  let current: HTMLElement = root;

  while (true) {
    const currentTextLen = visibleContentLength(current);
    if (currentTextLen < minTotal) return current;

    let dominantChild: HTMLElement | null = null;
    for (const child of Array.from(current.children)) {
      if (isExcludedElement(child, false)) continue;
      if (isHiddenByStyle(safeComputedStyle(child))) continue;
      const childTextLen = visibleContentLength(child);
      if (currentTextLen > 0 && (childTextLen / currentTextLen) > threshold) {
        dominantChild = child as HTMLElement;
        break;
      }
    }

    if (!dominantChild || hasSignificantSiblingProse(current, dominantChild)) {
      return current;
    }

    current = dominantChild;
  }
}

/**
 * Clean HTML content by removing unnecessary elements, normalizing whitespace, and preserving math sources.
 * This function is particularly useful for preparing HTML content for annotation or storage.
 *
 * @param html The HTML string to be cleaned.
 * @returns An object containing the cleaned HTML and any collected math sources.
 */
export function cleanHtml(html: string): { html: string; mathSource?: string } {
  if (!html.trim()) return { html: '' };

  // Parse the HTML string into a DOM element
  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = html;
  const clone = tempDiv.cloneNode(true) as HTMLElement;

  // Annotation wrappers are presentation-only and must never leak into saved
  // excerpts (notably when an existing highlight is resized across another
  // highlight). Keep their contents and discard only annotator-owned markup.
  clone.querySelectorAll('span.highlighted-text[data-highlight-id]').forEach((span) => {
    span.replaceWith(...Array.from(span.childNodes));
  });

  // Remove only the noisy/assistive MathJax elements that interfere with
  // saving/re-processing. Preserve core rendered output (e.g. .MathJax,
  // .katex) and <math> nodes so the Dashboard can display already-rendered
  // math or re-run the renderer when needed.
  const toRemoveSelectors = [
    '.MathJax_Preview',
    '.MJX_Assistive_MathML',
    'mjx-assistive-mml',
  ];
  toRemoveSelectors.forEach((selector) => {
    clone.querySelectorAll(selector).forEach((el) => el.remove());
  });

  // Collect math sources from various places
  const mathSources: string[] = [];

  // For script[type="math/tex"], remove MathJax-assigned ids to allow re-processing
  // Replace script[type="math/..."] with placeholder spans and remember
  // the wrapped math text (e.g. $...$ or $$...$$). We'll later inject the
  // math text back after whitespace normalization so KaTeX can find it.
  const mathMap: string[] = [];
  Array.from(clone.querySelectorAll('script[type^="math/"]')).forEach((script) => {
    try {
      const scriptId = script.getAttribute('id');
      script.removeAttribute('id');
      const raw = (script.textContent || '').trim();
      if (!raw) {
        script.remove();
        return;
      }

      mathSources.push(raw);

      const typeAttr = (script.getAttribute('type') || '').toLowerCase();
      let isDisplay = /mode\s*=\s*display/.test(typeAttr) || /^\\\[/.test(raw) || /^\$\$/.test(raw);

      if (!isDisplay && scriptId) {
        const mathJaxElement = clone.querySelector(`[id="${scriptId}-Frame"]`);
        if (mathJaxElement && mathJaxElement.classList.contains('mjx-display')) {
          isDisplay = true;
        }
      }

      const wrapped = isDisplay ? `$$ ${raw} $$` : `$ ${raw} $`;
      mathMap.push(wrapped);

      const placeholder = document.createElement('span');
      placeholder.setAttribute('data-math-placeholder', String(mathMap.length - 1));
      script.parentNode?.replaceChild(placeholder, script);
    } catch {
      try { script.remove(); } catch { /* ignore */ }
    }
  });

  Array.from(clone.querySelectorAll('annotation')).forEach((ann) => {
    const content = (ann.textContent || '').trim();
    if (content) mathSources.push(content);
  });

  Array.from(clone.querySelectorAll('[data-mathml]')).forEach((el) => {
    const mathml = (el.getAttribute('data-mathml') || '').trim();
    if (mathml) mathSources.push(mathml);
  });

  const hasMathScript = clone.querySelector('[data-math-placeholder]');
  const hasMathML = clone.querySelector('math');
  const hasRenderedMath = clone.querySelector('[class*="MathJax"], [class*="mjx-"], .katex, [data-mathml]');
  if (hasMathScript || hasMathML || hasRenderedMath) {
    clone.querySelectorAll('[class*="MathJax"], [class*="mjx-"], .katex, .katex-display, span.math, [data-mathml], [id^="MathJax-"]').forEach((el) => el.remove());
  }

  const allElements = clone.querySelectorAll('*');
  allElements.forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      if (attr.name.startsWith('on')
        || attr.name === 'javascript:'
        || attr.name === 'data-react'
        || attr.name.startsWith('data-testid')) {
        el.removeAttribute(attr.name);
      }
    });
  });

  const normalized = clone.innerHTML.replace(/\s+/g, ' ').trim();

  const finalDiv = document.createElement('div');
  finalDiv.innerHTML = normalized;

  Array.from(finalDiv.querySelectorAll('[data-math-placeholder]')).forEach((ph) => {
    const id = ph.getAttribute('data-math-placeholder');
    if (!id) return;
    const idx = Number(id);
    const mathText = mathMap[idx];
    if (mathText == null) return;
    ph.parentNode?.replaceChild(document.createTextNode(mathText), ph);
  });

  const finalHtml = sanitizeAnnotationHtml(finalDiv.innerHTML.trim());
  const mathSource = mathSources.length > 0 ? mathSources.join('\n') : undefined;

  return { html: finalHtml, mathSource };
}

type IndexedCharacter = {
  char: string;
  startNode: Text;
  startOffset: number;
  endNode: Text;
  endOffset: number;
};

export type TextIndex = {
  root: HTMLElement;
  text: string;
  characters: IndexedCharacter[];
};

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

function isDecorativeMathVinculum(node: Text, inMsqrt: boolean): boolean {
  if (!inMsqrt) return false;
  const value = node.nodeValue;
  if (!value || !VINCULUM_ONLY_RE.test(value)) return false;
  const parent = node.parentElement;
  if (!parent) return false;
  const className = parent.getAttribute?.('class') ?? '';
  if (MATH_SEMANTIC_CLASS_RE.test(className)) return false;
  // MathJax v2 HTML-CSS draws square-root overbars using absolutely positioned
  // unclassed spans containing U+2212 minus signs.
  const styleAttr = parent.getAttribute?.('style') ?? '';
  return styleAttr.includes('position: absolute') || value.includes('\u2212');
}

function appendTextNodeToIndex(
  node: Text,
  characters: IndexedCharacter[],
  pendingBlockBreak: { value: boolean },
): void {
  const value = node.nodeValue ?? '';
  if (!value) return;

  const pushSpace = (startOffset: number, endOffset: number) => {
    const previous = characters[characters.length - 1];
    if (!previous) return;
    if (previous.char === ' ') {
      previous.endNode = node;
      previous.endOffset = endOffset;
    } else {
      characters.push({
        char: ' ',
        startNode: node,
        startOffset,
        endNode: node,
        endOffset,
      });
    }
    pendingBlockBreak.value = false;
  };

  const pushNonSpace = (char: string, startOffset: number, endOffset: number) => {
    if (pendingBlockBreak.value) {
      const previous = characters[characters.length - 1];
      if (previous && previous.char !== ' ') {
        // Synthetic zero-width block boundary space spans from the previous
        // character's end to the next character's start so selections ending
        // before or starting after the boundary stay exact.
        characters.push({
          char: ' ',
          startNode: previous.endNode,
          startOffset: previous.endOffset,
          endNode: node,
          endOffset: startOffset,
        });
      }
      pendingBlockBreak.value = false;
    }

    characters.push({
      char,
      startNode: node,
      startOffset,
      endNode: node,
      endOffset,
    });
  };

  // Fast path: pure ASCII without invisible characters needs no grapheme
  // segmentation or Unicode NFC normalization.
  if (ASCII_SAFE_RE.test(value)) {
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if (code === 32 || code === 9 || code === 10 || code === 13 || code === 12) {
        pushSpace(i, i + 1);
      } else {
        pushNonSpace(value[i], i, i + 1);
      }
    }
    return;
  }

  for (const { segment, index } of getGraphemeSegments(value)) {
    const normalized = segment.normalize('NFC').replace(INVISIBLE_TEXT_RE, '');
    const endOffset = index + segment.length;

    for (let i = 0; i < normalized.length; i++) {
      const char = normalized[i];
      if (/\s/u.test(char)) {
        pushSpace(index, endOffset);
      } else {
        pushNonSpace(char, index, endOffset);
      }
    }
  }
}

function isIndexableTextNodeFallback(
  node: Text,
  root: HTMLElement,
  visibility: WeakMap<Element, boolean>,
): boolean {
  if (!node.nodeValue) return false;

  const renderedMath = node.parentElement?.closest(RENDERED_MATH_SELECTOR);
  const isRenderedMath = Boolean(renderedMath && root.contains(renderedMath));

  for (let element = node.parentElement; element; element = element.parentElement) {
    let visible = visibility.get(element);
    if (visible === undefined) {
      visible = !element.matches(EXCLUDED_TEXT_SELECTOR);
      const isMathRenderingElement = isRenderedMath && renderedMath?.contains(element);
      if (visible && element.matches('[aria-hidden="true"]') && !isMathRenderingElement) {
        visible = false;
      }
      if (visible) {
        visible = !isHiddenByStyle(safeComputedStyle(element));
      }
      visibility.set(element, visible);
    }
    if (!visible) return false;
    if (element === root) return true;
  }

  return false;
}

export function createTextIndex(root: HTMLElement): TextIndex {
  const characters: IndexedCharacter[] = [];
  const pendingBlockBreak = { value: false };

  if (root.childNodes) {
    const visit = (node: Node, inRenderedMath: boolean, inMsqrt: boolean): void => {
      const nodeType = node.nodeType;
      if (nodeType === 3) {
        const textNode = node as Text;
        if (!isDecorativeMathVinculum(textNode, inMsqrt)) {
          appendTextNodeToIndex(textNode, characters, pendingBlockBreak);
        }
        return;
      }

      if (nodeType !== 1) return;
      const element = node as Element;
      const tag = element.tagName.toUpperCase();

      if (tag === 'BR') {
        if (characters.length > 0) pendingBlockBreak.value = true;
        return;
      }

      const entersMath = !inRenderedMath && isRenderedMathElement(element);
      const nextInMath = inRenderedMath || entersMath;

      if (isExcludedElement(element, nextInMath)) return;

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
          && (inlineStyle.display === 'none'
            || inlineStyle.visibility === 'hidden'
            || inlineStyle.visibility === 'collapse')
        ) {
          return;
        }
      }

      if (isBlock && characters.length > 0) {
        pendingBlockBreak.value = true;
      }

      const nextInMsqrt = inMsqrt
        || (nextInMath && element.classList?.contains('msqrt'));

      for (let child = element.firstChild; child; child = child.nextSibling) {
        visit(child, nextInMath, nextInMsqrt);
      }

      if (isBlock && characters.length > 0) {
        pendingBlockBreak.value = true;
      }
    };

    const rootInMath = isRenderedMathElement(root);
    for (let child = root.firstChild; child; child = child.nextSibling) {
      visit(child, rootInMath, false);
    }
  } else {
    // Fallback path for lightweight TreeWalker-only DOM mocks in unit tests.
    const visibility = new WeakMap<Element, boolean>();
    const walker = root.ownerDocument.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          return isIndexableTextNodeFallback(node as Text, root, visibility)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT;
        },
      },
    );

    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      appendTextNodeToIndex(node, characters, pendingBlockBreak);
    }
  }

  if (characters[characters.length - 1]?.char === ' ') characters.pop();
  if (characters.length === 0) throw new Error('No visible text found in the document');

  const charParts = new Array<string>(characters.length);
  for (let i = 0; i < characters.length; i++) {
    charParts[i] = characters[i].char;
  }

  return {
    root,
    text: charParts.join(''),
    characters,
  };
}

function buildRangeFromIndexedCharacters(
  ownerDocument: Document,
  characters: IndexedCharacter[],
  start: number,
  end: number,
): Range | null {
  if (
    !Number.isInteger(start)
    || !Number.isInteger(end)
    || start < 0
    || end <= start
    || end > characters.length
  ) return null;

  const first = characters[start];
  const last = characters[end - 1];
  const range = ownerDocument.createRange();
  range.setStart(first.startNode, first.startOffset);
  range.setEnd(last.endNode, last.endOffset);
  return range;
}

function anchorAt(index: TextIndex, start: number, end: number): TextAnchor {
  return createTextAnchorModel(index.text, start, end);
}

/**
 * Capture a durable `TextAnchor` for `range` using O(log N) binary searches
 * over `index.characters`, trimming leading and trailing whitespace so saved
 * quotes stay aligned with `normalizeAnchorText()`.
 */
export function createTextAnchor(
  root: HTMLElement,
  range: Range,
  index: TextIndex = createTextIndex(root),
): TextAnchor | null {
  const { characters } = index;
  const length = characters.length;
  if (length === 0) return null;

  const ownerDocument = root.ownerDocument;
  const startBoundary = range.cloneRange();
  const endBoundary = range.cloneRange();
  const point = ownerDocument.createRange();
  startBoundary.collapse(true);
  endBoundary.collapse(false);

  try {
    // Find smallest `lo` where character end > startBoundary.
    let lo = 0;
    let hi = length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const ch = characters[mid];
      point.setStart(ch.endNode, ch.endOffset);
      point.collapse(true);
      if (point.compareBoundaryPoints(Range.START_TO_START, startBoundary) <= 0) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    let start = lo;
    if (start >= length) return null;

    // Find smallest `end` in [start, length] where character start >= endBoundary.
    lo = start;
    hi = length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const ch = characters[mid];
      point.setStart(ch.startNode, ch.startOffset);
      point.collapse(true);
      if (point.compareBoundaryPoints(Range.START_TO_START, endBoundary) < 0) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    let end = lo;

    while (start < end && characters[start].char === ' ') start++;
    while (end > start && characters[end - 1].char === ' ') end--;
    if (start >= end) return null;

    return anchorAt(index, start, end);
  } catch {
    return null;
  }
}

export function getRange(
  root: HTMLElement,
  position: TextAnchor,
  index: TextIndex = createTextIndex(root),
): {
  range: Range;
  resolvedPosition?: TextAnchor;
} {
  const exact = normalizeAnchorText(position.exact);
  if (!exact) throw new Error('Annotation anchor must quote non-empty text');

  const match = findTextAnchorRange(index.text, exact, position);
  if (match !== null) {
    const range = buildRangeFromIndexedCharacters(
      root.ownerDocument,
      index.characters,
      match.start,
      match.end,
    );
    if (!range) throw new Error('Unable to reconstruct annotation range');

    // Only repair durable quote/context on exact matches (never overwrite the
    // saved quote silently on an approximate fallback match), and skip no-op
    // repairs when only transient `start`/`end` offsets differed on reload.
    const resolvedPosition = match.matchType === 'exact'
      ? anchorAt(index, match.start, match.end)
      : undefined;
    return {
      range,
      resolvedPosition: resolvedPosition && !durableTextAnchorsEqual(position, resolvedPosition)
        ? resolvedPosition
        : undefined,
    };
  }

  const occurrences = findOccurrences(index.text, exact).length;
  if (occurrences > 1) throw new Error(`Annotation text is ambiguous (${occurrences} matches)`);
  throw new Error(`${position.exact} not found in document`);
}

type WrapTarget =
  | { kind: 'text'; node: Text; startOffset: number; endOffset: number }
  | { kind: 'element'; node: Element };

function enclosingRenderedMath(node: Node): Element | null {
  const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (!el || typeof el.closest !== 'function') return null;
  return el.closest(RENDERED_MATH_SELECTOR);
}

function expandRangeAcrossRenderedMath(range: Range): Range {
  const expanded = range.cloneRange();
  const startMath = enclosingRenderedMath(expanded.startContainer);
  if (startMath && startMath.parentNode) {
    expanded.setStartBefore(startMath);
  }
  const endMath = enclosingRenderedMath(expanded.endContainer);
  if (endMath && endMath.parentNode) {
    expanded.setEndAfter(endMath);
  }
  return expanded;
}

function compareNodeToRange(
  range: Range,
  node: Node,
  nodeRange: Range,
): 'before' | 'after' | 'intersects' {
  if (node.nodeType === 3) {
    nodeRange.selectNodeContents(node);
  } else {
    nodeRange.selectNode(node);
  }

  // END_TO_START: compares range.start against nodeRange.end
  if (range.compareBoundaryPoints(Range.END_TO_START, nodeRange) >= 0) {
    return 'before';
  }
  // START_TO_END: compares range.end against nodeRange.start
  if (range.compareBoundaryPoints(Range.START_TO_END, nodeRange) <= 0) {
    return 'after';
  }
  return 'intersects';
}

function collectLeafWrapTargets(range: Range): WrapTarget[] {
  const expanded = expandRangeAcrossRenderedMath(range);
  const root = expanded.commonAncestorContainer;
  if (!root) return [];

  const doc = root.ownerDocument || document;
  const nodeRange = doc.createRange();
  const targets: WrapTarget[] = [];

  const visit = (node: Node): void => {
    if (node.nodeType === 1) {
      const element = node as Element;
      const tag = element.tagName.toUpperCase();
      if (NON_WRAPPABLE_TAGS.has(tag)) return;
      if (element.hasAttribute('hidden')) return;
      if (typeof element.matches === 'function' && element.matches(EXCLUDED_TEXT_SELECTOR)) {
        return;
      }

      const rel = compareNodeToRange(expanded, element, nodeRange);
      if (rel === 'before' || rel === 'after') return;

      // Wrap rendered math containers atomically instead of injecting spans
      // inside internal positioned/aria-hidden layout trees (e.g. MathJax <nobr>).
      if (isRenderedMathElement(element)) {
        targets.push({ kind: 'element', node: element });
        return;
      }

      if (element.getAttribute('aria-hidden') === 'true') return;

      for (let child = element.firstChild; child; child = child.nextSibling) {
        visit(child);
      }
      return;
    }

    if (node.nodeType === 3) {
      const textNode = node as Text;
      const value = textNode.nodeValue;
      if (!value || value.length === 0) return;

      const rel = compareNodeToRange(expanded, textNode, nodeRange);
      if (rel === 'before' || rel === 'after') return;

      const parent = textNode.parentElement;
      if (!parent) return;
      if (STRUCTURAL_PARENT_TAGS.has(parent.tagName.toUpperCase())) return;
      if (parent.getAttribute('aria-hidden') === 'true') return;

      const startOffset = textNode === expanded.startContainer ? expanded.startOffset : 0;
      const endOffset = textNode === expanded.endContainer ? expanded.endOffset : value.length;
      if (startOffset >= endOffset) return;

      // Skip whitespace-only text slices (e.g. inter-block formatting newlines).
      if (value.slice(startOffset, endOffset).trim().length === 0) return;

      targets.push({ kind: 'text', node: textNode, startOffset, endOffset });
    }
  };

  visit(root);
  return targets;
}

function wrapSingleNode(node: Node, color: string, id: string): void {
  const parent = node.parentNode;
  if (!parent) return;

  const wrapper = (node.ownerDocument || document).createElement('span');
  wrapper.className = 'highlighted-text';
  wrapper.dataset.highlightId = id;
  wrapper.style.backgroundColor = color;
  wrapper.style.setProperty('--highlight-color', color);

  parent.insertBefore(wrapper, node);
  wrapper.appendChild(node);
}

export type HighlightBatchItem = {
  readonly range: Range;
  readonly color: string;
  readonly id: string;
};

/**
 * Wrap multiple ranges safely in one batch, even when ranges overlap, nest,
 * or share identical boundaries.
 *
 * Pre-collects all target leaf text slices and atomic math containers BEFORE
 * any DOM mutation, splits each affected `Text` node once at all combined cut
 * points, and wraps the resulting immutable atomic nodes directly. This avoids
 * WHATWG DOM live-range boundary ejection during `appendChild()`.
 */
export function highlightRangesBatch(items: readonly HighlightBatchItem[]): void {
  if (items.length === 0) return;

  const perItemTargets = items.map((item) => ({
    item,
    targets: collectLeafWrapTargets(item.range),
  }));

  // Gather every cut point across the entire batch for each affected Text node.
  const cutsByTextNode = new Map<Text, Set<number>>();
  for (const { targets } of perItemTargets) {
    for (const target of targets) {
      if (target.kind !== 'text') continue;
      let cuts = cutsByTextNode.get(target.node);
      if (!cuts) {
        cuts = new Set<number>([0, target.node.length]);
        cutsByTextNode.set(target.node, cuts);
      }
      cuts.add(target.startOffset);
      cuts.add(target.endOffset);
    }
  }

  // Split each affected Text node once right-to-left into disjoint atomic pieces.
  type TextPiece = { start: number; end: number; node: Text };
  const piecesByOriginalText = new Map<Text, TextPiece[]>();

  for (const [textNode, cutSet] of cutsByTextNode) {
    const cuts = Array.from(cutSet)
      .filter((offset) => offset >= 0 && offset <= textNode.length)
      .sort((a, b) => a - b);

    const pieces = new Array<TextPiece>(Math.max(0, cuts.length - 1));
    const remainder = textNode;
    for (let i = cuts.length - 2; i >= 0; i--) {
      const start = cuts[i];
      const end = cuts[i + 1];
      if (start > 0) {
        const right = remainder.splitText(start);
        pieces[i] = { start, end, node: right };
      } else {
        pieces[i] = { start, end, node: remainder };
      }
    }
    piecesByOriginalText.set(textNode, pieces);
  }

  // Wrap every annotation's exact atomic pieces directly.
  for (const { item, targets } of perItemTargets) {
    for (const target of targets) {
      if (target.kind === 'element') {
        wrapSingleNode(target.node, item.color, item.id);
        continue;
      }

      const pieces = piecesByOriginalText.get(target.node);
      if (!pieces) continue;
      for (const piece of pieces) {
        if (piece.end <= target.startOffset) continue;
        if (piece.start >= target.endOffset) break;
        if ((piece.node.nodeValue ?? '').trim().length === 0) continue;
        wrapSingleNode(piece.node, item.color, item.id);
      }
    }
  }
}

export function highlightRange(range: Range, color: string = '#ffff00', id?: string): string {
  const highlightId = id || Date.now().toString();
  highlightRangesBatch([{ range, color, id: highlightId }]);
  return highlightId;
}

export function removeHighlights(container: HTMLElement, id: string): void {
  const escaped = container.ownerDocument?.defaultView?.CSS?.escape
    ? container.ownerDocument.defaultView.CSS.escape(id)
    : id.replace(/["\\]/g, '\\$&');
  const spans = container.querySelectorAll<HTMLSpanElement>(
    `span.highlighted-text[data-highlight-id="${escaped}"]`,
  );

  const affectedParents = new Set<Node>();

  spans.forEach((span) => {
    const parent = span.parentNode;
    if (!parent) return;

    affectedParents.add(parent);

    // Unwrap span → put back its contents (text nodes or elements)
    while (span.firstChild) {
      parent.insertBefore(span.firstChild, span);
    }
    parent.removeChild(span);
  });

  // Repeated resize/delete cycles otherwise leave a growing number of
  // adjacent text nodes. Normalizing once per affected parent keeps later
  // range lookup and caret movement inexpensive.
  affectedParents.forEach((parent) => parent.normalize());
}
