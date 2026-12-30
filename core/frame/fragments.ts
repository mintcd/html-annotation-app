function comparablePathname(pathname: string): string {
  return pathname === "/" ? pathname : pathname.replace(/\/+$/, "");
}

export function sameDocumentFragment(
  targetUrl: string,
  currentPageUrl: string,
): string | null {
  try {
    const target = new URL(targetUrl);
    const current = new URL(currentPageUrl);
    const fragment = target.hash || (target.href.endsWith("#") ? "#" : "");
    if (!fragment) return null;

    const sameDocument =
      target.origin === current.origin
      && comparablePathname(target.pathname) === comparablePathname(current.pathname)
      && target.search === current.search;

    return sameDocument ? fragment : null;
  } catch {
    return null;
  }
}
