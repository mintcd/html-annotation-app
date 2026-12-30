function findFirstTextNode(element: Element | null, doc: Document): Text | null {
  if (!element) return null;
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT, null);
  return walker.nextNode() as Text;
}

function findLastTextNode(element: Element | null, doc: Document): Text | null {
  if (!element) return null;
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT, null);
  let last: Text | null = null;
  let node = walker.nextNode() as Text;
  while (node) {
    last = node;
    node = walker.nextNode() as Text;
  }
  return last;
}

export function highlightStartPosition(id: string, doc: Document = document): DOMRect | null {
  const spans = doc.querySelectorAll<HTMLSpanElement>(`span.highlighted-text[data-highlight-id="${id}"]`);
  if (spans.length === 0) return null;

  const firstSpan = spans[0];

  // Get position of the first character
  const startRange = doc.createRange();
  const startTextNode = findFirstTextNode(firstSpan, doc);
  if (startTextNode && startTextNode.nodeValue && startTextNode.nodeValue.length > 0) {
    startRange.setStart(startTextNode, 0);
    startRange.setEnd(startTextNode, 1);
  } else if (firstSpan) {
    startRange.selectNodeContents(firstSpan);
  }
  const rect = startRange.getBoundingClientRect();
  return rect
}

export function highlightEndPosition(id: string, doc: Document = document): DOMRect | null {
  const spans = doc.querySelectorAll<HTMLSpanElement>(`span.highlighted-text[data-highlight-id="${id}"]`);
  if (spans.length === 0) return null;

  const lastSpan = spans[spans.length - 1];

  // Get position of the last character
  const endRange = doc.createRange();
  const endTextNode = findLastTextNode(lastSpan, doc);
  if (endTextNode && endTextNode.nodeValue && endTextNode.nodeValue.length > 0) {
    const textLength = endTextNode.nodeValue.length;
    endRange.setStart(endTextNode, Math.max(0, textLength - 1));
    endRange.setEnd(endTextNode, textLength);
  } else if (lastSpan) {
    endRange.selectNodeContents(lastSpan);
  }
  const rect = endRange.getBoundingClientRect();
  return rect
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

import { createTextIndex, getRange, highlightRangesBatch } from "./dom.ts";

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
};

/**
 * Resolve all annotations against one fresh `TextIndex` and wrap ranges via
 * atomic pre-split batch wrapping (safe under overlapping, nested, or
 * identical highlights). Returns `anchorRepairs` as data instead of performing
 * hidden background sync I/O.
 */
export function applyAnnotationHighlights(
  annotations: readonly Annotation[],
  root: HTMLElement,
  options: ApplyAnnotationHighlightOptions = {},
): AnnotationHighlightResult {
  if (annotations.length === 0) {
    return { matched: [], failed: [], anchorRepairs: [] };
  }
  const logFailures = options.logFailures ?? true;

  let textIndex: ReturnType<typeof createTextIndex>;
  try {
    textIndex = createTextIndex(root);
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
        color: item.ann.color || "#ffff00",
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
            color: item.ann.color || "#ffff00",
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
