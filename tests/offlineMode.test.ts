import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  annotatorRouteUrlForPage,
  scopedFrameUrlForPage,
} from "../src/core/frame/cacheScope.ts";
import {
  extractCssAssetUrls,
  filterCacheableAssetUrls,
  parseSrcsetUrls,
} from "../src/core/frame/offlineAssets.ts";
import {
  frameCacheName,
  isFrameOffline,
  listOfflineFrameIds,
  removeFrameOffline,
  saveFrameOffline,
  stableFrameId,
  subscribeOfflineStatus,
} from "../src/browser/frameCacheClient.ts";

class MemoryCache {
  private readonly store = new Map<string, Response>();

  private keyFor(request: RequestInfo | URL): string {
    if (typeof request === "string") return request;
    if (request instanceof URL) return request.href;
    return request.url;
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    this.store.set(this.keyFor(request), response.clone());
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const hit = this.store.get(this.keyFor(request));
    return hit ? hit.clone() : undefined;
  }

  async delete(request: RequestInfo | URL): Promise<boolean> {
    return this.store.delete(this.keyFor(request));
  }

  async keys(): Promise<readonly Request[]> {
    return Array.from(this.store.keys()).map((url) => new Request(url));
  }
}

class MemoryCacheStorage {
  private readonly caches = new Map<string, MemoryCache>();

  async open(name: string): Promise<MemoryCache> {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new MemoryCache();
      this.caches.set(name, cache);
    }
    return cache;
  }

  async delete(name: string): Promise<boolean> {
    return this.caches.delete(name);
  }

  async keys(): Promise<string[]> {
    return Array.from(this.caches.keys());
  }
}

test("derives matching scoped frame URLs and annotator route URLs for a page", () => {
  const frameUrl = scopedFrameUrlForPage(
    "example-com",
    "https://example.com/docs/guide/?utm_source=feed&page=2#intro",
    "alice",
    "https://app.example",
  );
  const routeUrl = annotatorRouteUrlForPage(
    "example-com",
    "https://example.com/docs/guide/?utm_source=feed&page=2#intro",
    "https://app.example",
  );

  assert.match(
    frameUrl,
    /^https:\/\/app\.example\/frame\/example-com\/docs\/guide\?page=2&__annotation_cache_scope=u-[0-9a-f]{16}$/,
  );
  assert.equal(routeUrl, "https://app.example/example-com/docs/guide?page=2");
});

test("parses srcset, CSS url/@import dependencies, and filters cacheable asset URLs", () => {
  assert.deepEqual(
    parseSrcsetUrls("/img/a.png 1x, /img/b.png 2x, https://cdn.example/c.webp 800w"),
    ["/img/a.png", "/img/b.png", "https://cdn.example/c.webp"],
  );

  assert.deepEqual(
    extractCssAssetUrls(
      `
        @import "./fonts.css";
        body { background: url("../bg.png"); }
        .icon { mask: url('data:image/svg+xml,<svg/>'); }
        @font-face { src: url(/fonts/inter.woff2#v1); }
      `,
      "https://app.example/proxy/example-com/styles/main.css",
    ),
    [
      "https://app.example/proxy/example-com/bg.png",
      "https://app.example/fonts/inter.woff2",
      "https://app.example/proxy/example-com/styles/fonts.css",
    ],
  );

  assert.deepEqual(
    filterCacheableAssetUrls(
      ["data:text/plain,hi", "blob:123", "#anchor", "/a.js", "/a.js#dup", "/b.js"],
      "https://app.example/frame/site/page",
      { maxCount: 1 },
    ),
    ["https://app.example/a.js"],
  );
});

