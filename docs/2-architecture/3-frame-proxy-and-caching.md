# Frame proxy, pasted HTML, and caching model

The [requirements](../1-requirements/srs.md) (`SR301`–`SR319`) require displaying arbitrary external web pages inside a same-origin iframe where the parent annotator can inspect `contentDocument`, inject highlights, toggle reading/dark mode, recover blocked pages via pasted HTML, and retain observed pages locally for offline reuse. Decisions are recorded in [ADR001](../3-decisions/001-same-origin-frame-proxy.md), [ADR003](../3-decisions/003-pasted-html-fallback.md), and [ADR004](../3-decisions/004-frame-cache-partitioning.md).

## End-to-end page-loading pipeline

```mermaid
flowchart TD
    Nav["Browser navigates /{site}/{path}?{query}#frag"] --> PageRoute["app/[site]/[[...path]]/page.tsx<br/>findConfirmedWebsite() via shell/server/d1.ts"]
    PageRoute --> Client["SitePageClient<br/>useLiveQuery(Page) + __annotation_cache_scope"]
    Client --> Iframe["iframe src=/frame/{site}/{path}?{query}&__annotation_cache_scope=..."]
    Iframe --> SWFrame{"SW Frame Cache<br/>annotation-frame-v2-{hash}"}
    SWFrame -- "Cache hit (normal)" --> Doc["Prepared Same-Origin Document"]
    SWFrame -- "Cache miss or Refresh" --> FrameRoute["GET /frame/{site}/{path}<br/>Strip __annotation_cache_scope"]
    FrameRoute --> R2Check{"Nonempty R2 object at<br/>users/{uid}/webpages/{site}/{path}/{q}?"}
    R2Check -- Yes --> Pasted["Pure transformStoredFrameHtml()<br/>Disable scripts / handlers / nested srcdoc"] --> Doc
    R2Check -- No --> Fetch["shell/server/outboundFetch.ts (≤ 5 MiB)<br/>validated by core/frame/outboundPolicy.ts"]
    Fetch -- Error / Blocked --> ErrDoc["HTTP 200 + X-Annotation-Frame-Error: 1<br/>+ meta[name=frame-error]"]
    Fetch -- Success --> Rewrite["Pure transformFetchedFrameHtml()<br/>Rewrite URLs & install /proxy/{site}/ base"] --> Doc
    Doc -- "Subresources" --> ProxyRoute["GET /proxy/{site}/... (≤ 10 MiB)<br/>Pure rewriteProxyCss(); pass JS verbatim"]
    Doc -- "Runtime root-relative fallback" --> MW["proxy.ts -> pure frameRequestRewrite()<br/>Same-origin Referer /frame|/proxy/{site}"] --> ProxyRoute
```

## Route resolution and cache-scope isolation (`SR301`–`SR302`)

1. `/{site}/{path...}` ([app/\[site\]/\[\[...path\]\]/page.tsx](../../app/%5Bsite%5D/%5B%5B...path%5D%5D/page.tsx)) calls `findConfirmedWebsite()` ([shell/server/d1.ts](../../shell/server/d1.ts)) via `D1RemoteStorage` to read the signed-in user's confirmed `Website` record, validating site slug, path segments, and HTTP(S) origin.
2. The route constructs the canonical source URL and a `/frame/{site}/...` URL carrying `__annotation_cache_scope` ([core/frame/cacheScope.ts](../../core/frame/cacheScope.ts)), derived purely from the normalized user ID.
3. On arrival at `/frame/{site}/...`, `stripFrameCacheScopeFromSearch()` removes `__annotation_cache_scope` before building either the upstream fetch URL or the R2 pasted-HTML key.

## Pure HTML/CSS transforms and proxy shells (`SR304`–`SR309`)

All document and URL correctness logic lives in pure `src/core/frame/` modules, leaving `/frame` and `/proxy` route handlers as thin I/O adapters and moving optional frame enhancements into `src/plugins/`:

- **Fetched HTML ([src/core/frame/transformHtml.ts](../../src/core/frame/transformHtml.ts), [src/core/frame/rewriteHtml.ts](../../src/core/frame/rewriteHtml.ts), [src/core/frame/sourceBase.ts](../../src/core/frame/sourceBase.ts), [src/core/frame/urlRewrite.ts](../../src/core/frame/urlRewrite.ts)):**
  - `transformFetchedFrameHtml()` derives the source base from the **final response URL after redirects** and any authored `<base>`, embeds `<meta name="annotation-source-base">`, installs `<base href="{appOrigin}/proxy/{site}/{path}?{query}">` for same-origin bases (keeping external bases external), rewrites root-relative/absolute/`srcset`/inline-CSS same-origin references to `/proxy/{site}/...`, resolves `<a href>` and `<form action>` to absolute source URLs (including `#fragments`), strips CSP/`X-Frame-Options` meta tags, resource hints, and `BLOCKED_SCRIPT_HOSTS`, drops `integrity` from proxied stylesheet `<link>` tags, and executes any optional `htmlTransforms` passed by callers.
