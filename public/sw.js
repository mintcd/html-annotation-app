/*
 * Stable service-worker entry point.
 *
 * The sync host and Workbox share this application-owned worker, so background
 * delivery uses the same replica registry as the page without replacing the
 * frame cache or the existing registration lifecycle.
 *
 * Workbox is imported from local npm packages (bundled by vite-plugin-pwa at
 * build time via Rollup). This means Workbox is never fetched from a CDN, so
 * caching strategies continue to work even when the device is offline.
 *
 */

// ─── Sync-engine worker ──────────────────────────────────────────────────
import { attachSyncWorker } from '@mintcd/sync-engine/worker';
import syncConfig from '../sync.config.ts';

// attachSyncWorker handles only `message` (sync-engine:sync) and Background Sync
// `sync` (sync-engine:<scope>) events against the shared IndexedDB `dbName`.
// It never attaches a `fetch` listener, leaving Workbox and frame caches intact.
attachSyncWorker(self, {
  schema: syncConfig.schema,
  dbName: syncConfig.dbName,
  endpoint: syncConfig.endpoint,
  replica: syncConfig.replica,
  snapshotPageSize: syncConfig.snapshotPageSize,
  credentials: 'same-origin',
});

// ─── Workbox — locally bundled, never from CDN ────────────────────────────
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import {
  registerRoute,
  NavigationRoute,
} from 'workbox-routing';
import {
  NetworkFirst,
  CacheFirst,
  StaleWhileRevalidate,
} from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';

// ─── Skip-waiting support ─────────────────────────────────────────────────
// ServiceWorkerRegister.tsx sends this when a new SW is installed so users
// get updates immediately instead of waiting for all tabs to close.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// ─── Precache the app shell ────────────────────────────────────────────────
// self.__WB_MANIFEST is replaced at build time by vite-plugin-pwa with the
// versioned list of every JS/CSS/HTML/font/image asset in the build output.
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// ─── Navigation (SPA) fallback ────────────────────────────────────────────
// For any page navigation that isn't a frame/proxy URL, serve the precached
// root document so the app shell loads offline.
const appShellHandler = new NetworkFirst({
  cacheName: 'app-shell-v1',
  plugins: [
    new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 7 * 24 * 60 * 60 }),
  ],
});

registerRoute(
  new NavigationRoute(
    async (context) => {
      try {
        return await appShellHandler.handle(context);
      } catch {
        const offlineRoute = await matchOfflineNavigationRoute(context.request);
        if (offlineRoute) return offlineRoute;

        // Last-resort offline page served from precache
        const cached =
          (await caches.match('/')) ?? (await caches.match('/index.html'));
        if (cached) return cached;

        return new Response(
          '<!doctype html><html><head><title>Offline</title></head><body>' +
            '<h1>You are offline</h1>' +
            '<p>The app could not load. Please reconnect and refresh.</p>' +
            '</body></html>',
          { headers: { 'Content-Type': 'text/html' } },
        );
      }
    },
    {
      // Let the frame-cache listener below handle iframe documents and proxied assets.
      denylist: [/^\/frame\//, /^\/proxy\//],
    },
  ),
);

function isAppOwnedAsset(url) {
  if (url.origin !== self.location.origin) return false;
  const path = url.pathname;
  if (
    path.startsWith('/frame/') ||
    path.startsWith('/proxy/') ||
    path === '/api/website-logo' ||
    path.startsWith('/@') ||
    path.startsWith('/node_modules/') ||
    path.startsWith('/components/') ||
    path.startsWith('/src/') ||
    path.startsWith('/app/') ||
    path.startsWith('/lib/') ||
    /\.(?:ts|tsx|mts|cts|jsx)$/.test(path)
  ) {
    return false;
  }
  return true;
}

// ─── Static assets: app JS/CSS/fonts (cache-first, long TTL) ──────────────
registerRoute(
  ({ request, url }) =>
    isAppOwnedAsset(url) &&
    (request.destination === 'script' ||
      request.destination === 'style' ||
      request.destination === 'font'),
  new CacheFirst({
    cacheName: 'static-assets-v1',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 60,
        maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
      }),
    ],
  }),
);

