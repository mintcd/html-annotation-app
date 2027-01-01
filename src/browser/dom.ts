import {
  INVISIBLE_TEXT_RE,
  createTextAnchorModel,
  durableTextAnchorsEqual,
  findOccurrences,
  findTextAnchorRange,
  normalizeAnchorText,
} from '../core/annotation/model.ts';
import { sanitizeAnnotationHtml } from '../core/utils/sanitizeHtml.ts';

export {
  findTextAnchorMatch,
  findTextAnchorRange,
  normalizeAnchorText,
} from '../core/annotation/model.ts';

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
  synthetic?: boolean;
};

export type TextNodeIndexSpan = {
  startIndex: number;
  endIndex: number;
};

export type TextIndex = {
  root: HTMLElement;
  text: string;
  characters: IndexedCharacter[];
  nodeSpans: Map<Text, TextNodeIndexSpan>;
};

export type TextSplitPiece = {
  readonly start: number;
  readonly end: number;
  readonly node: Text;
};

export type TextMergeTarget = {
  readonly target: Text;
  readonly offset: number;
};

const TEXT_INDEX_MUTATION_ATTRIBUTES = [
  'class',
  'style',
  'hidden',
  'aria-hidden',
  'data-mathml',
  'open',
];
const TEXT_INDEX_MUTATION_ATTRIBUTE_SET = new Set(TEXT_INDEX_MUTATION_ATTRIBUTES);
const ANNOTATOR_CACHE_IGNORED_SELECTOR = [
  '#annotation-highlight-styles',
  '#annotation-resize-preview-styles',
  '#annotation-read-aloud-styles',
  '#annotation-find-in-page-styles',
  'span.highlighted-text[data-highlight-id]',
].join(',');

type CachedTextIndexEntry = {
  root: HTMLElement;
  index: TextIndex | null;
  observer: MutationObserver | null;
  mutationDepth: number;
};

const textIndexCacheByDocument = new WeakMap<Document, CachedTextIndexEntry>();

function recordNodeRef(
  nodeSpans: Map<Text, TextNodeIndexSpan>,
  node: Text,
  index: number,
): void {
  const span = nodeSpans.get(node);
  if (!span) {
    nodeSpans.set(node, { startIndex: index, endIndex: index });
  } else {
    if (index < span.startIndex) span.startIndex = index;
    if (index > span.endIndex) span.endIndex = index;
  }
}

function isAnnotatorIgnoredElement(node: Node | null): boolean {
  if (!node) return false;
  const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (!el || typeof el.matches !== 'function') return false;
  try {
    return el.matches(ANNOTATOR_CACHE_IGNORED_SELECTOR);
  } catch {
    return false;
  }
}

function isCacheInvalidatingMutation(mutation: MutationRecord): boolean {
  if (mutation.type === 'attributes') {
    const attr = mutation.attributeName;
    if (!attr || !TEXT_INDEX_MUTATION_ATTRIBUTE_SET.has(attr)) return false;
    if (isAnnotatorIgnoredElement(mutation.target)) return false;
    return true;
  }

  if (mutation.type === 'characterData') {
    return !isAnnotatorIgnoredElement(mutation.target);
  }

  if (mutation.type === 'childList') {
    const nodes = [
      ...Array.from(mutation.addedNodes),
      ...Array.from(mutation.removedNodes),
    ];
    if (nodes.length === 0) return false;
    return nodes.some((node) => !isAnnotatorIgnoredElement(node));
  }

  return false;
}

function createIndexCacheObserver(
  root: HTMLElement,
  entry: CachedTextIndexEntry,
): MutationObserver | null {
  const ObserverCtor = root.ownerDocument?.defaultView?.MutationObserver
    ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : undefined);
  if (!ObserverCtor) return null;

  try {
    const observer = new ObserverCtor((mutations) => {
      if (entry.mutationDepth > 0) return;
      if (mutations.some(isCacheInvalidatingMutation)) {
        entry.index = null;
      }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: TEXT_INDEX_MUTATION_ATTRIBUTES,
    });
    return observer;
  } catch {
    return null;
  }
}

function flushPendingMutations(entry: CachedTextIndexEntry): void {
  if (!entry.observer) return;
  const pending = entry.observer.takeRecords();
  if (pending.some(isCacheInvalidatingMutation)) {
    entry.index = null;
  }
}

