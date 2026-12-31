import {
  FRAME_CACHE_PREFIX,
  FRAME_CACHE_VERSION,
  frameCacheName,
  normalizeFrameUrl,
  stableFrameId,
} from "../core/frame/cacheKey.ts";
import {
  extractCssAssetUrls,
  filterCacheableAssetUrls,
  parseSrcsetUrls,
} from "../core/frame/offlineAssets.ts";

export { frameCacheName, normalizeFrameUrl, stableFrameId };

const FRAME_WORKER_PATH = "/sw.js";
const FRAME_WORKER_SCOPE = "/";
const CONTROL_CACHE = `annotation-frame-control-${FRAME_CACHE_VERSION}`;
const APP_SHELL_CACHE = "app-shell-v1";
const FRAME_REFRESH_HEADER = "X-Annotation-Frame-Refresh";
const FRAME_ERROR_HEADER = "X-Annotation-Frame-Error";
const WORKER_READY_TIMEOUT_MS = 2_000;
const FRAME_LOAD_TIMEOUT_MS = 45_000;
const ASSET_FETCH_TIMEOUT_MS = 10_000;
const ASSET_FETCH_CONCURRENCY = 6;
const OFFLINE_BROADCAST_CHANNEL = "annotation-offline-pages";

type WorkerReply = {
  type: string;
  requestId?: string;
  error?: string;
};

export type SaveFrameOfflineOptions = {
  readonly frameUrl: string;
  readonly routeUrl?: string;
  /** Optional live iframe document for capturing runtime-loaded assets too. */
  readonly liveDocument?: Document | null;
};

let workerReadyPromise: Promise<ServiceWorker | undefined> | undefined;
const localOfflineListeners = new Set<() => void>();

function browserOrigin(): string {
  return typeof window !== "undefined" ? window.location.origin : "http://localhost";
}

function hasCacheStorage(): boolean {
  return typeof caches !== "undefined" && typeof caches.open === "function";
}

function refreshControlUrl(frameId: string, origin: string): string {
  return new URL(`/__annotation_frame_cache__/refresh/${frameId}`, origin).href;
}

function offlineControlUrl(frameId: string, origin: string): string {
  return new URL(`/__annotation_frame_cache__/offline/${frameId}`, origin).href;
}

function routeControlUrl(normalizedRouteUrl: string, origin: string): string {
  return new URL(
    `/__annotation_frame_cache__/route?url=${encodeURIComponent(normalizedRouteUrl)}`,
    origin,
  ).href;
}

function notifyOfflineStatusChanged(): void {
  for (const listener of localOfflineListeners) {
    listener();
  }
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(OFFLINE_BROADCAST_CHANNEL);
      channel.postMessage({ type: "offline-status-changed" });
      channel.close();
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts.
    }
  }
}

export function subscribeOfflineStatus(listener: () => void): () => void {
  localOfflineListeners.add(listener);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(OFFLINE_BROADCAST_CHANNEL);
      channel.onmessage = () => listener();
    } catch {
      channel = null;
    }
  }

  return () => {
    localOfflineListeners.delete(listener);
    channel?.close();
  };
}

export async function ensureFrameCacheReady(): Promise<boolean> {
  return Boolean(await getFrameCacheWorker());
}

export async function isFrameOffline(frameUrl: string): Promise<boolean> {
  if (!hasCacheStorage()) return false;
  try {
    const origin = browserOrigin();
    const normalized = normalizeFrameUrl(frameUrl, origin);
    const frameId = stableFrameId(normalized);
    const controlCache = await caches.open(CONTROL_CACHE);
    const marker = await controlCache.match(offlineControlUrl(frameId, origin));
    if (!marker) return false;

    const frameCache = await caches.open(`${FRAME_CACHE_PREFIX}${frameId}`);
    const cachedDoc = await frameCache.match(normalized);
    return Boolean(cachedDoc);
  } catch {
    return false;
  }
}

export async function listOfflineFrameIds(): Promise<ReadonlySet<string>> {
  const result = new Set<string>();
  if (!hasCacheStorage()) return result;

  try {
    const [cacheNames, controlCache] = await Promise.all([
      caches.keys(),
      caches.open(CONTROL_CACHE),
    ]);
    const existingFrameIds = new Set<string>();
    for (const name of cacheNames) {
      if (name.startsWith(FRAME_CACHE_PREFIX)) {
        existingFrameIds.add(name.slice(FRAME_CACHE_PREFIX.length));
      }
    }

    const keys = await controlCache.keys();
    const markerPrefix = "/__annotation_frame_cache__/offline/";
    for (const request of keys) {
      try {
        const pathname = new URL(request.url).pathname;
        if (!pathname.startsWith(markerPrefix)) continue;
        const frameId = pathname.slice(markerPrefix.length);
        if (frameId && existingFrameIds.has(frameId)) {
          result.add(frameId);
        }
      } catch {
        // Skip malformed keys.
      }
    }
  } catch {
    // Return empty set if Cache Storage is unavailable.
  }

  return result;
}

