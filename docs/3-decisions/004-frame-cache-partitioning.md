# ADR004 - Partition browser frame caches by scoped page URL

* **Status:** Accepted
* **Date:** 2026-10-18 (Updated: 2026-12-30)

## Context

[SRS SR302, SR314–SR319](../1-requirements/srs.md) require retaining observed frame documents and subresources locally for repeat viewing and offline use while keeping different users and source query variants separate, sharing one cached bundle across in-page `#fragment` links, and never overwriting a usable cached page when an explicit refresh encounters a handled frame fetch error.

Under the Functional Core / Imperative Shell boundary, deterministic frame URL normalization and cache-key hashing must live in `core/frame/`, separate from Service Worker messaging, `caches`, and `fetch` I/O in `shell/dom/`.

## Decisions

### Pure scoped, fragment-free frame cache identity (`core/frame/cacheKey.ts`)

- Append `__annotation_cache_scope` (derived from the normalized user ID via `frameCacheScopeForUserId()` in `core/frame/cacheScope.ts`) to `/frame/{site}/...` URLs; strip it on the server before upstream fetch or R2 lookup. The parameter is a cache-partitioning input, not an authorization token.
- Keep `normalizeFrameUrl()`, `stableFrameId()`, and `frameCacheName()` in pure `core/frame/cacheKey.ts` (accepting explicit `base` with no `window` dependency): strip `#fragment` while preserving all query parameters, then hash into `annotation-frame-v2-{stableFrameId}`.

### Observed-request caching, safe refresh, and 60-second asset window (`shell/dom/frameCacheClient.ts` & `public/sw.js`)

- Handle frame caches inside the application-owned Service Worker ([public/sw.js](../../public/sw.js)) using cache-first reads normally, associating eligible `GET` subresources with their requesting frame client and excluding `Range` requests, `206` partial responses, `Vary: *`, unsuccessful non-opaque responses, and `X-Annotation-Frame-Error: 1` documents.
- Keep browser Cache Storage and Service Worker RPC helpers (`ensureFrameCacheReady()`, `refreshFrameBundle()`, `deleteFrameBundle()`) in `shell/dom/frameCacheClient.ts`.
- On explicit refresh (`refreshFrameBundle()`), fetch the document with `cache: 'reload'` and `X-Annotation-Frame-Refresh: 1`. Reject non-success or error-marked responses **before** replacing the cached document or reloading the iframe. Once stored, signal the Service Worker to open a **60-second asset refresh window** (persisted in both memory and a Cache Storage control marker to survive worker restarts) during which observed assets read network-first with HTTP-cache reload and fall back to existing cached assets on failure.
- Delete an individual frame bundle and its refresh marker via `deleteFrameBundle()` (falling back to direct `caches.delete()` if no worker is ready) without affecting R2 pasted HTML or shared Workbox caches. Remove legacy frame cache versions on worker activation.

## Options Considered

* **Option 1: Pure `core/frame/cacheKey.ts` + per-scoped-URL frame caches (`annotation-frame-v2-{hash}`) + 60s refresh window in `shell/dom/` & `public/sw.js` (Chosen)**
  * *Pros:* Isolates users and query variants cleanly; reuses one bundle across fragment navigation; protects good cached pages from failed refreshes; supports targeted per-page cache deletion; keeps key-derivation pure and testable.
  * *Cons:* Captures only observed eligible requests (not an atomic full-site manifest); shared Workbox shell/static/image caches are not partitioned per user.
* **Option 2: Single shared frame cache keyed only by pathname**
  * *Pros:* Simpler lookup.
  * *Cons:* Mixes query variants and different local users into the same cached response.
* **Option 3: Separate cache per `#fragment`**
  * *Pros:* Direct URL string keying without normalization.
  * *Cons:* Duplicates the entire document and its assets whenever the user clicks a section anchor.
* **Option 4: Atomic asset-manifest snapshots**
  * *Pros:* Guarantees all-or-nothing offline bundles.
  * *Cons:* Requires full dependency discovery and transactional manifest replacement beyond observed-request caching.

## Consequences

* **Positive:** Users and query variants stay isolated in browser Cache Storage, fragment links reuse cached frames without extra downloads, failed refreshes preserve usable pages, and page deletion cleans up the corresponding frame bundle best effort.
* **Negative / Trade-offs:** Offline availability depends on prior online visits and browser storage retention; assets that fail during a 60-second refresh window retain older cached versions; media ranges, forms, and unvisited assets remain outside the cache policy.
* **Implementation:** [core/frame/cacheKey.ts](../../core/frame/cacheKey.ts), [core/frame/cacheScope.ts](../../core/frame/cacheScope.ts), [core/frame/fragments.ts](../../core/frame/fragments.ts), [shell/dom/frameCacheClient.ts](../../shell/dom/frameCacheClient.ts), [public/sw.js](../../public/sw.js), and [shell/react/useAnnotationSession.ts](../../shell/react/useAnnotationSession.ts); verified by [tests/frameCache.test.ts](../../tests/frameCache.test.ts) and [tests/frameFragment.test.ts](../../tests/frameFragment.test.ts).
