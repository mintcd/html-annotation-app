import { FRAME_SOURCE_BASE_META_NAME } from '../../core/frame/sourceBase.ts';

export { FRAME_SOURCE_BASE_META_NAME } from '../../core/frame/sourceBase.ts';

export type HrefResolutionOptions = {
  appOrigin: string;
  sourcePageUrl?: string;
  sourceBaseUrl?: string;
  documentBaseUrl?: string;
  documentUrl?: string;
};

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function linkResolutionBase({
  appOrigin,
  sourcePageUrl,
  sourceBaseUrl,
  documentBaseUrl,
  documentUrl,
}: HrefResolutionOptions): string | undefined {
  const sourceBaseOrigin = originOf(sourceBaseUrl);
  if (sourceBaseUrl && sourceBaseOrigin && sourceBaseOrigin !== appOrigin) {
    return sourceBaseUrl;
  }

  const documentBaseOrigin = originOf(documentBaseUrl);
  if (documentBaseUrl && documentBaseOrigin && documentBaseOrigin !== appOrigin) {
    return documentBaseUrl;
  }
  return sourcePageUrl || documentBaseUrl || documentUrl;
}

function sourceUrlFromProxy(link: URL, options: HrefResolutionOptions): string | null {
  if (!options.sourcePageUrl || !options.documentUrl) return null;

  const documentUrl = new URL(options.documentUrl);
  if (documentUrl.origin !== options.appOrigin) return null;
  const site = /^\/(?:frame|proxy)\/([A-Za-z0-9-]+)(?:\/|$)/.exec(documentUrl.pathname)?.[1];
  if (!site) return null;

  const prefix = `/proxy/${site}`;
  if (link.pathname !== prefix && !link.pathname.startsWith(`${prefix}/`)) return null;

  const origin = new URL(options.sourcePageUrl).origin;
  const path = link.pathname.slice(prefix.length) || '/';
  const fragment = link.hash || (link.href.endsWith('#') ? '#' : '');
  return `${origin}${path}${link.search}${fragment}`;
}

export function resolveHref(
  rawHref: string | null | undefined,
  options: HrefResolutionOptions,
): string | null {
  const href = rawHref?.trim();
  if (!href) return null;

  const lowerHref = href.toLowerCase();
  if (lowerHref.startsWith('javascript:')) return null;

  try {
    const { appOrigin } = options;
    const base = linkResolutionBase(options);
    const linkUrl = new URL(href, base);
    if (linkUrl.protocol !== 'http:' && linkUrl.protocol !== 'https:') return null;
    if (linkUrl.origin === appOrigin) return sourceUrlFromProxy(linkUrl, options);
    return linkUrl.href;
  } catch {
    return null;
  }
}

export function sourceBaseMetaSelector(): string {
  return `meta[name="${FRAME_SOURCE_BASE_META_NAME}"]`;
}

// Generated books served at /book/ may link to book.html#chapter. The
// annotator can also have a slashless /book base for a saved copy.
export function htmlAliasFragment(href: string, sourcePageUrl: string): string | null {
  const target = new URL(href);
  if (!target.hash || !/\.html?$/i.test(target.pathname)) return null;

  const page = new URL(sourcePageUrl);
  if (target.origin !== page.origin || target.search !== page.search) return null;

  const path = page.pathname.replace(/\/+$/, '');
  const name = path.slice(path.lastIndexOf('/') + 1);
  const stem = target.pathname.replace(/\.html?$/i, '');
  return name && (stem === path || stem === `${path}/${name}`) ? target.hash : null;
}