function collectDomAssetUrls(doc: Document, fallbackBaseUrl: string): string[] {
  const raw: string[] = [];
  const baseHref = doc.querySelector("base[href]")?.getAttribute("href");
  let baseUrl = fallbackBaseUrl;
  if (baseHref) {
    try {
      baseUrl = new URL(baseHref, fallbackBaseUrl).href;
    } catch {
      baseUrl = fallbackBaseUrl;
    }
  }

  doc.querySelectorAll('link[rel~="stylesheet"][href], link[rel~="icon"][href]').forEach((el) => {
    const href = el.getAttribute("href");
    if (href) raw.push(href);
  });

  doc.querySelectorAll("img[src], source[src], script[src]").forEach((el) => {
    const src = el.getAttribute("src");
    if (src) raw.push(src);
  });

  doc.querySelectorAll("img[srcset], source[srcset]").forEach((el) => {
    const srcset = el.getAttribute("srcset");
    if (srcset) raw.push(...parseSrcsetUrls(srcset));
  });

  doc.querySelectorAll("style").forEach((el) => {
    const text = el.textContent;
    if (text) raw.push(...extractCssAssetUrls(text, baseUrl));
  });

  doc.querySelectorAll("[style]").forEach((el) => {
    const inlineStyle = el.getAttribute("style");
    if (inlineStyle && inlineStyle.includes("url(")) {
      raw.push(...extractCssAssetUrls(inlineStyle, baseUrl));
    }
  });

  try {
    const perfEntries = doc.defaultView?.performance?.getEntriesByType?.("resource") ?? [];
    for (const entry of perfEntries) {
      if (entry.name) raw.push(entry.name);
    }
  } catch {
    // Ignore performance API access issues.
  }

  return filterCacheableAssetUrls(raw, baseUrl);
}

function collectHtmlAssetUrls(html: string, frameUrl: string): string[] {
  if (typeof DOMParser === "undefined") return [];
  try {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    return collectDomAssetUrls(parsed, frameUrl);
  } catch {
    return [];
  }
}

function canCacheAssetResponse(response: Response): boolean {
  if (!(response.ok || response.type === "opaque")) return false;
  return response.status !== 206 && response.headers.get("vary") !== "*";
}

async function fetchAssetWithTimeout(
  url: string,
  origin: string,
): Promise<Response | null> {
  const sameOrigin = new URL(url).origin === origin;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? globalThis.setTimeout(() => controller.abort(), ASSET_FETCH_TIMEOUT_MS)
    : null;

  try {
    if (sameOrigin) {
      return await fetch(url, {
        credentials: "same-origin",
        signal: controller?.signal,
      });
    }
    try {
      return await fetch(url, {
        mode: "cors",
        credentials: "omit",
        signal: controller?.signal,
      });
    } catch {
      return await fetch(url, {
        mode: "no-cors",
        credentials: "omit",
        signal: controller?.signal,
      });
    }
  } catch {
    return null;
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
  }
}

