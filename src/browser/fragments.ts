import { sameDocumentFragment } from "../core/frame/fragments.ts";

export { sameDocumentFragment };

function frameFragmentTarget(doc: Document, fragment: string): Element | null {
  if (fragment === "#") return doc.documentElement;
  const rawIdentifier = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (!rawIdentifier) return null;

  let identifier = rawIdentifier;
  try {
    identifier = decodeURIComponent(rawIdentifier);
  } catch {
    // Invalid percent escapes are still valid literal characters in an id.
  }

  return doc.getElementById(identifier) ?? doc.getElementsByName(identifier).item(0);
}

const fragmentScrollOptions: ScrollIntoViewOptions = { behavior: "auto", block: "start" };

export function scrollToFrameFragment(doc: Document, fragment: string): boolean {
  const target = frameFragmentTarget(doc, fragment);
  target?.scrollIntoView(fragmentScrollOptions);
  return !!target;
}

export function pushFrameFragment(
  doc: Document,
  fragment: string,
  appWindow: Pick<Window, "location" | "history">,
  options: { requireTarget?: boolean } = {},
): boolean {
  const target = frameFragmentTarget(doc, fragment);
  if (options.requireTarget && !target) return false;

  const { location, history } = appWindow;
  const frame = doc.defaultView;
  if (frame) {
    // The parent owns the history entry, but the reader scrolls inside the iframe.
    history.replaceState({
      ...history.state,
      __annotationFrameScroll: { href: location.href, left: frame.scrollX, top: frame.scrollY },
    }, "");
  }

  const appUrl = new URL(location.href);
  appUrl.hash = fragment;
  history.pushState(null, "", `${appUrl.pathname}${appUrl.search}${appUrl.hash || "#"}`);
  target?.scrollIntoView(fragmentScrollOptions);
  return true;
}

export function navigateToFrameFragment(
  doc: Document,
  targetUrl: string,
  currentPageUrl: string,
  appWindow: Pick<Window, "location" | "history">,
): boolean {
  const fragment = sameDocumentFragment(targetUrl, currentPageUrl);
  if (!fragment) return false;

  return pushFrameFragment(doc, fragment, appWindow);
}

export function startFrameHistory(doc: Document, appWindow: Window): () => void {
  let restoredHref: string;
  const restore = () => {
    const { location, history } = appWindow;
    restoredHref = location.href;
    const saved = history.state?.__annotationFrameScroll;
    if (saved?.href === location.href && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
      doc.defaultView?.scrollTo({ left: saved.left, top: saved.top, behavior: "instant" });
      return;
    }

    const fragment = location.hash || (location.href.endsWith("#") ? "#" : "");
    scrollToFrameFragment(doc, fragment);
  };
  const handleHashChange = () => {
    // Traversal can dispatch hashchange after popstate for the same entry.
    if (appWindow.location.href !== restoredHref) restore();
  };

  restore();
  appWindow.addEventListener("popstate", restore);
  appWindow.addEventListener("hashchange", handleHashChange);
  return () => {
    appWindow.removeEventListener("popstate", restore);
    appWindow.removeEventListener("hashchange", handleHashChange);
  };
}
