// Framed Page Proxy - thin imperative shell over pure core/frame/transformHtml.ts.

import { stripFrameCacheScopeFromSearch } from "@/src/core/frame/cacheScope";
import { scopedWebpageStorageKey } from "@/src/core/frame/pastedHtml";
import {
  buildFrameErrorHtml,
  transformFetchedFrameHtml,
  transformStoredFrameHtml,
} from "@/src/core/frame/transformHtml";
import { sourcePathnameFromRoute } from "@/src/core/frame/rewrite-urls";
import { injectFrameDarkModeStyles } from "@/src/plugins/dark-mode/proxy";
import { syncSessionFromRequest } from "@/src/server/auth";
import { findConfirmedSiteCookie, findConfirmedWebsite } from "@/src/server/d1";
import { getEnv } from "@/src/server/env";
import {
  OutboundFetchError,
  fetchOutboundUrl,
  readResponseText,
} from "@/src/server/outboundFetch";

const FRAME_MAX_HTML_BYTES = 5 * 1024 * 1024;
const FORWARD_HEADERS = [
  "user-agent",
  "accept",
  "accept-language",
  "accept-encoding",
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "upgrade-insecure-requests",
  "cache-control",
  "pragma",
] as const;

function frameErrorResponse(message: string): Response {
  return new Response(buildFrameErrorHtml(message), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Annotation-Frame-Error": "1",
    },
  });
}

function frameHtmlResponse(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "SAMEORIGIN",
    },
  });
}

export async function GET(
  request: Request,
  { params }: { params: { site: string; path?: string[] } },
): Promise<Response> {
  const { site, path } = params;
  const reqUrl = new URL(request.url);
  const session = syncSessionFromRequest(request);
  const upstreamSearch = stripFrameCacheScopeFromSearch(reqUrl.search);

  const [website, siteCookie] = await Promise.all([
    findConfirmedWebsite(session, site),
    findConfirmedSiteCookie(session, site),
  ]);
  if (!website) return frameErrorResponse(`Unknown site: ${site}`);

  const siteOrigin = website.origin;
  const pathname = sourcePathnameFromRoute(path, reqUrl.pathname);
  const targetUrl = `${siteOrigin}${pathname}${upstreamSearch}`;

  // Prefer user-pasted HTML stored in R2 when present.
  const r2Key = scopedWebpageStorageKey(session.userId, site, path, upstreamSearch);
  const stored = await getEnv().WEBPAGES_BUCKET.get(r2Key);
  if (stored) {
    const storedHtml = await stored.text();
    if (storedHtml) {
      return frameHtmlResponse(
        transformStoredFrameHtml({
          html: storedHtml,
          targetUrl,
          htmlTransforms: [injectFrameDarkModeStyles],
        }),
      );
    }
  }

  let html: string;
  let finalUrl: string;
  try {
    const reqHeaders: Record<string, string> = {};
    for (const header of FORWARD_HEADERS) {
      const value = request.headers.get(header);
      if (value) reqHeaders[header] = value;
    }
    reqHeaders["referer"] = `${siteOrigin}/`;
    if (siteCookie?.trim()) reqHeaders["cookie"] = siteCookie;

    const { response: upstream, finalUrl: upstreamUrl } = await fetchOutboundUrl(targetUrl, {
      headers: reqHeaders,
      allowedContentTypes: ["text/html", "application/xhtml+xml"],
      allowMissingContentType: true,
    });

    if (!upstream.ok) {
      return frameErrorResponse(
        `Source page returned ${upstream.status} ${upstream.statusText || "Error"}`,
      );
    }

    html = await readResponseText(upstream, FRAME_MAX_HTML_BYTES);
    finalUrl = upstreamUrl.href;
  } catch (error) {
    const message =
      error instanceof OutboundFetchError || error instanceof Error
        ? error.message
        : String(error);
    return frameErrorResponse(`Fetch error: ${message}`);
  }

  return frameHtmlResponse(
    transformFetchedFrameHtml({
      html,
      site,
      siteOrigin,
      finalUrl,
      appOrigin: reqUrl.origin,
      htmlTransforms: [injectFrameDarkModeStyles],
    }),
  );
}