async function cacheSubresources(
  cache: Cache,
  initialUrls: readonly string[],
  origin: string,
): Promise<void> {
  const visited = new Set<string>();
  const queue = [...initialUrls];
  const nestedCssAssets: string[] = [];

  const runBatch = async (urls: string[], parseCss: boolean) => {
    let cursor = 0;
    const worker = async () => {
      while (cursor < urls.length) {
        const url = urls[cursor++];
        if (!url || visited.has(url)) continue;
        visited.add(url);

        try {
          const existing = await cache.match(url);
          if (existing) continue;

          const response = await fetchAssetWithTimeout(url, origin);
          if (!response || !canCacheAssetResponse(response)) continue;

          if (parseCss && response.type !== "opaque") {
            const contentType = response.headers.get("content-type") ?? "";
            if (contentType.toLowerCase().includes("text/css")) {
              const cssText = await response.clone().text().catch(() => "");
              if (cssText) {
                nestedCssAssets.push(...extractCssAssetUrls(cssText, url));
              }
            }
          }

          await cache.put(url, response);
        } catch {
          // Best-effort: individual asset failures must not abort offline save.
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(ASSET_FETCH_CONCURRENCY, urls.length) },
      () => worker(),
    );
    await Promise.all(workers);
  };

  await runBatch(queue, true);
  if (nestedCssAssets.length > 0) {
    const dedupedNested = filterCacheableAssetUrls(nestedCssAssets, origin, { maxCount: 100 })
      .filter((url) => !visited.has(url));
    if (dedupedNested.length > 0) {
      await runBatch(dedupedNested, false);
    }
  }
}

export async function saveFrameOffline({
  frameUrl,
  routeUrl,
  liveDocument,
}: SaveFrameOfflineOptions): Promise<void> {
  if (!hasCacheStorage()) {
    throw new Error("Offline storage is unavailable in this browser.");
  }

  const origin = browserOrigin();
  const normalizedFrameUrl = normalizeFrameUrl(frameUrl, origin);
  const normalizedRouteUrl = routeUrl ? normalizeFrameUrl(routeUrl, origin) : undefined;
  const frameId = stableFrameId(normalizedFrameUrl);

  const frameResponse = await fetch(normalizedFrameUrl, {
    credentials: "same-origin",
  });
  if (!frameResponse.ok || frameResponse.headers.get(FRAME_ERROR_HEADER) === "1") {
    const detail =
      frameResponse.headers.get(FRAME_ERROR_HEADER) === "1"
        ? "The source page could not be fetched for offline use."
        : `The source page returned ${frameResponse.status}.`;
    throw new Error(detail);
  }

  const htmlText = await frameResponse.clone().text();

  let routeResponse: Response | null = null;
  if (normalizedRouteUrl) {
    try {
      const res = await fetch(normalizedRouteUrl, {
        credentials: "same-origin",
        headers: { Accept: "text/html" },
      });
      if (res.ok) routeResponse = res;
    } catch {
      // Keep going: frame bundle can still be stored even if route prefetch fails.
    }
  }

  const cache = await caches.open(frameCacheName(normalizedFrameUrl, origin));
  await cache.put(normalizedFrameUrl, frameResponse.clone());
  if (normalizedRouteUrl && routeResponse) {
    await cache.put(normalizedRouteUrl, routeResponse.clone());
  }

  // Write offline control markers directly into shared Cache Storage so the
  // Service Worker sees the opt-in state immediately (even before a newer SW
  // version finishes activating or during local dev).
  const controlCache = await caches.open(CONTROL_CACHE);
  await controlCache.put(
    offlineControlUrl(frameId, origin),
    new Response(
      JSON.stringify({
        frameUrl: normalizedFrameUrl,
        routeUrl: normalizedRouteUrl ?? null,
        savedAt: Date.now(),
      }),
      { headers: { "Content-Type": "application/json" } },
    ),
  );
  if (normalizedRouteUrl) {
    await controlCache.put(routeControlUrl(normalizedRouteUrl, origin), new Response(frameId));
  }

  const assetUrls = new Set<string>(collectHtmlAssetUrls(htmlText, normalizedFrameUrl));
  if (liveDocument) {
    for (const url of collectDomAssetUrls(liveDocument, normalizedFrameUrl)) {
      assetUrls.add(url);
    }
  }

  await cacheSubresources(cache, Array.from(assetUrls), origin);
  notifyOfflineStatusChanged();
}

export async function removeFrameOffline({
  frameUrl,
  routeUrl,
}: {
  readonly frameUrl: string;
  readonly routeUrl?: string;
}): Promise<void> {
  if (!hasCacheStorage()) return;

  const origin = browserOrigin();
  const normalizedFrameUrl = normalizeFrameUrl(frameUrl, origin);
  const normalizedRouteUrl = routeUrl ? normalizeFrameUrl(routeUrl, origin) : undefined;
  const frameId = stableFrameId(normalizedFrameUrl);

  let storedRouteUrl = normalizedRouteUrl;
  try {
    const controlCache = await caches.open(CONTROL_CACHE);
    if (!storedRouteUrl) {
      const marker = await controlCache.match(offlineControlUrl(frameId, origin));
      if (marker) {
        const parsed = (await marker.json().catch(() => null)) as { routeUrl?: unknown } | null;
        if (parsed && typeof parsed.routeUrl === "string") {
          storedRouteUrl = parsed.routeUrl;
        }
      }
    }
    await controlCache.delete(refreshControlUrl(frameId, origin));
    await controlCache.delete(offlineControlUrl(frameId, origin));
    if (storedRouteUrl) {
      await controlCache.delete(routeControlUrl(storedRouteUrl, origin));
    }
  } catch {
    // Ignore control cache cleanup failures.
  }

  await caches.delete(frameCacheName(normalizedFrameUrl, origin));
  if (storedRouteUrl) {
    try {
      const shellCache = await caches.open(APP_SHELL_CACHE);
      await shellCache.delete(storedRouteUrl);
    } catch {
      // Ignore app-shell cleanup failures.
    }
  }

  // Best-effort worker notification to clear any in-memory refresh timers.
  const worker = await getFrameCacheWorker();
  if (worker) {
    await sendWorkerRequest(
      worker,
      {
        type: "ANNOTATION_FRAME_CACHE_DELETE",
        frameUrl: normalizedFrameUrl,
        routeUrl: storedRouteUrl,
      },
      ["ANNOTATION_FRAME_CACHE_DELETED", "ANNOTATION_FRAME_OFFLINE_DISABLED"],
    ).catch(() => undefined);
  }

  notifyOfflineStatusChanged();
}

export async function refreshFrameBundle(
  frameUrl: string,
  iframe: HTMLIFrameElement,
): Promise<void> {
  const origin = browserOrigin();
  const normalized = normalizeFrameUrl(frameUrl, origin);
  const offlineEnabled = await isFrameOffline(normalized);

  if (!offlineEnabled) {
    await reloadFrame(iframe, normalized);
    return;
  }

  const worker = await getFrameCacheWorker();
  if (!worker) {
    throw new Error("The local page cache is not ready. Reload the app and try again.");
  }

  const response = await fetch(normalized, {
    cache: "reload",
    credentials: "same-origin",
    headers: { [FRAME_REFRESH_HEADER]: "1" },
  });

  if (!response.ok || response.headers.get(FRAME_ERROR_HEADER) === "1") {
    const detail =
      response.headers.get(FRAME_ERROR_HEADER) === "1"
        ? "The source page could not be fetched."
        : `The source page returned ${response.status}.`;
    throw new Error(detail);
  }

  const cache = await caches.open(frameCacheName(normalized, origin));
  await cache.put(normalized, response.clone());

  await sendWorkerRequest(
    worker,
    {
      type: "ANNOTATION_FRAME_REFRESH_ASSETS",
      frameUrl: normalized,
      durationMs: 60_000,
    },
    ["ANNOTATION_FRAME_REFRESH_READY"],
  );

  await reloadFrame(iframe, normalized);
}

export async function deleteFrameBundle(frameUrl: string, routeUrl?: string): Promise<void> {
  await removeFrameOffline({ frameUrl, routeUrl });
}

async function getFrameCacheWorker(): Promise<ServiceWorker | undefined> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return undefined;
  }

  if (!workerReadyPromise) {
    workerReadyPromise = findFrameCacheWorker().finally(() => {
      workerReadyPromise = undefined;
    });
  }

  return workerReadyPromise;
}

