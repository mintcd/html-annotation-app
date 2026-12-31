import { normalizeUserId } from "../auth/syncIdentity.ts";
import { normalizeUrl, toAnnotatorPath } from "../utils/url.ts";

export const FRAME_CACHE_SCOPE_PARAM = "__annotation_cache_scope";

export function frameCacheScopeForUserId(userId: string): string {
  return `u-${stableScopeId(normalizeUserId(userId))}`;
}

export function withFrameCacheScope(
  frameUrl: string,
  userId: string,
  base = "http://localhost",
): string {
  const absoluteInput = /^[a-z][a-z0-9+.-]*:/i.test(frameUrl);
  const url = new URL(frameUrl, base);
  url.searchParams.set(FRAME_CACHE_SCOPE_PARAM, frameCacheScopeForUserId(userId));
  return absoluteInput ? url.href : `${url.pathname}${url.search}${url.hash}`;
}

export function stripFrameCacheScopeFromSearch(search: string): string {
  if (!search) return "";

  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  params.delete(FRAME_CACHE_SCOPE_PARAM);

  const normalized = params.toString();
  return normalized ? `?${normalized}` : "";
}

export function annotatorRouteUrlForPage(
  siteId: string,
  pageUrl: string,
  base?: string,
): string {
  const normalizedPageUrl = normalizeUrl(pageUrl);
  const routePath = toAnnotatorPath(siteId, normalizedPageUrl, normalizedPageUrl);
  if (!base) return routePath;
  const url = new URL(routePath, base);
  url.hash = "";
  return url.href;
}

export function scopedFrameUrlForPage(
  siteId: string,
  pageUrl: string,
  userId: string,
  base?: string,
): string {
  const normalizedPageUrl = normalizeUrl(pageUrl);
  const parsed = new URL(normalizedPageUrl);
  const pathname = parsed.pathname === "/" ? "" : parsed.pathname;
  const relative = `/frame/${encodeURIComponent(siteId)}${pathname}${parsed.search}`;
  const scoped = withFrameCacheScope(relative, userId, base ?? "http://localhost");
  return base ? new URL(scoped, base).href : scoped;
}

function stableScopeId(value: string): string {
  let left = 0x811c9dc5;
  let right = 0x9e3779b9;

  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    left = Math.imul(left ^ code, 0x01000193);
    right = Math.imul(right ^ code, 0x85ebca6b);
  }

  return `${(left >>> 0).toString(16).padStart(8, "0")}${(right >>> 0).toString(16).padStart(8, "0")}`;
}