- **Asset proxy ([app/proxy/\[site\]/\[\[...path\]\]/route.ts](../../app/proxy/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts) & [src/core/frame/proxyCss.ts](../../src/core/frame/proxyCss.ts)):**
  - Resolves `Website` origin via `findConfirmedWebsite()`, buffers up to `10 MiB`, rewrites same-origin CSS `url(...)` and qualified `@import` rules against the final stylesheet URL via `rewriteProxyCss()`, passes JS unchanged, and does **not** forward `SiteCookie`.
- **Middleware fallback ([proxy.ts](../../proxy.ts) & [src/core/frame/routing.ts](../../src/core/frame/routing.ts)):**
  - `frameRequestRewrite()` remaps eligible `GET`/`HEAD`/`OPTIONS` non-document subresources to `/proxy/{site}/...` only when the same-origin `Referer` starts with `/frame/{site}` or `/proxy/{site}`, and rewrites iframe navigations (`Sec-Fetch-Dest: iframe`) from `/{site}/...` or `/proxy/{site}/...` to `/frame/{site}/...` preserving trailing slashes and queries (`?frame` has no effect).
- **Outbound URL policy vs. fetch I/O ([src/core/frame/outboundPolicy.ts](../../src/core/frame/outboundPolicy.ts) & [src/server/outboundFetch.ts](../../src/server/outboundFetch.ts)):**
  - Pure `validateOutboundUrl()` rejects non-HTTP(S) schemes, credentials, and private/local/reserved literal hosts on input and final URLs.
  - `readResponseText()` / `readResponseArrayBuffer()` enforce `5 MiB` (frame HTML) and `10 MiB` (proxy asset) caps.
  - Unknown sites, non-2xx upstream responses, and fetch/read errors return HTTP `200` with `buildFrameErrorHtml()` (`meta[name="frame-error"]` + `X-Annotation-Frame-Error: 1` + `Cache-Control: no-store`).

## Frame plugins (`src/plugins/`)

Optional frame behaviors are decoupled from `src/core/frame/` and `src/browser/useAnnotationSession.ts` via [FramePluginProvider](../../src/plugins/FramePluginProvider.tsx). Each plugin in `src/plugins/` is headless and exposes a React hook consumed by UI components in `components/`:

- **Dark mode ([src/plugins/dark-mode/](../../src/plugins/dark-mode/index.ts)):** Client-side stylesheet injection and DOM class toggle (`applyFrameDarkMode`), `localStorage` preference, and `useDarkMode()`, consumed by [`<DarkModeToggle />`](../../components/DarkModeToggle.tsx).
- **Reading mode ([src/plugins/reading-mode/](../../src/plugins/reading-mode/index.ts)):** Focused content isolation (`applyReadingMode` + `findBestContentNode`), `localStorage` preference, and `useReadingMode()`, consumed by [`<ReadingModeToggle />`](../../components/ReadingModeToggle.tsx).
- **Table of contents ([src/plugins/table-of-contents/](../../src/plugins/table-of-contents/index.ts)):** Heading outline extraction, live on-screen heading-path tracking, smooth scroll navigation, `localStorage` preference, and `useTableOfContents()`, consumed by [`<TableOfContentsToggle />`](../../components/TableOfContentsToggle.tsx) and [`<TableOfContentsBar />`](../../components/TableOfContentsBar.tsx).
- **Find in page ([src/plugins/find-in-page/](../../src/plugins/find-in-page/index.ts)):** Indexed iframe text search with Match case and Unicode-aware Whole word toggles, `Ctrl/Cmd+F` / `F3` shortcuts, non-invasive CSS Custom Highlight API match/active highlighting, and `useFindInPage()`, consumed by [`<FindInPageToggle />`](../../components/FindInPageToggle.tsx) and [`<FindInPageBar />`](../../components/FindInPageBar.tsx).
- **Offline webpage availability ([src/plugins/offline-mode/](../../src/plugins/offline-mode/index.ts)):** Opt-in per-page offline bundling (annotator route HTML, `/frame/...` document, and discovered subresources) in Cache Storage + Service Worker, exposing `useOfflineMode()`, consumed by [`<OfflineModeToggle />`](../../components/OfflineModeToggle.tsx) in `AnnotatorToolbar` and offline controls in [Dashboard.tsx](../../components/Dashboard.tsx).
- **Read aloud ([src/plugins/read-aloud/](../../src/plugins/read-aloud/index.ts)):** Sentence-by-sentence document extraction, non-invasive CSS Custom Highlight API sentence highlighting, next-sentence audio prefetching, browser-local OpenAI-compatible TTS server configuration (URL, optional API key, voice, model, and speed in `localStorage`), and `useReadAloud()`, consumed by [`<ReadAloudToggle />`](../../components/ReadAloudToggle.tsx) and [`<ReadAloudBar />`](../../components/ReadAloudBar.tsx).
- **Href click ([src/plugins/href-click/](../../src/plugins/href-click/index.ts)):** Resolves unmodified primary clicks on links and image map areas against the source page, scrolls to local fragments, and exposes `useHrefClick()` for [`<HrefClickDialog />`](../../components/HrefClickDialog.tsx). The browser handles modified clicks.
- **Paste HTML recovery ([src/plugins/paste-html/](../../src/plugins/paste-html/index.ts)):** Exposes `usePasteHtml()` for [`<PasteHtmlButton />`](../../components/PasteHtmlButton.tsx), [`<PasteHtmlErrorToast />`](../../components/PasteHtmlErrorToast.tsx), and [`<PasteHtmlDialog />`](../../components/PasteHtmlDialog.tsx), backed by the server R2 frame source (`POST /api/webpages` + `src/core/frame/pastedHtml.ts`).
- **Cookie-banner cleanup ([src/plugins/cookie-cleanup/](../../src/plugins/cookie-cleanup/index.ts)):** Headless `MutationObserver` cleanup of consent overlays.

