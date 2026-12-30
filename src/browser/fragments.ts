import { sameDocumentFragment } from "../core/frame/fragments.ts";

export { sameDocumentFragment };

export function scrollToFrameFragment(doc: Document, fragment: string): boolean {
  if (fragment === "#") {
    doc.documentElement.scrollIntoView({ behavior: "auto", block: "start" });
    return true;
  }
  const rawIdentifier = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (!rawIdentifier) return false;

  let identifier = rawIdentifier;
  try {
    identifier = decodeURIComponent(rawIdentifier);
  } catch {
    // Invalid percent escapes are still valid literal characters in an id.
  }

  const target =
    doc.getElementById(identifier) ?? doc.getElementsByName(identifier).item(0);
  if (!target) return false;

  target.scrollIntoView({ behavior: "auto", block: "start" });
  return true;
}

export function pushFrameFragment(
  appWindow: Pick<Window, "location" | "history">,
  fragment: string,
): void {
  const appUrl = new URL(appWindow.location.href);
  appUrl.hash = fragment;
  appWindow.history.pushState(null, "", `${appUrl.pathname}${appUrl.search}${appUrl.hash}`);
}

export function navigateToFrameFragment(
  doc: Document,
  targetUrl: string,
  currentPageUrl: string,
  appWindow: Pick<Window, "location" | "history">,
): boolean {
  const fragment = sameDocumentFragment(targetUrl, currentPageUrl);
  if (!fragment) return false;

  pushFrameFragment(appWindow, fragment);
  scrollToFrameFragment(doc, fragment);
  return true;
}
