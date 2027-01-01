import { disposeTextIndexCache } from "./dom.ts";
import { clearResizePreviewHighlight } from "./highlight.ts";

export {
  navigateToFrameFragment,
  sameDocumentFragment,
  scrollToFrameFragment,
  startFrameHistory,
} from "./fragments.ts";

export type PreparedFrameDocument = {
  document: Document;
  root: HTMLElement;
  title: string;
  cleanup: () => void;
};

export function framePathFromUrl(iframeUrl: string): string {
  const parts = iframeUrl.replace(/^\/+frame\//, "").split("?")[0].split("/");
  return parts.slice(1).join("/");
}

export async function prepareFrameDocument(
  iframe: HTMLIFrameElement,
): Promise<PreparedFrameDocument | { error: string }> {
  const doc = iframe.contentDocument;
  if (!iframe.getAttribute("src") || !doc) return { error: "" };

  const frameError = doc
    .querySelector<HTMLMetaElement>('meta[name="frame-error"]')
    ?.content.trim();
  if (frameError) return { error: frameError };

  const highlightStyleId = "annotation-highlight-styles";
  if (!doc.getElementById(highlightStyleId)) {
    const style = doc.createElement("style");
    style.id = highlightStyleId;
    style.textContent = `
      .highlighted-text {
        cursor: pointer;
        box-shadow:
          -1px 0 0 var(--highlight-color, currentColor),
          1px 0 0 var(--highlight-color, currentColor);
        border-radius: 2px;
      }

      .highlighted-text[data-highlight-resizing="true"] {
        background-color: transparent !important;
        box-shadow: none !important;
      }
    `;
    doc.head.appendChild(style);
  }

  // Anchor against the stable document body so dynamic sidebar/bibliography
  // layout shifts never cause `root` to drift across reloads. Reading mode
  // computes its focused article container separately inside the reading-mode plugin.
  const root = doc.body || doc.documentElement;

  return {
    document: doc,
    root,
    title: doc.title.trim(),
    cleanup: () => {
      clearResizePreviewHighlight(doc);
      disposeTextIndexCache(doc);
    },
  };
}
