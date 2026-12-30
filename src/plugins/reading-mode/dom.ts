import { findBestContentNode } from "../../browser/dom.ts";

export const READING_MODE_STYLE_ID = "annotation-reading-mode-styles";
export const READING_MODE_CLASS = "annotation-reading-mode";
export const READING_MODE_ROOT_ATTRIBUTE = "data-annotation-reading-root";

export const READING_MODE_CSS = `
  html.annotation-reading-mode {
    background: #f7f8fb !important;
  }

  html.annotation-reading-mode body {
    min-height: 100vh !important;
    box-sizing: border-box !important;
    margin: 0 !important;
    padding: clamp(24px, 5vw, 56px) clamp(18px, 5vw, 64px) !important;
    overflow: auto !important;
    color: #111827 !important;
    background: #f7f8fb !important;
  }

  html.annotation-reading-mode [data-annotation-reading-root="true"] {
    width: min(100%, 76ch) !important;
    max-width: 76ch !important;
    box-sizing: border-box !important;
    margin: 0 auto !important;
    color: #111827 !important;
    background: transparent !important;
    font-family: ui-serif, Georgia, "Times New Roman", serif !important;
    font-size: 18px !important;
    line-height: 1.72 !important;
  }

  html.annotation-reading-mode [data-annotation-reading-root="true"] :where(p, li, blockquote) {
    max-width: 76ch !important;
  }

  html.annotation-reading-mode [data-annotation-reading-root="true"] :where(img, video, canvas, svg, iframe) {
    max-width: 100% !important;
    height: auto !important;
  }

  html.annotation-reading-mode [data-annotation-reading-root="true"] :where(pre, table) {
    max-width: 100% !important;
    overflow: auto !important;
  }
`;

export function applyReadingMode(doc: Document, contentRoot: HTMLElement): () => void {
  const body = doc.body;
  const html = doc.documentElement;
  if (!body || !html || !body.contains(contentRoot)) return () => undefined;

  const readingRoot = contentRoot === body ? findBestContentNode(body) : contentRoot;
  if (!body.contains(readingRoot)) return () => undefined;

  const originalBodyChildren = Array.from(body.childNodes);
  const originalParent = readingRoot.parentNode;
  const originalNextSibling = readingRoot.nextSibling;
  const originalRootAttribute = readingRoot.getAttribute(READING_MODE_ROOT_ATTRIBUTE);
  const hadRootAttribute = readingRoot.hasAttribute(READING_MODE_ROOT_ATTRIBUTE);
  const htmlHadClass = html.classList.contains(READING_MODE_CLASS);
  const bodyHadClass = body.classList.contains(READING_MODE_CLASS);

  let style = doc.getElementById(READING_MODE_STYLE_ID) as HTMLStyleElement | null;
  const createdStyle = !style;
  if (!style) {
    style = doc.createElement("style");
    style.id = READING_MODE_STYLE_ID;
    style.textContent = READING_MODE_CSS;
    doc.head.appendChild(style);
  }

  html.classList.add(READING_MODE_CLASS);
  body.classList.add(READING_MODE_CLASS);
  readingRoot.setAttribute(READING_MODE_ROOT_ATTRIBUTE, "true");

  if (readingRoot !== body) {
    body.replaceChildren(readingRoot);
  }

  let restored = false;
  return () => {
    if (restored) return;
    restored = true;

    try {
      if (readingRoot !== body) {
        if (originalParent && originalParent !== body) {
          readingRoot.remove();
          try {
            originalParent.insertBefore(readingRoot, originalNextSibling);
          } catch {
            originalParent.appendChild(readingRoot);
          }
        }
        body.replaceChildren(...originalBodyChildren);
      }

      if (hadRootAttribute) {
        readingRoot.setAttribute(READING_MODE_ROOT_ATTRIBUTE, originalRootAttribute ?? "");
      } else {
        readingRoot.removeAttribute(READING_MODE_ROOT_ATTRIBUTE);
      }

      if (!htmlHadClass) html.classList.remove(READING_MODE_CLASS);
      if (!bodyHadClass) body.classList.remove(READING_MODE_CLASS);
      if (createdStyle) style?.remove();
    } catch {
      // Ignore cleanup errors on detached iframes.
    }
  };
}