/**
 * Return a cached `TextIndex` for `root`, transparently rebuilding only if the
 * document has changed outside annotator-managed mutations.
 *
 * Uses `observer.takeRecords()` synchronously before returning a cached entry
 * so even same-turn DOM edits invalidate the cache before any microtask runs.
 */
export function getCachedTextIndex(root: HTMLElement): TextIndex {
  const doc = root.ownerDocument;
  if (!doc || !root.isConnected) {
    return createTextIndex(root);
  }

  let entry = textIndexCacheByDocument.get(doc);
  if (entry && entry.root === root) {
    if (entry.index) {
      flushPendingMutations(entry);
      if (entry.index) return entry.index;
    }
    const fresh = createTextIndex(root);
    if (entry.observer) {
      entry.observer.takeRecords();
      entry.index = fresh;
    } else {
      entry.observer = createIndexCacheObserver(root, entry);
      if (entry.observer) entry.index = fresh;
    }
    return fresh;
  }

  if (entry) {
    entry.observer?.disconnect();
    textIndexCacheByDocument.delete(doc);
  }

  const fresh = createTextIndex(root);
  entry = {
    root,
    index: null,
    observer: null,
    mutationDepth: 0,
  };
  const observer = createIndexCacheObserver(root, entry);
  if (observer) {
    entry.observer = observer;
    entry.index = fresh;
    textIndexCacheByDocument.set(doc, entry);
  }
  return fresh;
}

export function invalidateTextIndex(target: HTMLElement | Document | null | undefined): void {
  if (!target) return;
  const doc = 'ownerDocument' in target && target.ownerDocument
    ? target.ownerDocument
    : (target as Document);
  const entry = textIndexCacheByDocument.get(doc);
  if (!entry) return;
  entry.observer?.takeRecords();
  entry.index = null;
}

export function disposeTextIndexCache(target: HTMLElement | Document | null | undefined): void {
  if (!target) return;
  const doc = 'ownerDocument' in target && target.ownerDocument
    ? target.ownerDocument
    : (target as Document);
  const entry = textIndexCacheByDocument.get(doc);
  if (!entry) return;
  entry.observer?.disconnect();
  textIndexCacheByDocument.delete(doc);
}

/**
 * Run an annotator-owned DOM mutation (`highlightRangesBatch`, `removeHighlight`)
 * without triggering false cache invalidation on `TextIndex`, while still
 * honoring any external DOM mutations that occurred right beforehand.
 */
export function withAnnotatorMutation<T>(
  doc: Document | null | undefined,
  fn: (cachedIndex: TextIndex | null) => T,
): T {
  const entry = doc ? textIndexCacheByDocument.get(doc) : undefined;
  if (!entry) return fn(null);

  if (entry.mutationDepth === 0) {
    flushPendingMutations(entry);
  }

  entry.mutationDepth += 1;
  try {
    return fn(entry.index);
  } finally {
    entry.mutationDepth -= 1;
    if (entry.mutationDepth === 0) {
      entry.observer?.takeRecords();
    }
  }
}

function mapOffsetInPieces(
  pieces: readonly TextSplitPiece[],
  offset: number,
  useEndRule: boolean,
): { node: Text; offset: number } {
  if (useEndRule) {
    if (offset <= 0) {
      return { node: pieces[0].node, offset: 0 };
    }
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i];
      if (offset > piece.start && offset <= piece.end) {
        return { node: piece.node, offset: offset - piece.start };
      }
    }
    const last = pieces[pieces.length - 1];
    return { node: last.node, offset: last.end - last.start };
  }

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (offset >= piece.start && offset < piece.end) {
      return { node: piece.node, offset: offset - piece.start };
    }
  }
  const last = pieces[pieces.length - 1];
  return { node: last.node, offset: last.end - last.start };
}

/**
 * Update a cached `TextIndex` in-place after `Text.splitText()` splits one or
 * more text nodes into disjoint atomic pieces. Preserves `index.text` and exact
 * character boundaries in O(affected text node length).
 */
