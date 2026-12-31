const DEFAULT_MAX_OFFLINE_ASSETS = 150;

const CSS_URL_PATTERN = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi;
const CSS_IMPORT_PATTERN = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^"'\s;)]+))(?:\s*\))?/gi;

export function parseSrcsetUrls(srcset: string): string[] {
  const urls: string[] = [];
  if (!srcset.trim()) return urls;

  // Split on commas that separate candidates (commas can appear inside URLs
  // before a descriptor, so split when a comma is followed by whitespace + URL
  // or when no descriptor is present).
  let current = "";
  let index = 0;
  while (index < srcset.length) {
    const ch = srcset[index];
    if (ch === ",") {
      const trimmed = current.trim();
      const hasWhitespace = /\s/.test(trimmed);
      const nextChunk = srcset.slice(index + 1).trimStart();
      if (hasWhitespace || !nextChunk || /^[a-z0-9./:_-]/i.test(nextChunk)) {
        const candidate = trimmed.split(/\s+/)[0];
        if (candidate) urls.push(candidate);
        current = "";
        index += 1;
        continue;
      }
    }
    current += ch;
    index += 1;
  }

  const last = current.trim().split(/\s+/)[0];
  if (last) urls.push(last);
  return urls;
}

export function extractCssAssetUrls(css: string, stylesheetUrl: string): string[] {
  const raw: string[] = [];

  CSS_URL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSS_URL_PATTERN.exec(css)) !== null) {
    const candidate = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (candidate) raw.push(candidate);
  }

  CSS_IMPORT_PATTERN.lastIndex = 0;
  while ((match = CSS_IMPORT_PATTERN.exec(css)) !== null) {
    const candidate = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (candidate) raw.push(candidate);
  }

  return filterCacheableAssetUrls(raw, stylesheetUrl);
}

export function filterCacheableAssetUrls(
  rawUrls: Iterable<string>,
  baseUrl: string,
  options?: { readonly maxCount?: number },
): string[] {
  const maxCount = options?.maxCount ?? DEFAULT_MAX_OFFLINE_ASSETS;
  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const candidate of rawUrls) {
    if (resolved.length >= maxCount) break;
    const trimmed = candidate.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const lower = trimmed.toLowerCase();
    if (
      lower.startsWith("data:")
      || lower.startsWith("blob:")
      || lower.startsWith("javascript:")
      || lower.startsWith("mailto:")
      || lower.startsWith("about:")
    ) {
      continue;
    }

    try {
      const url = new URL(trimmed, baseUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      url.hash = "";
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      resolved.push(url.href);
    } catch {
      // Skip malformed URLs.
    }
  }

  return resolved;
}
