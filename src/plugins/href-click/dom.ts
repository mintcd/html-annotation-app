import {
  navigateToFrameFragment,
  pushFrameFragment,
  scrollToFrameFragment,
} from "../../browser/fragments.ts";
import {
  htmlAliasFragment,
  resolveHref,
  sourceBaseMetaSelector,
} from "./resolve.ts";

export type HrefClickInterceptorOptions = {
  sourcePageUrl: string;
  appWindow?: Pick<Window, "location" | "history">;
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

export function startHrefClickInterceptor(
  doc: Document,
  promptHref: (href: string) => void,
  { sourcePageUrl, appWindow = window }: HrefClickInterceptorOptions,
): () => void {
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
    if (!anchor) return;

    const href = resolveHref(anchor.getAttribute("href"), {
      appOrigin: appWindow.location.origin,
      sourcePageUrl,
      sourceBaseUrl: doc.querySelector<HTMLMetaElement>(sourceBaseMetaSelector())?.content,
      documentBaseUrl: doc.baseURI,
      documentUrl: doc.location?.href,
    });
    if (!href) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (navigateToFrameFragment(doc, href, sourcePageUrl, appWindow)) return;

    // A filename match alone is ambiguous. Verify the destination in this frame.
    const fragment = htmlAliasFragment(href, sourcePageUrl);
    if (fragment && scrollToFrameFragment(doc, fragment)) {
      pushFrameFragment(appWindow, fragment);
      return;
    }
    promptHref(href);
  };

  frameWindow?.addEventListener("click", handleClick, listenerOptions);
  doc.addEventListener("click", handleClick, listenerOptions);
  return () => {
    frameWindow?.removeEventListener("click", handleClick, listenerOptions);
    doc.removeEventListener("click", handleClick, listenerOptions);
  };
}
