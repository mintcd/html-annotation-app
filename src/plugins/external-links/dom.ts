import {
  FRAME_SOURCE_BASE_META_NAME,
  resolveExternalLinkHref,
} from "./resolve.ts";

export type ExternalLinkInterceptorOptions = {
  appOrigin?: string;
  sourcePageUrl?: string;
};

function eventTargetElement(target: EventTarget | null, doc: Document): Element | null {
  if (!target) return null;

  const frameWindow = doc.defaultView;
  if (frameWindow?.Element && target instanceof frameWindow.Element) {
    return target;
  }

  if (frameWindow?.Node && target instanceof frameWindow.Node) {
    const node = target as Node;
    return node.nodeType === 1 ? (node as Element) : node.parentElement;
  }

  const maybeElement = target as {
    closest?: unknown;
    parentElement?: { closest?: unknown };
  };
  if (typeof maybeElement.closest === "function") return target as Element;
  if (typeof maybeElement.parentElement?.closest === "function") {
    return maybeElement.parentElement as Element;
  }

  return null;
}

export function startExternalLinkInterceptor(
  doc: Document,
  onExternalHref: (href: string) => void,
  options: ExternalLinkInterceptorOptions = {},
): () => void {
  const appOrigin = options.appOrigin || window.location.origin;
  const frameWindow = doc.defaultView;
  const listenerOptions = { capture: true };

  const handleClick = (event: MouseEvent) => {
    if (
      event.button !== 0
      || event.altKey
      || event.ctrlKey
      || event.metaKey
      || event.shiftKey
    ) return;

    const target = eventTargetElement(event.target, doc);
    const anchor = target?.closest<HTMLAnchorElement | HTMLAreaElement>("a[href], area[href]");
    const href = resolveExternalLinkHref(anchor?.getAttribute("href"), {
      appOrigin,
      sourcePageUrl: options.sourcePageUrl,
      sourceBaseUrl: doc
        .querySelector<HTMLMetaElement>(`meta[name="${FRAME_SOURCE_BASE_META_NAME}"]`)
        ?.content,
      documentBaseUrl: anchor?.ownerDocument.baseURI,
      documentUrl: anchor?.ownerDocument.location?.href,
    });
    if (!href) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    onExternalHref(href);
  };

  frameWindow?.addEventListener("click", handleClick, listenerOptions);
  doc.addEventListener("click", handleClick, listenerOptions);
  return () => {
    frameWindow?.removeEventListener("click", handleClick, listenerOptions);
    doc.removeEventListener("click", handleClick, listenerOptions);
  };
}
