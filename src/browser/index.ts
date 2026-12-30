export {
  cleanHtml,
  createTextAnchor,
  createTextIndex,
  findBestContentNode,
  getRange,
  convertRangeToHtml,
  type TextIndex,
} from "./dom.ts";

export {
  highlightBoundingRect,
  highlightRange,
  removeHighlight,
} from "./highlight.ts";

export {
  applyAnnotationHighlights,
  type AnnotationAnchorRepair,
  type AnnotationHighlightFailure,
  type AnnotationHighlightResult,
} from "./highlight.ts";