async function findFrameCacheWorker(): Promise<ServiceWorker | undefined> {
  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(FRAME_WORKER_PATH, {
      scope: FRAME_WORKER_SCOPE,
      updateViaCache: "none",
    });
  } catch {
    return undefined;
  }

  const deadline = Date.now() + WORKER_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const candidates = [
      navigator.serviceWorker.controller,
      registration.active,
    ].filter(
      (worker, index, list): worker is ServiceWorker =>
        Boolean(worker) && list.indexOf(worker) === index,
    );

    for (const worker of candidates) {
      if (await pingWorker(worker)) return worker;
    }

    await delay(75);
  }

  return undefined;
}

async function pingWorker(worker: ServiceWorker): Promise<boolean> {
  try {
    await sendWorkerRequest(
      worker,
      { type: "ANNOTATION_FRAME_CACHE_PING" },
      ["ANNOTATION_FRAME_CACHE_PONG"],
      200,
    );
    return true;
  } catch {
    return false;
  }
}

async function sendWorkerRequest(
  worker: ServiceWorker,
  message: Record<string, unknown>,
  successTypes: string[],
  timeoutMs = 2_000,
): Promise<WorkerReply> {
  const requestId = crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      channel.port1.close();
      reject(new Error("The page-cache worker did not respond."));
    }, timeoutMs);

    channel.port1.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (!reply || reply.requestId !== requestId) return;

      window.clearTimeout(timeout);
      channel.port1.close();
      if (successTypes.includes(reply.type)) resolve(reply);
      else reject(new Error(reply.error || "The page-cache worker rejected the request."));
    };

    try {
      worker.postMessage({ ...message, requestId }, [channel.port2]);
    } catch (error) {
      window.clearTimeout(timeout);
      channel.port1.close();
      reject(error);
    }
  });
}

function reloadFrame(iframe: HTMLIFrameElement, frameUrl: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("The refreshed page took too long to load."));
    }, FRAME_LOAD_TIMEOUT_MS);

    const handleLoad = () => {
      cleanup();
      resolve();
    };
    const handleError = () => {
      cleanup();
      reject(new Error("The refreshed page could not be loaded."));
    };
    const cleanup = () => {
      window.clearTimeout(timeout);
      iframe.removeEventListener("load", handleLoad);
      iframe.removeEventListener("error", handleError);
    };

    iframe.addEventListener("load", handleLoad, { once: true });
    iframe.addEventListener("error", handleError, { once: true });
    iframe.src = frameUrl;
  });
}

function delay(durationMs: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, durationMs));
}
