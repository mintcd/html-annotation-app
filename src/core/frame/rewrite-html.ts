import * as cheerio from "cheerio";
import {
  htmlSourceBase,
  installFrameSourceBase,
  storedHtmlSourceBase,
} from "./sourceBase.ts";
import {
  resolveUrl,
  isSameOriginUrl,
  rewriteCssUrls,
  rewriteSrcset,
  shouldSkipUrlRewrite,
  toProxyAssetUrl,
} from "./rewrite-urls.ts";

export type FrameHtmlTransform = ($: cheerio.CheerioAPI) => void;

export const BLOCKED_SCRIPT_HOSTS: readonly string[] = [
  "googletagmanager.com",
  "google-analytics.com",
  "analytics.google.com",
  "hotjar.com",
  "static.hotjar.com",
  "script.hotjar.com",
  "doubleclick.net",
  "googlesyndication.com",
  "adservice.google.com",
  "connect.facebook.net",
  "sc-static.net",
  "cdn.cookielaw.org",
  "cdn.onetrust.com",
  "onetrust.com",
  "cookiebot.com",
  "usercentrics.eu",
  "trustarc.com",
];

type FrameUrlOptions = {
  site: string;
  siteOrigin: string;
  sourceUrl: string;
  appOrigin: string;
};

export function rewriteFrameUrls($: cheerio.CheerioAPI, options: FrameUrlOptions): void {
  const { site, siteOrigin, sourceUrl, appOrigin } = options;
  const sourceBase = htmlSourceBase($, sourceUrl);
  const documentBase = isSameOriginUrl(sourceBase, siteOrigin)
    ? toProxyAssetUrl(site, sourceBase, appOrigin)
    : sourceBase;

  // Relative resources can use the browser's normal URL resolution. Rewrite
  // only references that would otherwise escape the correct source/proxy URL.
  const resourceUrl = (absolute: string, raw = absolute): string => {
    const target = isSameOriginUrl(absolute, siteOrigin)
      ? toProxyAssetUrl(site, absolute, appOrigin)
      : absolute;
    return resolveUrl(documentBase, raw) === target ? raw : target;
  };
  const rewriteResource = (raw: string): string => resourceUrl(resolveUrl(sourceBase, raw), raw);

  installFrameSourceBase($, sourceBase, documentBase);

  $('[src]').each((_, el) => {
    const src = $(el).attr('src') || '';
    if (!shouldSkipUrlRewrite(src)) $(el).attr('src', rewriteResource(src));
  });

  $('[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (shouldSkipUrlRewrite(href, { skipFragments: false })) return;
    if (el.tagName === 'link') {
      if (!shouldSkipUrlRewrite(href)) {
        $(el).attr('href', rewriteResource(href));
        const stylesheet = ($(el).attr('rel') || '').toLowerCase().split(/\s+/).includes('stylesheet');
        if (stylesheet && isSameOriginUrl(resolveUrl(sourceBase, href), siteOrigin)) {
          // The CSS proxy rewrites dependencies, so the original byte hash
          // no longer describes the response served to the browser.
          $(el).removeAttr('integrity');
        }
      }
    } else if (el.tagName === 'a' || el.tagName === 'area') {
      // Keep modified clicks and native navigation on the original website.
      // Normal clicks are resolved by the parent annotator's link interceptor.
      $(el).attr('href', resolveUrl(sourceBase, href));
    }
  });

  $('[action]').each((_, el) => {
    const action = $(el).attr('action') || '';
    if (!shouldSkipUrlRewrite(action, { skipFragments: false })) {
      $(el).attr('action', resolveUrl(sourceBase, action));
    }
  });

  $('[srcset]').each((_, el) => {
    $(el).attr('srcset', rewriteSrcset($(el).attr('srcset') || '', rewriteResource));
  });

  $('[style]').each((_, el) => {
    $(el).attr('style', rewriteCssUrls($(el).attr('style') || '', sourceBase, resourceUrl));
  });
  $('style').each((_, el) => {
    $(el).text(rewriteCssUrls($(el).html() || '', sourceBase, resourceUrl));
  });
}


