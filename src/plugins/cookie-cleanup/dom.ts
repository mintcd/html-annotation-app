const COOKIE_BANNER_SELECTORS = [
  'dialog.cc-banner[open]',
  'dialog[class*="cc-banner"]',
  "[data-cc-banner]",
  '[class*="cookie"]',
  '[id*="cookie"]',
  '[class*="consent"]',
  '[id*="consent"]',
  '[class*="gdpr"]',
  '[id*="gdpr"]',
  ".cc-banner",
  ".cookie-banner",
  ".cookie-consent",
  ".cookie-overlay",
];
const CLEANUP_DEBOUNCE_MS = 250;

function removeElement(element: Element | null): void {
  if (!element) return;

  try {
    if (element.tagName.toLowerCase() === "dialog") {
      try {
        (element as HTMLDialogElement).close?.();
      } catch {
        // Ignore close errors.
      }
    }
    element.remove();
  } catch {
    // Ignore removal errors.
  }
}

function cleanupCookieBanners(doc: Document, target: Element | Document): void {
  try {
    for (const selector of COOKIE_BANNER_SELECTORS) {
      target.querySelectorAll(selector).forEach(removeElement);
    }

    target
      .querySelectorAll(".cookie-overlay, .cc-overlay, .consent-overlay")
      .forEach(removeElement);

    try { doc.documentElement.style.overflow = ""; } catch { /* ignore */ }
    try { doc.body.style.overflow = ""; } catch { /* ignore */ }

    ["modal-open", "has-cookie-banner", "no-scroll"].forEach((className) => {
      doc.documentElement.classList.remove(className);
      doc.body?.classList.remove(className);
    });
  } catch {
    // Ignore cleanup errors on detached documents.
  }
}

export function startCookieBannerCleanup(doc: Document, target: HTMLElement): () => void {
  let cleaning = false;
  let cleanupTimer: number | null = null;

  const runCleanup = () => {
    if (cleaning) return;
    cleaning = true;
    cleanupCookieBanners(doc, target);
    cleaning = false;
  };

  const scheduleCleanup = () => {
    if (cleaning || cleanupTimer !== null) return;
    cleanupTimer = window.setTimeout(() => {
      cleanupTimer = null;
      runCleanup();
    }, CLEANUP_DEBOUNCE_MS);
  };

  runCleanup();

  const observer = new MutationObserver(() => {
    scheduleCleanup();
  });

  try {
    observer.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  } catch {
    observer.observe(doc.body || doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  }

  const timeouts = [200, 800, 2000].map((delay) => window.setTimeout(runCleanup, delay));

  return () => {
    observer.disconnect();
    if (cleanupTimer !== null) window.clearTimeout(cleanupTimer);
    timeouts.forEach((timeoutId) => window.clearTimeout(timeoutId));
  };
}
