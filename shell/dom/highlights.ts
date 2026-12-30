import { createTextIndex, getRange, highlightRange } from "./dom.ts";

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
 * Resolve all annotations against one fresh `TextIndex` and wrap ranges in
 * reverse document order. Returns `anchorRepairs` as data instead of performing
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
    (a, b) => -a.range.compareBoundaryPoints(Range.START_TO_START, b.range),
  );

  const highlighted: typeof prepared = [];
  for (const item of prepared) {
    try {
      highlightRange(item.range, item.ann.color || "#ffff00", item.ann.id);
      highlighted.push(item);
    } catch (error) {
      if (logFailures) console.warn("Failed to highlight annotation:", item.ann.id, error);
      failed.push({ annotation: item.ann, error });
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