// ─── Images: app icons/images (stale-while-revalidate) ────────────────────
registerRoute(
  ({ request, url }) =>
    isAppOwnedAsset(url) && request.destination === 'image',
  new StaleWhileRevalidate({
    cacheName: 'images-v1',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 100,
        maxAgeSeconds: 30 * 24 * 60 * 60,
      }),
    ],
  }),
);

// Session responses must reach the server to count as verified. Offline
// identity recovery is handled explicitly by the client session cache.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('api-session-v1'));
});

// ─── Frame-cache logic ─────────────────────────────────────────────────────
// Handles opt-in offline caching of annotated HTML frames, their annotator
// routes, and their sub-resources. Placed after Workbox routes so app-shell
// navigations take priority.
const FRAME_CACHE_VERSION = 'v2';
const FRAME_CACHE_PREFIX = `annotation-frame-${FRAME_CACHE_VERSION}-`;
const CONTROL_CACHE = `annotation-frame-control-${FRAME_CACHE_VERSION}`;

async function matchOfflineNavigationRoute(request) {
  try {
    const normalized = new URL(request.url, self.location.origin);
    normalized.hash = '';
    const candidates = [normalized.href];
    if (normalized.pathname.length > 1 && normalized.pathname.endsWith('/')) {
      const withoutSlash = new URL(normalized.href);
      withoutSlash.pathname = withoutSlash.pathname.replace(/\/+$/, '');
      candidates.push(withoutSlash.href);
    }

    const controlCache = await caches.open(CONTROL_CACHE);
    for (const candidate of candidates) {
      const routeEntry = await controlCache.match(
        new Request(
          new URL(
            `/__annotation_frame_cache__/route?url=${encodeURIComponent(candidate)}`,
            self.location.origin,
          ),
        ),
      );
      if (!routeEntry) continue;
      const frameId = (await routeEntry.text()).trim();
      if (!frameId) continue;
      const frameCache = await caches.open(`${FRAME_CACHE_PREFIX}${frameId}`);
      const hit =
        (await frameCache.match(candidate, { ignoreVary: true })) ??
        (await frameCache.match(request, { ignoreVary: true }));
      if (hit) return hit;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

(() => {
  'use strict';

  const FRAME_CACHE_FAMILY = 'annotation-frame-v';
  const LOGO_CACHE_VERSION = 'v1';
  const LOGO_CACHE = `annotation-site-logo-${LOGO_CACHE_VERSION}`;
  const LOGO_CACHE_FAMILY = 'annotation-site-logo-';
  const CONTROL_CACHE_FAMILY = 'annotation-frame-control-';
  const LEGACY_CACHE = 'frames-cache-v1';
  const FRAME_PATH_PREFIX = '/frame/';
  const LOGO_PATH = '/api/website-logo';
  const REFRESH_HEADER = 'x-annotation-frame-refresh';
  const FRAME_ERROR_HEADER = 'x-annotation-frame-error';
  const DEFAULT_REFRESH_WINDOW_MS = 60_000;

  const CACHEABLE_DESTINATIONS = new Set([
    'audio',
    'audioworklet',
    'embed',
    'font',
    'image',
    'manifest',
    'object',
    'paintworklet',
    'script',
    'sharedworker',
    'style',
    'track',
    'video',
    'worker',
    'xslt',
  ]);

  const refreshUntilByFrame = new Map();

  self.addEventListener('activate', (event) => {
    event.waitUntil(cleanOldFrameCaches().catch(() => undefined));
  });

  self.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || typeof data.type !== 'string') return;
    if (data.type === 'SKIP_WAITING') return; // handled above

    if (data.type === 'ANNOTATION_FRAME_CACHE_PING') {
      reply(event, {
        type: 'ANNOTATION_FRAME_CACHE_PONG',
        requestId: data.requestId,
        version: FRAME_CACHE_VERSION,
        offlineSupport: true,
      });
      return;
    }

    if (data.type === 'ANNOTATION_FRAME_OFFLINE_ENABLE') {
      event.waitUntil(
        enableFrameOffline(data.frameUrl, data.routeUrl).then(
          (result) =>
            reply(event, {
              type: 'ANNOTATION_FRAME_OFFLINE_ENABLED',
              requestId: data.requestId,
              ...result,
            }),
          (error) =>
            reply(event, {
              type: 'ANNOTATION_FRAME_OFFLINE_ERROR',
              requestId: data.requestId,
              error: error instanceof Error ? error.message : String(error),
            }),
        ),
      );
      return;
    }

    if (data.type === 'ANNOTATION_FRAME_OFFLINE_DISABLE') {
      event.waitUntil(
        deleteFrameCache(data.frameUrl, data.routeUrl).then(
          () =>
            reply(event, {
              type: 'ANNOTATION_FRAME_OFFLINE_DISABLED',
              requestId: data.requestId,
            }),
          (error) =>
            reply(event, {
              type: 'ANNOTATION_FRAME_OFFLINE_ERROR',
              requestId: data.requestId,
              error: error instanceof Error ? error.message : String(error),
            }),
        ),
      );
      return;
    }

    if (data.type === 'ANNOTATION_FRAME_REFRESH_ASSETS') {
      event.waitUntil(
        beginAssetRefresh(data).then(
          (result) =>
            reply(event, {
              type: 'ANNOTATION_FRAME_REFRESH_READY',
              requestId: data.requestId,
              ...result,
            }),
          (error) =>
            reply(event, {
              type: 'ANNOTATION_FRAME_REFRESH_ERROR',
              requestId: data.requestId,
              error: error instanceof Error ? error.message : String(error),
            }),
        ),
      );
      return;
    }

    if (data.type === 'ANNOTATION_FRAME_CACHE_DELETE') {
      event.waitUntil(
        deleteFrameCache(data.frameUrl, data.routeUrl).then(
          () =>
            reply(event, {
              type: 'ANNOTATION_FRAME_CACHE_DELETED',
              requestId: data.requestId,
            }),
          (error) =>
            reply(event, {
              type: 'ANNOTATION_FRAME_CACHE_DELETE_ERROR',
              requestId: data.requestId,
              error: error instanceof Error ? error.message : String(error),
            }),
        ),
      );
    }
  });

  self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET' || request.headers.has('range')) return;

    if (isFrameDocumentUrl(request.url)) {
      event.respondWith(serveFrameRequest(event, request.url));
      return;
    }

    if (isWebsiteLogoUrl(request.url)) {
      event.respondWith(serveWebsiteLogo(event));
      return;
    }

    if (!CACHEABLE_DESTINATIONS.has(request.destination)) return;
    event.respondWith(servePotentialFrameAsset(event));
  });

  async function serveWebsiteLogo(event) {
    let cache;
    try {
      cache = await caches.open(LOGO_CACHE);
    } catch {
      return fetch(event.request);
    }
    const cached = await matchSafely(cache, event.request);
    if (cached) {
      event.waitUntil(
        refreshWebsiteLogo(cache, event.request).catch(() => undefined),
      );
      return cached;
    }
    return refreshWebsiteLogo(cache, event.request);
  }

  async function refreshWebsiteLogo(cache, request) {
    const response = await fetch(request);
    if (canStoreLogo(response)) {
      await putSafely(cache, request, response.clone());
    }
    return response;
  }

  async function servePotentialFrameAsset(event) {
    let client;
    try {
      client = event.clientId
        ? await self.clients.get(event.clientId)
        : undefined;
    } catch {
      return fetch(event.request);
    }
    if (!client || !isFrameDocumentUrl(client.url)) {
      return fetch(event.request);
    }
    return serveFrameRequest(event, client.url);
  }

  async function serveFrameRequest(event, rawFrameUrl) {
    const frameUrl = normalizeFrameUrl(rawFrameUrl);
    const frameId = stableFrameId(frameUrl);
    const request = event.request;
    const isDocument = isFrameDocumentUrl(request.url);
    const explicitRefresh = request.headers.get(REFRESH_HEADER) === '1';

    const offlineEnabled = await isFrameOffline(frameId).catch(() => false);
    if (!offlineEnabled) {
      return fetch(request);
    }

    let cache;
    try {
      cache = await caches.open(`${FRAME_CACHE_PREFIX}${frameId}`);
    } catch {
      return fetch(request);
    }

    if (explicitRefresh) {
      return replaceFromNetwork(cache, request, isDocument);
    }

    const refreshAssets =
      !isDocument && (await isAssetRefreshActive(frameId).catch(() => false));
    if (isDocument && request.cache === 'reload') {
      await beginAssetRefresh({
        frameUrl,
        durationMs: DEFAULT_REFRESH_WINDOW_MS,
      }).catch(() => undefined);
    }
    if (refreshAssets || request.cache === 'reload') {
      return networkFirst(cache, request, isDocument, refreshAssets);
    }

    const cached = await matchSafely(cache, request);
    if (cached) return cached;

    const response = await fetch(request);
    if (canStore(response, isDocument)) {
      event.waitUntil(putSafely(cache, request, response.clone()));
    }
    return response;
  }

  async function replaceFromNetwork(cache, request, isDocument) {
    const response = await fetch(request);
    if (canStore(response, isDocument)) {
      await putSafely(cache, request, response.clone());
    }
    return response;
  }

  async function networkFirst(
    cache,
    request,
    isDocument,
    bypassHttpCache = false,
  ) {
    try {
      const networkRequest = bypassHttpCache
        ? new Request(request, { cache: 'reload' })
        : request;
      const response = await fetch(networkRequest);
      if (canStore(response, isDocument)) {
        await putSafely(cache, request, response.clone());
        return response;
      }
      const cached = await matchSafely(cache, request);
      return cached || response;
    } catch (error) {
      const cached = await matchSafely(cache, request);
      if (cached) return cached;
      throw error;
    }
  }

  function canStore(response, isDocument) {
    if (!(response.ok || response.type === 'opaque')) return false;
    if (isDocument && response.headers.get(FRAME_ERROR_HEADER) === '1')
      return false;
    return response.status !== 206 && response.headers.get('vary') !== '*';
  }

  function canStoreLogo(response) {
    const contentType = response.headers.get('content-type') || '';
    return (
      response.ok &&
      response.status !== 206 &&
      response.headers.get('vary') !== '*' &&
      contentType.toLowerCase().startsWith('image/')
    );
  }

  async function matchSafely(cache, request) {
    try {
      const url = new URL(request.url, self.location.origin);
      url.hash = '';
      return (
        (await cache.match(request, { ignoreVary: true })) ??
        (await cache.match(url.href, { ignoreVary: true }))
      );
    } catch {
      return undefined;
    }
  }

  async function putSafely(cache, request, response) {
    try {
      await cache.put(request, response);
    } catch {
      // Quota and unsupported-response failures must not block the live page.
    }
  }

  async function beginAssetRefresh(data) {
    const frameUrl = normalizeFrameUrl(data.frameUrl);
    if (!isFrameDocumentUrl(frameUrl)) throw new Error('Invalid frame URL');

    const requestedDuration = Number(data.durationMs);
    const durationMs = Number.isFinite(requestedDuration)
      ? Math.min(Math.max(requestedDuration, 5_000), 60_000)
      : DEFAULT_REFRESH_WINDOW_MS;
    const frameId = stableFrameId(frameUrl);
    const until = Date.now() + durationMs;

    refreshUntilByFrame.set(frameId, until);
    try {
      const controlCache = await caches.open(CONTROL_CACHE);
      await controlCache.put(
        controlRequest(frameId),
        new Response(String(until)),
      );
    } catch {
      // In-memory marker still refreshes the current load.
    }

    return { frameId, until };
  }

  async function isAssetRefreshActive(frameId) {
    const now = Date.now();
    const inMemory = refreshUntilByFrame.get(frameId) || 0;
    if (inMemory > now) return true;
    refreshUntilByFrame.delete(frameId);

    let controlCache;
    let stored;
    try {
      controlCache = await caches.open(CONTROL_CACHE);
      stored = await controlCache.match(controlRequest(frameId));
    } catch {
      return false;
    }
    const until = stored ? Number(await stored.text()) : 0;
    if (until > now) {
      refreshUntilByFrame.set(frameId, until);
      return true;
    }

    if (stored) await controlCache.delete(controlRequest(frameId));
    return false;
  }

  async function enableFrameOffline(rawFrameUrl, rawRouteUrl) {
    const frameUrl = normalizeFrameUrl(rawFrameUrl);
    if (!isFrameDocumentUrl(frameUrl)) throw new Error('Invalid frame URL');
    const frameId = stableFrameId(frameUrl);
    const routeUrl = rawRouteUrl ? normalizeFrameUrl(rawRouteUrl) : null;

    const controlCache = await caches.open(CONTROL_CACHE);
    await controlCache.put(
      offlineControlRequest(frameId),
      new Response(JSON.stringify({ frameUrl, routeUrl, savedAt: Date.now() }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    if (routeUrl) {
      await controlCache.put(
        routeControlRequest(routeUrl),
        new Response(frameId),
      );
    }
    return { frameId, routeUrl };
  }

  async function isFrameOffline(frameId) {
    try {
      const controlCache = await caches.open(CONTROL_CACHE);
      const marker = await controlCache.match(offlineControlRequest(frameId));
      return Boolean(marker);
    } catch {
      return false;
    }
  }

  async function deleteFrameCache(rawFrameUrl, rawRouteUrl) {
    const frameUrl = normalizeFrameUrl(rawFrameUrl);
    const frameId = stableFrameId(frameUrl);
    refreshUntilByFrame.delete(frameId);

    let routeUrl = rawRouteUrl ? normalizeFrameUrl(rawRouteUrl) : null;
    try {
      const controlCache = await caches.open(CONTROL_CACHE);
      if (!routeUrl) {
        const marker = await controlCache.match(offlineControlRequest(frameId));
        if (marker) {
          const parsed = await marker.json().catch(() => null);
          if (parsed && typeof parsed.routeUrl === 'string') {
            routeUrl = parsed.routeUrl;
          }
        }
      }
      await controlCache.delete(controlRequest(frameId));
      await controlCache.delete(offlineControlRequest(frameId));
      if (routeUrl) {
        await controlCache.delete(routeControlRequest(routeUrl));
      }
    } catch {
      // Stale control metadata will expire naturally.
    }

    await caches.delete(`${FRAME_CACHE_PREFIX}${frameId}`);
    if (routeUrl) {
      try {
        const shellCache = await caches.open('app-shell-v1');
        await shellCache.delete(routeUrl);
      } catch {
        // Ignore app-shell cleanup errors.
      }
    }
  }

  async function cleanOldFrameCaches() {
    const names = await caches.keys();
    await Promise.all(
      names.map((name) => {
        const isOldVersion =
          name.startsWith(FRAME_CACHE_FAMILY) &&
          !name.startsWith(FRAME_CACHE_PREFIX);
        const isOldControlCache =
          name.startsWith(CONTROL_CACHE_FAMILY) && name !== CONTROL_CACHE;
        const isOldLogoCache =
          name.startsWith(LOGO_CACHE_FAMILY) && name !== LOGO_CACHE;
        return name === LEGACY_CACHE ||
          isOldVersion ||
          isOldControlCache ||
          isOldLogoCache
          ? caches.delete(name)
          : Promise.resolve(false);
      }),
    );
  }

  function controlRequest(frameId) {
    return new Request(
      new URL(
        `/__annotation_frame_cache__/refresh/${frameId}`,
        self.location.origin,
      ),
    );
  }

  function offlineControlRequest(frameId) {
    return new Request(
      new URL(
        `/__annotation_frame_cache__/offline/${frameId}`,
        self.location.origin,
      ),
    );
  }

  function routeControlRequest(normalizedRouteUrl) {
    return new Request(
      new URL(
        `/__annotation_frame_cache__/route?url=${encodeURIComponent(normalizedRouteUrl)}`,
        self.location.origin,
      ),
    );
  }

  function normalizeFrameUrl(value) {
    const url = new URL(String(value), self.location.origin);
    url.hash = '';
    return url.href;
  }

  function isFrameDocumentUrl(value) {
    try {
      const url = new URL(value, self.location.origin);
      return (
        url.origin === self.location.origin &&
        url.pathname.startsWith(FRAME_PATH_PREFIX)
      );
    } catch {
      return false;
    }
  }

  function isWebsiteLogoUrl(value) {
    try {
      const url = new URL(value, self.location.origin);
      return (
        url.origin === self.location.origin &&
        url.pathname === LOGO_PATH &&
        url.searchParams.has('url')
      );
    } catch {
      return false;
    }
  }

  function stableFrameId(value) {
    let left = 0x811c9dc5;
    let right = 0x9e3779b9;
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      left = Math.imul(left ^ code, 0x01000193);
      right = Math.imul(right ^ code, 0x85ebca6b);
    }
    return `${(left >>> 0).toString(16).padStart(8, '0')}${(right >>> 0).toString(16).padStart(8, '0')}`;
  }

  function reply(event, payload) {
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(payload);
      return;
    }
    if (event.source && typeof event.source.postMessage === 'function') {
      event.source.postMessage(payload);
    }
  }
})();
