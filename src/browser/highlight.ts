import {
  collectLeafWrapTargets,
  getCachedTextIndex,
  getRange,
  patchTextIndexForMerges,
  patchTextIndexForSplits,
  withAnnotatorMutation,
  type TextMergeTarget,
  type TextSplitPiece,
} from "./dom.ts";

export type HighlightBatchItem = {
  readonly range: Range;
  readonly color: string;
  readonly id: string;
};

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

export function highlightBoundingRect(id: string, doc: Document): DOMRect {
  const spans = doc.querySelectorAll<HTMLSpanElement>(`span.highlighted-text[data-highlight-id="${id}"]`);
  if (spans.length === 0) throw new Error(`No spans found for highlight ID: ${id}`);

  const first = spans[0].getBoundingClientRect();
  const last = spans[spans.length - 1].getBoundingClientRect();

  const left = Math.min(first.left, last.left);
  const right = Math.max(first.right, last.right);
  const top = Math.min(first.top, last.top);
  const bottom = Math.max(first.bottom, last.bottom);

  // Construct a DOMRect-like object
  return { left, top, right, bottom, width: right - left, height: bottom - top } as DOMRect;
}

export type AnnotationHighlightFailure = {
  readonly annotation: Annotation;
  readonly error: unknown;
};

export type AnnotationAnchorRepair = {
  readonly annotation: Annotation;
  readonly resolvedPosition: TextAnchor;
};

export type AnnotationHighlightResult = {
  readonly matched: readonly Annotation[];
  readonly failed: readonly AnnotationHighlightFailure[];
  readonly anchorRepairs: readonly AnnotationAnchorRepair[];
};

type ApplyAnnotationHighlightOptions = {
  readonly logFailures?: boolean;
  readonly resolveColor?: (color: string) => string;
};

/**
 * Resolve all annotations against one fresh `TextIndex` and wrap ranges via
 * atomic pre-split batch wrapping (safe under overlapping, nested, or
 * identical highlights). Returns `anchorRepairs` as data instead of performing
 * hidden background sync I/O.
 */