export function isBlockedScriptHost(src: string): boolean {
  try {
    const host = new URL(src).hostname;
    return BLOCKED_SCRIPT_HOSTS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    );
  } catch {
    return false;
  }
}

export function isJsonOnly(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
    || (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function isExecutableScriptType(type: string): boolean {
  const normalized = type.trim().toLowerCase();
  return (
    normalized === ""
    || normalized === "module"
    || normalized === "text/javascript"
    || normalized === "application/javascript"
    || normalized === "text/ecmascript"
    || normalized === "application/ecmascript"
    || normalized === "importmap"
    || normalized === "speculationrules"
    || normalized.includes("javascript")
    || normalized.endsWith("/ecmascript")
  );
}

export function disableStoredHtmlExecution($: cheerio.CheerioAPI): void {
  $('meta[http-equiv="refresh"]').remove();

  $("script").each((_, el) => {
    const type = $(el).attr("type") || "";
    if (!isExecutableScriptType(type)) return;

    const src = $(el).attr("src");
    if (src) $(el).attr("data-annotation-original-src", src);
    $(el)
      .removeAttr("src")
      .attr("type", "application/x-annotation-disabled-script")
      .text("");
  });

  $("iframe").each((_, el) => {
    $(el).attr("sandbox", "");
    if ($(el).attr("srcdoc")) {
      $(el)
        .attr("data-annotation-original-srcdoc", "")
        .removeAttr("srcdoc");
    }
  });

  $("*").each((_, el) => {
    const attribs = (el as { attribs?: Record<string, string> }).attribs ?? {};
    for (const name of Object.keys(attribs)) {
      if (/^on/i.test(name)) $(el).removeAttr(name);
    }
  });
}

export function buildFrameErrorHtml(message: string): string {
  return `<!doctype html><html><head>
<meta name="frame-error" content=${JSON.stringify(message)}>
</head><body></body></html>`;
}

export function transformStoredFrameHtml(input: {
  readonly html: string;
  readonly targetUrl: string;
  readonly htmlTransforms?: readonly FrameHtmlTransform[];
}): string {
  const $ = cheerio.load(input.html);
  const sourceBase = storedHtmlSourceBase($, input.targetUrl);
  $('meta[http-equiv="Content-Security-Policy"]').remove();
  $('meta[http-equiv="X-Frame-Options"]').remove();
  disableStoredHtmlExecution($);
  installFrameSourceBase($, sourceBase);
  for (const transform of input.htmlTransforms ?? []) transform($);
  return $.html();
}

export function transformFetchedFrameHtml(input: {
  readonly html: string;
  readonly site: string;
  readonly siteOrigin: string;
  readonly finalUrl: string;
  readonly appOrigin: string;
  readonly htmlTransforms?: readonly FrameHtmlTransform[];
}): string {
  const $ = cheerio.load(input.html);
  const base = htmlSourceBase($, input.finalUrl);

  $('meta[http-equiv="Content-Security-Policy"]').remove();
  $('meta[http-equiv="X-Frame-Options"]').remove();
  $(
    'link[rel~="preload"], link[rel~="prefetch"], link[rel~="modulepreload"], link[rel~="preconnect"], link[rel~="dns-prefetch"]',
  ).remove();

  $("script[src]").each((_, el) => {
    const src = $(el).attr("src") || "";
    if (isBlockedScriptHost(resolveUrl(base, src))) $(el).remove();
  });

  rewriteFrameUrls($, {
    site: input.site,
    siteOrigin: input.siteOrigin,
    sourceUrl: input.finalUrl,
    appOrigin: input.appOrigin,
  });

  for (const transform of input.htmlTransforms ?? []) transform($);
  return $.html();
}