## Pasted HTML fallback (`SR311`–`SR313`)

[PasteHtmlDialog](../../components/PasteHtmlDialog.tsx) posts `{ site, path, search, html }` to `POST /api/webpages` ([app/api/webpages/route.ts](../../app/api/webpages/route.ts)), which verifies authentication and confirmed `Website` existence via `findConfirmedWebsite()`, computes the user-scoped R2 key with pure `scopedWebpageStorageKey()` ([core/frame/pastedHtml.ts](../../core/frame/pastedHtml.ts)):

```text
users/{normalizedUserId}/webpages/{site}/{pagePath}/{querySegment}
```

and stores trimmed HTML in `WEBPAGES_BUCKET`. When present on `/frame/{site}/...`, pure `transformStoredFrameHtml()` ([core/frame/transformHtml.ts](../../core/frame/transformHtml.ts)) selects the source base via `storedHtmlSourceBase()` (including canonical / Open Graph trailing-slash recovery), clears executable script bodies and `src`, strips inline `on*` handlers and refresh meta tags, sandboxes nested iframes, and strips nested `srcdoc`.

## Scoped browser frame caches and fragment navigation (`SR314`–`SR319`)

- **Pure cache keys ([core/frame/cacheKey.ts](../../core/frame/cacheKey.ts)):** `normalizeFrameUrl()` strips `#fragment` while preserving queries (including `__annotation_cache_scope`), and `frameCacheName()` hashes into `annotation-frame-v2-{stableFrameId}`.
- **Browser cache client & Service Worker ([shell/dom/frameCacheClient.ts](../../shell/dom/frameCacheClient.ts) & [public/sw.js](../../public/sw.js)):** Normal reads are cache-first (excluding `Range`, `206`, `Vary: *`, and `X-Annotation-Frame-Error: 1`). `refreshFrameBundle()` fetches with `X-Annotation-Frame-Refresh: 1` and `cache: 'reload'`, rejects bad responses before replacing the cache, opens a 60-second network-first asset refresh window, and reloads the iframe. `deleteFrameBundle()` removes only the selected frame cache and refresh marker.
- [`sameDocumentFragment()`](../../src/core/frame/fragments.ts) matches the origin, query, and path, ignoring trailing slashes. [`navigateToFrameFragment()`](../../src/browser/fragments.ts) updates the parent hash and scrolls the iframe in place.
- Some generated books served at `/book/` link to `book.html#chapter`. The [href-click handler](../../src/plugins/href-click/dom.ts) also checks for `/book/book.html` and `/book.html` (including `.htm`) on the same origin with the same query. It only updates the parent hash if it finds the target by ID or name in the current frame. Otherwise it prompts with the resolved URL.
- Before a jump, [`pushFrameFragment()`](../../src/browser/fragments.ts) saves the iframe's scroll coordinates on the current parent history entry. On Back and Forward, `startFrameHistory()` restores that entry's saved position or follows its fragment if there is no saved position. This lets readers return to the exact link they clicked, even after scrolling away from an earlier heading. The [browser test](../../tests/browser/frameHistory.browser.test.ts) covers multiple jumps and repeated links to the same heading.

## Security and isolation boundaries

- **Not an origin sandbox:** Fetched source scripts execute inside the app origin so the parent annotator can inspect `contentDocument`.
- **Selective pasted-HTML disabling:** `disableStoredHtmlExecution()` reduces active execution on stored markup but is not a full HTML sanitizer or isolated origin.
- **Best-effort offline coverage:** Frame caches retain only eligible observed requests from prior online visits.