export function highlightAnnotations(
  annotations: readonly Annotation[],
  root: HTMLElement,
  options: ApplyAnnotationHighlightOptions = {},
): AnnotationHighlightResult {
  if (annotations.length === 0) {
    return { matched: [], failed: [], anchorRepairs: [] };
  }
  const logFailures = options.logFailures ?? true;
  const resolveColor = options.resolveColor ?? ((color: string) => color || "#ffff00");

  let textIndex: ReturnType<typeof getCachedTextIndex>;
  try {
    textIndex = getCachedTextIndex(root);
  } catch (error) {
    if (logFailures) {
      annotations.forEach((ann) => {
        console.warn("Failed to match annotation:", ann.id, error);
      });
    }
    return {
      matched: [],
      failed: annotations.map((annotation) => ({ annotation, error })),
      anchorRepairs: [],
    };
  }

  const prepared: Array<{
    ann: Annotation;
    range: Range;
    resolvedPosition?: TextAnchor;
  }> = [];
  const failed: AnnotationHighlightFailure[] = [];

  for (const ann of annotations) {
    try {
      const result = getRange(root, ann.position, textIndex);
      prepared.push({
        ann,
        range: result.range,
        resolvedPosition: result.resolvedPosition,
      });
    } catch (error) {
      if (logFailures) console.warn("Failed to match annotation:", ann.id, error);
      failed.push({ annotation: ann, error });
    }
  }

  prepared.sort(
    (a, b) =>
      -a.range.compareBoundaryPoints(Range.START_TO_START, b.range)
      || a.range.compareBoundaryPoints(Range.END_TO_END, b.range),
  );

  let highlighted: typeof prepared = [];
  try {
    highlightRangesBatch(
      prepared.map((item) => ({
        range: item.range,
        color: resolveColor(item.ann.color),
        id: item.ann.id,
      })),
    );
    highlighted = prepared;
  } catch (batchError) {
    // Fall back to per-item wrapping only if an unexpected DOM exception occurs
    // on one item, so remaining annotations in the batch still render.
    for (const item of prepared) {
      try {
        highlightRangesBatch([
          {
            range: item.range,
            color: resolveColor(item.ann.color),
            id: item.ann.id,
          },
        ]);
        highlighted.push(item);
      } catch (error) {
        if (logFailures) console.warn("Failed to highlight annotation:", item.ann.id, error ?? batchError);
        failed.push({ annotation: item.ann, error });
      }
    }
  }

  const anchorRepairs: AnnotationAnchorRepair[] = highlighted
    .filter(
      (item): item is typeof item & { resolvedPosition: TextAnchor } =>
        item.resolvedPosition !== undefined,
    )
    .map(({ ann, resolvedPosition }) => ({ annotation: ann, resolvedPosition }));

  return {
    matched: highlighted.map(({ ann }) => ann),
    failed,
    anchorRepairs,
  };
}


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

  const doc = items[0].range.startContainer.ownerDocument;
  withAnnotatorMutation(doc, (cachedIndex) => {
    // Split each affected Text node once right-to-left into disjoint atomic pieces.
    const piecesByOriginalText = new Map<Text, TextSplitPiece[]>();

    for (const [textNode, cutSet] of cutsByTextNode) {
      const cuts = Array.from(cutSet)
        .filter((offset) => offset >= 0 && offset <= textNode.length)
        .sort((a, b) => a - b);

      if (cuts.length <= 2) {
        piecesByOriginalText.set(textNode, [
          { start: 0, end: textNode.length, node: textNode },
        ]);
        continue;
      }

      const pieces = new Array<TextSplitPiece>(cuts.length - 1);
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

    if (cachedIndex) {
      patchTextIndexForSplits(cachedIndex, piecesByOriginalText);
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
  });
}

export function highlightRange(range: Range, color: string = '#ffff00', id?: string): string {
  const highlightId = id || Date.now().toString();
  highlightRangesBatch([{ range, color, id: highlightId }]);
  return highlightId;
}

function mergeAdjacentTextNodes(
  parent: Node,
  merges: Map<Text, TextMergeTarget>,
): void {
  let child = parent.firstChild;
  while (child) {
    const next = child.nextSibling;
    if (child.nodeType !== 3) {
      child = next;
      continue;
    }

    const textNode = child as Text;
    if ((textNode.nodeValue ?? '').length === 0) {
      parent.removeChild(textNode);
      child = next;
      continue;
    }

    let offset = textNode.length;
    let sibling = textNode.nextSibling;
    while (sibling && sibling.nodeType === 3) {
      const nextSibling = sibling.nextSibling;
      const mergedText = sibling as Text;
      const data = mergedText.nodeValue ?? '';
      if (data.length > 0) {
        merges.set(mergedText, { target: textNode, offset });
        textNode.appendData(data);
        offset += data.length;
      }
      parent.removeChild(mergedText);
      sibling = nextSibling;
    }

    child = sibling;
  }
}

export function removeHighlight(container: HTMLElement, id: string): void {
  const escaped = container.ownerDocument?.defaultView?.CSS?.escape
    ? container.ownerDocument.defaultView.CSS.escape(id)
    : id.replace(/["\\]/g, '\\$&');
  const spans = container.querySelectorAll<HTMLSpanElement>(
    `span.highlighted-text[data-highlight-id="${escaped}"]`,
  );
  if (spans.length === 0) return;

  withAnnotatorMutation(container.ownerDocument, (cachedIndex) => {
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
    // adjacent text nodes. Merge contiguous sibling Text nodes explicitly so
    // any cached TextIndex can be patched in-place without a full re-index.
    const merges = new Map<Text, TextMergeTarget>();
    affectedParents.forEach((parent) => {
      if (parent.isConnected || parent === container) {
        mergeAdjacentTextNodes(parent, merges);
      }
    });

    if (cachedIndex && merges.size > 0) {
      patchTextIndexForMerges(cachedIndex, merges);
    }
  });
}

export const RESIZE_PREVIEW_HIGHLIGHT_NAME = "annotation-resize-preview";
export const RESIZE_PREVIEW_STYLE_ID = "annotation-resize-preview-styles";

type CssHighlightRegistryLike = {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
};

type HighlightCtorLike = new (...ranges: AbstractRange[]) => unknown;

type WindowWithCustomHighlights = Window & {
  CSS?: { highlights?: CssHighlightRegistryLike };
  Highlight?: HighlightCtorLike;
};

function getCustomHighlightApi(doc: Document): {
  registry: CssHighlightRegistryLike;
  HighlightCtor: HighlightCtorLike;
} | null {
  const win = doc.defaultView as WindowWithCustomHighlights | null;
  const registry = win?.CSS?.highlights;
  const HighlightCtor = win?.Highlight;
  if (registry && typeof registry.set === "function" && typeof HighlightCtor === "function") {
    return { registry, HighlightCtor };
  }
  return null;
}

export function setHighlightResizingState(
  doc: Document,
  id: string,
  resizing: boolean,
): void {
  const escaped = doc.defaultView?.CSS?.escape
    ? doc.defaultView.CSS.escape(id)
    : id.replace(/["\\]/g, "\\$&");
  const spans = doc.querySelectorAll<HTMLSpanElement>(
    `span.highlighted-text[data-highlight-id="${escaped}"]`,
  );
  spans.forEach((span) => {
    if (resizing) {
      span.dataset.highlightResizing = "true";
    } else {
      delete span.dataset.highlightResizing;
    }
  });
}

/**
 * Paint a live zero-DOM-mutation preview during highlight resize via the CSS
 * Custom Highlight API so mobile OS selection handles (`selectionchange`) and
 * desktop drags update in O(1) without splitting text nodes.
 */
export function setResizePreviewHighlight(
  doc: Document,
  range: Range,
  color: string,
): boolean {
  const api = getCustomHighlightApi(doc);
  if (!api) return false;

  try {
    const safeColor = color.replace(/[;{}<>]/g, "").trim() || "#ffff00";
    let style = doc.getElementById(RESIZE_PREVIEW_STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
      const parent = doc.head ?? doc.documentElement;
      if (parent) {
        style = doc.createElement("style");
        style.id = RESIZE_PREVIEW_STYLE_ID;
        parent.appendChild(style);
      }
    }
    if (style && style.dataset.previewColor !== safeColor) {
      style.dataset.previewColor = safeColor;
      style.textContent = `
        ::highlight(${RESIZE_PREVIEW_HIGHLIGHT_NAME}) {
          background-color: ${safeColor};
        }
      `;
    }

    api.registry.set(RESIZE_PREVIEW_HIGHLIGHT_NAME, new api.HighlightCtor(range));
    return true;
  } catch {
    return false;
  }
}

export function clearResizePreviewHighlight(doc: Document | null | undefined): void {
  if (!doc) return;
  try {
    const api = getCustomHighlightApi(doc);
    api?.registry.delete(RESIZE_PREVIEW_HIGHLIGHT_NAME);
  } catch {
    // Ignore cleanup errors on detached iframes.
  }
}