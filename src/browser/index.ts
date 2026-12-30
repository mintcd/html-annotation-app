export {
  cleanHtml,
  createTextAnchor,
  createTextIndex,
  findBestContentNode,
  getRange,
  highlightRange,
  highlightRangesBatch,
  convertRangeToHtml,
  removeHighlights,
  type TextIndex,
} from "./dom.ts";

export {
  highlightBoundingRect,
  highlightEndPosition,
  highlightStartPosition,
} from "./highlight.ts";

export {
  applyAnnotationHighlights,
  type AnnotationAnchorRepair,
  type AnnotationHighlightFailure,
  type AnnotationHighlightResult,
} from "./highlights.ts";