test("saves, tracks, and removes opt-in offline webpage bundles including route and CSS assets", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://app.example/",
  });
  const memoryCaches = new MemoryCacheStorage();
  const originalWindow = globalThis.window;
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  const originalDOMParser = globalThis.DOMParser;

  const frameUrl = scopedFrameUrlForPage(
    "example-com",
    "https://example.com/article",
    "alice",
    "https://app.example",
  );
  const routeUrl = annotatorRouteUrlForPage(
    "example-com",
    "https://example.com/article",
    "https://app.example",
  );
  const frameId = stableFrameId(frameUrl);

  const responses = new Map<string, () => Response>([
    [
      frameUrl,
      () =>
        new Response(
          `<!doctype html><html><head>
            <base href="https://app.example/proxy/example-com/">
            <link rel="stylesheet" href="/proxy/example-com/styles/site.css">
          </head><body>
            <img src="images/hero.png" srcset="images/hero-2x.png 2x">
          </body></html>`,
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
        ),
    ],
    [
      routeUrl,
      () =>
        new Response("<!doctype html><html><body>Annotator Shell</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
    ],
    [
      "https://app.example/proxy/example-com/styles/site.css",
      () =>
        new Response(
          `@font-face { src: url("../fonts/serif.woff2"); }`,
          { status: 200, headers: { "Content-Type": "text/css" } },
        ),
    ],
    [
      "https://app.example/proxy/example-com/images/hero.png",
      () => new Response("png", { status: 200, headers: { "Content-Type": "image/png" } }),
    ],
    [
      "https://app.example/proxy/example-com/images/hero-2x.png",
      () => new Response("png2", { status: 200, headers: { "Content-Type": "image/png" } }),
    ],
    [
      "https://app.example/proxy/example-com/fonts/serif.woff2",
      () => new Response("font", { status: 200, headers: { "Content-Type": "font/woff2" } }),
    ],
  ]);

  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, "caches", { value: memoryCaches, configurable: true });
  Object.defineProperty(globalThis, "DOMParser", { value: dom.window.DOMParser, configurable: true });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const factory = responses.get(url);
    return factory ? factory() : new Response("Not found", { status: 404 });
  }) as typeof fetch;

  let notifications = 0;
  const unsubscribe = subscribeOfflineStatus(() => {
    notifications += 1;
  });

  try {
    assert.equal(await isFrameOffline(frameUrl), false);
    assert.equal((await listOfflineFrameIds()).size, 0);

    await saveFrameOffline({ frameUrl, routeUrl });

    assert.equal(await isFrameOffline(frameUrl), true);
    assert.equal((await listOfflineFrameIds()).has(frameId), true);
    assert.equal(notifications, 1);

    const bundle = await memoryCaches.open(frameCacheName(frameUrl, "https://app.example"));
    assert.ok(await bundle.match(frameUrl));
    assert.ok(await bundle.match(routeUrl));
    assert.ok(await bundle.match("https://app.example/proxy/example-com/styles/site.css"));
    assert.ok(await bundle.match("https://app.example/proxy/example-com/images/hero.png"));
    assert.ok(await bundle.match("https://app.example/proxy/example-com/images/hero-2x.png"));
    assert.ok(await bundle.match("https://app.example/proxy/example-com/fonts/serif.woff2"));

    // Rejects error-marked frame documents without marking offline.
    const badFrameUrl = scopedFrameUrlForPage(
      "blocked-com",
      "https://blocked.com/page",
      "alice",
      "https://app.example",
    );
    responses.set(
      badFrameUrl,
      () =>
        new Response("<!doctype html><meta name='frame-error' content='Blocked'>", {
          status: 200,
          headers: { "X-Annotation-Frame-Error": "1" },
        }),
    );
    await assert.rejects(() => saveFrameOffline({ frameUrl: badFrameUrl }));
    assert.equal(await isFrameOffline(badFrameUrl), false);

    // Removing deletes bundle, markers, and updates listeners.
    await removeFrameOffline({ frameUrl, routeUrl });
    assert.equal(await isFrameOffline(frameUrl), false);
    assert.equal((await listOfflineFrameIds()).has(frameId), false);
    assert.equal(notifications, 2);
  } finally {
    unsubscribe();
    Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
    Object.defineProperty(globalThis, "caches", { value: originalCaches, configurable: true });
    Object.defineProperty(globalThis, "DOMParser", { value: originalDOMParser, configurable: true });
    globalThis.fetch = originalFetch;
  }
});
