export {
  cleanHtml,
  createTextAnchor,
  createTextIndex,
  disposeTextIndexCache,
  findBestContentNode,
  getCachedTextIndex,
  getRange,
  invalidateTextIndex,
  convertRangeToHtml,
  type TextIndex,
} from "./dom.ts";

export {
  RESIZE_PREVIEW_HIGHLIGHT_NAME,
  RESIZE_PREVIEW_STYLE_ID,
  clearResizePreviewHighlight,
  highlightAnnotations,
  highlightBoundingRect,
  highlightRange,
  highlightRangesBatch,
  removeHighlight,
  setHighlightResizingState,
  setResizePreviewHighlight,
  type AnnotationAnchorRepair,
  type AnnotationHighlightFailure,
  type AnnotationHighlightResult,
  type HighlightBatchItem,
} from "./highlight.ts";