export function patchTextIndexForSplits(
  index: TextIndex,
  piecesByOriginalText: ReadonlyMap<Text, readonly TextSplitPiece[]>,
): void {
  const maxCharIndex = index.characters.length - 1;
  if (maxCharIndex < 0) return;

  for (const [originalNode, pieces] of piecesByOriginalText) {
    if (pieces.length <= 1) continue;
    const span = index.nodeSpans.get(originalNode);
    if (!span) continue;

    index.nodeSpans.delete(originalNode);
    const end = Math.min(span.endIndex, maxCharIndex);

    for (let i = span.startIndex; i <= end; i++) {
      const ch = index.characters[i];
      if (ch.startNode === originalNode) {
        const mapped = mapOffsetInPieces(pieces, ch.startOffset, Boolean(ch.synthetic));
        ch.startNode = mapped.node;
        ch.startOffset = mapped.offset;
        recordNodeRef(index.nodeSpans, mapped.node, i);
      }
      if (ch.endNode === originalNode) {
        const mapped = mapOffsetInPieces(pieces, ch.endOffset, !ch.synthetic);
        ch.endNode = mapped.node;
        ch.endOffset = mapped.offset;
        recordNodeRef(index.nodeSpans, mapped.node, i);
      }
    }
  }
}

/**
 * Update a cached `TextIndex` in-place after adjacent sibling `Text` nodes are
 * concatenated into their preceding sibling `Text` node during highlight removal.
 */
export function patchTextIndexForMerges(
  index: TextIndex,
  merges: ReadonlyMap<Text, TextMergeTarget>,
): void {
  const maxCharIndex = index.characters.length - 1;
  if (maxCharIndex < 0 || merges.size === 0) return;

  for (const [removedNode, { target, offset }] of merges) {
    const span = index.nodeSpans.get(removedNode);
    if (!span) continue;

    index.nodeSpans.delete(removedNode);
    const end = Math.min(span.endIndex, maxCharIndex);

    for (let i = span.startIndex; i <= end; i++) {
      const ch = index.characters[i];
      if (ch.startNode === removedNode) {
        ch.startNode = target;
        ch.startOffset += offset;
        recordNodeRef(index.nodeSpans, target, i);
      }
      if (ch.endNode === removedNode) {
        ch.endNode = target;
        ch.endOffset += offset;
        recordNodeRef(index.nodeSpans, target, i);
      }
    }
  }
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
  nodeSpans: Map<Text, TextNodeIndexSpan>,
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
      recordNodeRef(nodeSpans, node, characters.length - 1);
    } else {
      const idx = characters.length;
      characters.push({
        char: ' ',
        startNode: node,
        startOffset,
        endNode: node,
        endOffset,
      });
      recordNodeRef(nodeSpans, node, idx);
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
        const synthIdx = characters.length;
        characters.push({
          char: ' ',
          startNode: previous.endNode,
          startOffset: previous.endOffset,
          endNode: node,
          endOffset: startOffset,
          synthetic: true,
        });
        recordNodeRef(nodeSpans, previous.endNode, synthIdx);
        recordNodeRef(nodeSpans, node, synthIdx);
      }
      pendingBlockBreak.value = false;
    }

    const idx = characters.length;
    characters.push({
      char,
      startNode: node,
      startOffset,
      endNode: node,
      endOffset,
    });
    recordNodeRef(nodeSpans, node, idx);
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
  const nodeSpans = new Map<Text, TextNodeIndexSpan>();
  const pendingBlockBreak = { value: false };

  if (root.childNodes) {
    const visit = (node: Node, inRenderedMath: boolean, inMsqrt: boolean): void => {
      const nodeType = node.nodeType;
      if (nodeType === 3) {
        const textNode = node as Text;
        if (!isDecorativeMathVinculum(textNode, inMsqrt)) {
          appendTextNodeToIndex(textNode, characters, nodeSpans, pendingBlockBreak);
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
      appendTextNodeToIndex(node, characters, nodeSpans, pendingBlockBreak);
    }
  }

  if (characters[characters.length - 1]?.char === ' ') {
    const poppedIdx = characters.length - 1;
    const popped = characters.pop()!;
    for (const refNode of [popped.startNode, popped.endNode]) {
      const span = nodeSpans.get(refNode);
      if (!span) continue;
      if (span.startIndex >= poppedIdx) {
        nodeSpans.delete(refNode);
      } else if (span.endIndex >= poppedIdx) {
        span.endIndex = poppedIdx - 1;
      }
    }
  }
  if (characters.length === 0) throw new Error('No visible text found in the document');

  const charParts = new Array<string>(characters.length);
  for (let i = 0; i < characters.length; i++) {
    charParts[i] = characters[i].char;
  }

  return {
    root,
    text: charParts.join(''),
    characters,
    nodeSpans,
  };
}

export function buildRangeFromIndexedCharacters(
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
  index: TextIndex = getCachedTextIndex(root),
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
  index: TextIndex = getCachedTextIndex(root),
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

export function collectLeafWrapTargets(range: Range): WrapTarget[] {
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

