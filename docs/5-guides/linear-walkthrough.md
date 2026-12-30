# A linear walkthrough of HTML Annotation App

How does a URL entered on the dashboard turn into a same-origin annotatable iframe with durable quote-based highlights, offline editing in IndexedDB, background Service Worker synchronization, and Cloudflare D1 / R2 persistence?

The codebase follows **Functional Core + Runtime Adapters + Frame Plugins** — enforced mechanically in [eslint.config.mjs](../../eslint.config.mjs):

- **`src/core/` (Functional Core):** 100% pure, deterministic functions operating on plain values (zero React, DOM globals, `fetch`, IndexedDB, Cache Storage, `cloudflare:workers`, timers, clocks, or UUIDs).
- **`src/browser/`, `src/server/`, `src/sync/`, `src/hooks/` (Runtime Adapters):** thin environment-specific adapters executing DOM mutations, Cloudflare D1/R2 queries, sync writes, and React hooks over `src/core/`.
- **`src/plugins/` (Frame Plugins):** self-contained, headless frame feature plugins (`dark-mode`, `reading-mode`, `href-click`, `paste-html`, `cookie-cleanup`) registered via `FramePluginProvider` and exposing hooks consumed by UI components in `components/`.
- **`app/`, `components/`, `lib/sync.ts`, `public/sw.js`:** routes, UI overlays, generated sync hooks, and Service Worker.

This guide traces one concrete user journey linearly through the implemented pipeline:

```mermaid
flowchart LR
    CFG["sync.config.ts<br/>Categorical schema & CLI gen"]
    AUTH["Auth & Sync Shell<br/>AuthSyncProvider.tsx · lib/sync.ts"]
    DASH["Dashboard & Pure Domain<br/>Dashboard.tsx · core/domain/"]
    ROUTE["Route & Proxy Shell<br/>app/[site]/ · /frame/ · /proxy/ · core/frame/"]
    CACHE["SW & Frame Cache<br/>public/sw.js · core/frame/cacheKey.ts"]
    ANCHOR["Pure Anchor & Session Core<br/>core/annotation/ · shell/dom/"]
    UI["Annotator & Overlays<br/>Annotator.tsx · useAnnotationSession.ts"]
    SYNC["POST /api/sync & D1<br/>authorize.ts · D1RemoteStorage"]
    REC["Recovery UI<br/>SyncRecoveryDialog.tsx · core/auth/syncRecovery.ts"]

    CFG --> AUTH --> DASH --> ROUTE --> CACHE --> ANCHOR --> UI
    DASH --> SYNC
    UI --> CACHE
    UI --> SYNC
    AUTH --> REC
    SYNC --> REC
```

For behavioral requirements, see the [SRS](../1-requirements/srs.md) and [Use cases](../1-requirements/use-cases.md). For deeper models and trade-offs, see `docs/2-architecture/` and [ADR001](../3-decisions/001-same-origin-frame-proxy.md)–[ADR008](../3-decisions/008-local-sync-recovery-and-d1-budgets.md).

## 1. The running example

Suppose user `alice` opens Annotation Studio and enters:

```text
https://example.com/articles/demo?utm_source=feed&page=2#intro
```

1. `normalizeUrl()` strips `utm_source` and `#intro`, producing `https://example.com/articles/demo?page=2`, linked to `Website` slug `example-com` (`origin: "https://example.com"`).
2. `alice` opens the page, highlights `"local-first synchronization"` in `#90ee90` (`Confirmed`), adds the comment `"Key design constraint"`, and later resizes the highlight while offline.
3. On reload, the page loads from its scoped browser frame cache, restores the highlight via `TextAnchor`, and syncs pending precondition-guarded field patches to Cloudflare D1 when connectivity returns.
4. When `alice` deletes the page, `Page` plus all referencing `Annotation` and `PageNote` records delete together inside **one atomic `database.transaction(...)`** enforced by D1 deferred foreign keys.

## 2. Stage 1 — Categorical schema and CLI generation

Open [sync.config.ts](../../sync.config.ts). It declares six entities with total non-null arrows and real internal entity references using `defineSchema` and `defineSyncConfig` from `@mintcd/sync-engine` (`^3.0.0`):

- `Website`: `{ origin, title, createdAt, updatedAt }`
- `Page`: `{ website: 'Website', url, title, createdAt, updatedAt }`
- `Annotation`: `{ page: 'Page', exact, prefix, suffix, html, color, comment, createdAt, updatedAt }`
- `PageNote`: `{ page: 'Page', content, format, createdAt, updatedAt }`
- `HighlightColor`: `{ hex_code, semantics }` (keyed by UUID)
- `SiteCookie`: `{ website: 'Website', cookie, updatedAt }`

Configuration sets `framework: 'vinext'`, `binding: 'DB'`, `endpoint: '/api/sync'`, `dbName: 'html-annotation'`, `replica: 'partial'`, and `snapshotPageSize: 50`.

Running `npm run sync` validates the schema across SQL remote, Ordered KV complete/partial, and D1 checks, and generates:

- [migrations/0011_sync_v3_initial.sql](../../migrations/0011_sync_v3_initial.sql) (`app_*`, `sync_state`, `sync_auth`, `sync_log`, `sync_change`, deferred composite foreign keys, and `__sync_check__`)
- [lib/sync.ts](../../lib/sync.ts) (`'use client'` module exporting schema-bound `{ SyncProvider, useSyncEngine, useLiveQuery, useDatabase, useSyncStatus }`)

Application-owned server and worker wrappers stay thin:

- [authorize.ts](../../authorize.ts) exports fail-closed `authorize: AuthorizeFn`, delegating to pure `evaluateSyncAuthorization()` in [core/auth/syncServerAuth.ts](../../core/auth/syncServerAuth.ts).
- [app/api/sync/route.ts](../../app/api/sync/route.ts) wires `D1RemoteStorage` + `handleSyncRequest()` + `authorize`.
- [shell/server/d1.ts](../../shell/server/d1.ts) exposes the exact same `database.from(...)` query API (`readConfirmedWebsites`, `findConfirmedWebsite`, `findConfirmedSiteCookie`) to server routes.

**Checkpoints:** `npm run sync:check`, [tests/syncServerAuth.test.ts](../../tests/syncServerAuth.test.ts), and [tests/syncD1Budget.test.ts](../../tests/syncD1Budget.test.ts).

## 3. Stage 2 — Worker entry, authentication, and `AuthSyncProvider`

Every Cloudflare Worker request enters [worker/index.ts](../../worker/index.ts), which exposes bindings through `getEnv()` ([shell/server/env.ts](../../shell/server/env.ts)), serves `/_vinext/image` via `IMAGES`, and delegates routing to Vinext.

On app mount, [app/layout.tsx](../../app/layout.tsx) wraps the app in [shell/sync/AuthSyncProvider.tsx](../../shell/sync/AuthSyncProvider.tsx) alongside `SyncRecoveryDialog`, `ServiceWorkerRegister`, and `OfflineBanner`:

1. `AuthSyncProvider` checks `navigator.onLine` and fetches `GET /api/auth/session` (`cache: "no-store"`, `credentials: "same-origin"`).
2. [app/api/auth/_shared.ts](../../app/api/auth/_shared.ts) and pure [core/auth/syncIdentity.ts](../../core/auth/syncIdentity.ts) map `alice`'s cookie `html_annotation_user_id` to `{ userId, streamId: "user:<normalizedUserId>", authenticated: true }`.
3. A verified 2xx response caches the user ID in `localStorage` via [shell/sync/syncSessionCache.ts](../../shell/sync/syncSessionCache.ts). Offline reloads or fetch `TypeError`s reopen the cached identity without signing out; non-2xx responses surface `sessionError`.
4. When authenticated, `AuthSyncProvider` mounts generated `<SyncProvider scope={session.streamId} swUrl={false}>` — sharing `dbName: "html-annotation"` with `public/sw.js` while isolating all data, pending queues, Web Locks, and BroadcastChannels by `scope = "user:<userId>"`. Switching accounts clears `defaultBrowserEngineRegistry` cleanly.

**Checkpoints:** [tests/syncSessionCache.test.ts](../../tests/syncSessionCache.test.ts).

## 4. Stage 3 — Pure domain core, dashboard live queries, and atomic writes

Inside [components/Dashboard.tsx](../../components/Dashboard.tsx):

1. Reactive queries (`useLiveQuery(q => q.from('Page').select(), { syncOnMount: true })`, plus `Annotation`, `PageNote`, `Website`, and `HighlightColor` via [shell/sync/useHighlightColors.ts](../../shell/sync/useHighlightColors.ts)) read IndexedDB immediately, auto-subscribe their covering `fullEntity` streams from D1, and avoid re-rendering on sync-status transitions thanks to `<SyncProvider>` Context isolation.
2. Pure functions in [core/domain/records.ts](../../core/domain/records.ts) and [core/domain/library.ts](../../core/domain/library.ts) hydrate UI types (`pageFromRow`, `annotationFromRow`, `selectLatestPageNote`), compose & sort the library (`composeLibraryPages`), filter search queries (`filterLibraryPages`), and compute atomic delete plans (`buildPageDeletePlan`).
3. When `alice` submits `https://example.com/articles/demo?utm_source=feed&page=2#intro`, thin write helpers in [shell/sync/syncWrites.ts](../../shell/sync/syncWrites.ts) (`ensurePage`, `getOrCreateWebsite`, `ensureWebsiteAvailableForRoute`) insert missing `Website` + `Page` records in one transaction, wait for `GET /api/websites` to confirm the `Website` row in D1 (5-second inter-attempt deadline), and navigate to `/example-com/articles/demo?page=2#intro`.
4. Deleting a page computes `buildPageDeletePlan()` and calls `deletePageAtomically(db, plan)` — deleting all `Annotation`s, `PageNote`s, and the `Page` in one atomic `database.transaction(...)`.

**Checkpoints:** [tests/domainRecords.test.ts](../../tests/domainRecords.test.ts) and [tests/url.test.ts](../../tests/url.test.ts).

## 5. Stage 4 — Page route, pure HTML/CSS transforms, and proxy shells

Navigating to `/example-com/articles/demo?page=2#intro`:

1. **[app/\[site\]/\[\[...path\]\]/page.tsx](../../app/%5Bsite%5D/%5B%5B...path%5D%5D/page.tsx)** calls `findConfirmedWebsite(session, siteId)` ([shell/server/d1.ts](../../shell/server/d1.ts)), validates site/path/origin, appends `__annotation_cache_scope` via pure [core/frame/cacheScope.ts](../../core/frame/cacheScope.ts), and renders [components/SitePageClient.tsx](../../components/SitePageClient.tsx).
2. **`SitePageClient`** watches `Page` via `useLiveQuery(q => q.from('Page').select().where('url', '=', pageUrl).limit(1))`, ensures the row exists, and mounts [components/Annotator.tsx](../../components/Annotator.tsx).
3. **[app/frame/\[site\]/\[\[...path\]\]/route.ts](../../app/frame/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts)** is a thin shell: it reads confirmed `Website` and `SiteCookie` via `shell/server/d1.ts`, checks R2 (`WEBPAGES_BUCKET`) at `scopedWebpageStorageKey()` ([core/frame/pastedHtml.ts](../../core/frame/pastedHtml.ts)), fetches upstream via [shell/server/outboundFetch.ts](../../shell/server/outboundFetch.ts) (`≤ 5 MiB`, validated by pure [core/frame/outboundPolicy.ts](../../core/frame/outboundPolicy.ts)), and delegates HTML transformation to pure [core/frame/transformHtml.ts](../../core/frame/transformHtml.ts) (`transformStoredFrameHtml` or `transformFetchedFrameHtml`, calling [core/frame/sourceBase.ts](../../core/frame/sourceBase.ts), [core/frame/rewriteHtml.ts](../../core/frame/rewriteHtml.ts), and [core/frame/darkModeProxy.ts](../../core/frame/darkModeProxy.ts)).
4. **[app/proxy/\[site\]/\[\[...path\]\]/route.ts](../../app/proxy/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts)** buffers upstream assets (`≤ 10 MiB`), rewrites same-origin CSS via pure [core/frame/proxyCss.ts](../../core/frame/proxyCss.ts), and passes JS unchanged. Runtime root-relative subresources with a qualifying same-origin `Referer` are rewritten by [proxy.ts](../../proxy.ts) using pure [core/frame/routing.ts](../../core/frame/routing.ts).
5. Blocked sites return HTTP `200` with `buildFrameErrorHtml()` (`meta[name="frame-error"]` + `X-Annotation-Frame-Error: 1`), prompting [components/PasteHtmlDialog.tsx](../../components/PasteHtmlDialog.tsx) → `POST /api/webpages` ([app/api/webpages/route.ts](../../app/api/webpages/route.ts)) → R2.

**Checkpoints:** [tests/transformHtml.test.ts](../../tests/transformHtml.test.ts), [tests/frameHtmlRewrite.test.ts](../../tests/frameHtmlRewrite.test.ts), [tests/urlRewrite.test.ts](../../tests/urlRewrite.test.ts), [tests/proxyCss.test.ts](../../tests/proxyCss.test.ts), [tests/frameRouting.test.ts](../../tests/frameRouting.test.ts), [tests/sourceBase.test.ts](../../tests/sourceBase.test.ts), [tests/outboundRedirect.test.ts](../../tests/outboundRedirect.test.ts), and [tests/pastedHtml.test.ts](../../tests/pastedHtml.test.ts).

## 6. Stage 5 — Service Worker caching, sync host, and fragment navigation

[public/sw.js](../../public/sw.js) composes three responsibilities in one VitePWA-bundled worker:

1. **Sync host:** `attachSyncWorker(self, { schema, dbName, endpoint, replica, snapshotPageSize, credentials: 'same-origin' })` from `@mintcd/sync-engine/worker` handles `message` (`sync-engine:sync`) and Background Sync `sync` (`sync-engine:<scope>`) events against the shared IndexedDB database — never touching `fetch`.
2. **Workbox shell & static caches:** precaches built assets and caches shell/static/image/logo routes while bypassing `/api/auth/session`.
3. **Scoped per-frame caches:** keys each frame bundle by pure `frameCacheName()` ([core/frame/cacheKey.ts](../../core/frame/cacheKey.ts) → `annotation-frame-v2-{stableFrameId}`), driven from the tab via [shell/dom/frameCacheClient.ts](../../shell/dom/frameCacheClient.ts) (`refreshFrameBundle` with `X-Annotation-Frame-Refresh: 1` + 60-second asset window, and `deleteFrameBundle`).

Follow a link click from the [href-click handler](../../src/plugins/href-click/dom.ts) through [URL resolution](../../src/plugins/href-click/resolve.ts) and the [same-document check](../../src/core/frame/fragments.ts). The handler uses [browser/fragments.ts](../../src/browser/fragments.ts) to scroll the iframe and update the parent hash. For a link like `book.html#summary` on `/book/`, it checks for the target in the frame before deciding whether to show the open-link dialog.

**Checkpoints:** [tests/syncWorker.test.ts](../../tests/syncWorker.test.ts), [tests/frameCache.test.ts](../../tests/frameCache.test.ts), [tests/frameFragment.test.ts](../../tests/frameFragment.test.ts), and [tests/hrefClick.test.ts](../../tests/hrefClick.test.ts).

## 7. Stage 6 — Pure anchor/session core, DOM highlights, and frame plugins

Once the iframe loads, [src/browser/useAnnotationSession.ts](../../src/browser/useAnnotationSession.ts) prepares the document via [src/browser/frameRuntime.ts](../../src/browser/frameRuntime.ts) (highlight styles, frame-error check, anchoring against the stable `doc.body` root) and adopts the frame title using pure [src/core/annotation/session/title.ts](../../src/core/annotation/session/title.ts). Optional frame behaviors (dark mode, reading mode, link click handling, Paste HTML recovery state, and cookie-banner cleanup) mount independently through [FramePluginProvider](../../src/plugins/FramePluginProvider.tsx) in [components/Annotator.tsx](../../components/Annotator.tsx), exposing hooks (`useDarkMode()`, `useReadingMode()`, `useHrefClick()`, `usePasteHtml()`) consumed by UI components in `components/` (`<DarkModeToggle />`, `<ReadingModeToggle />`, `<PasteHtmlButton />`, `<PasteHtmlErrorToast />`, `<HrefClickDialog />`, `<PasteHtmlDialog />`).

When `alice` creates a highlight in [components/SelectionToolbar.tsx](../../components/SelectionToolbar.tsx):

1. `createTextIndex()` (top-down pruned traversal with synthetic block-boundary spaces, MathJax/KaTeX deduplication, vinculum filtering, and a cached singleton `Intl.Segmenter` + ASCII fast path) and $O(\log N)$ binary-search `createTextAnchor()` ([src/browser/dom.ts](../../src/browser/dom.ts), delegating normalization/matching to pure [src/core/annotation/model/index.ts](../../src/core/annotation/model/index.ts)) capture the trimmed `TextAnchor` (`exact`, up to 48-char `prefix`/`suffix`) and sanitized display excerpt via pure [src/core/annotation/dom/sanitizeHtml.ts](../../src/core/annotation/dom/sanitizeHtml.ts) **before** mutating the DOM.
2. [components/providers/AnnotationDataProvider.tsx](../../components/providers/AnnotationDataProvider.tsx) awaits `createAnnotation(db, ...)` (persisting optimistically in IndexedDB and triggering auto-sync), then `highlightRange()` wraps only leaf `Text` nodes and atomic math containers in `<span class="highlighted-text" data-highlight-id="...">`.

On reload:

- `annotationFromRow()` hydrates saved annotations with `start: 0`, `end: exact.length`, and `transientOffsets: true` so reloaded offsets never trigger false offset-0 matches or break tie rejection.
- `applyAnnotationHighlights()` ([src/browser/highlight.ts](../../src/browser/highlight.ts)) builds one fresh `TextIndex`, resolves every annotation via four-tier `findTextAnchorRange()` (context-verified runtime fast path → unique exact quote → boundary-aligned approximate context scoring requiring $\ge \min(8, |\mathrm{prefix}| + |\mathrm{suffix}|)$ with strict tie rejection → bounded high-similarity fuzzy fallback for $\ge 24$-char quotes with minor edits), pre-splits affected leaf `Text` nodes once across all combined batch boundaries via `highlightRangesBatch()` (preventing overlapping live-range corruption, table/script wrapping, and last-child truncation), and **returns `{ matched, failed, anchorRepairs }`** as plain data — emitting repairs only when durable `(exact, prefix, suffix)` changed on an exact match.
- `useAnnotationSession` explicitly persists `anchorRepairs` via `updateAnnotation(db, ...)` (preserving `updatedAt`) and drives the `MutationObserver` retry window (`150 ms` debounce, `1.5 s` idle, `10 s` hard cap; observing `class`, `style`, `hidden`, `aria-hidden`, `data-mathml`, and `open`) through the pure state machine in [src/core/annotation/sessionState.ts](../../src/core/annotation/sessionState.ts).
- Resizing in [components/AnnotationResizeHandles.tsx](../../components/AnnotationResizeHandles.tsx) uses the same anchor capture, unwrap, reconstruction, excerpt sanitization, rewrap, and rollback path.

**Checkpoints:** [tests/textAnchor.test.ts](../../tests/textAnchor.test.ts), [tests/realWebpageReconstruction.test.ts](../../tests/realWebpageReconstruction.test.ts), [tests/browser/realWebpageReconstruction.browser.test.ts](../../tests/browser/realWebpageReconstruction.browser.test.ts), [tests/sanitizeHtml.test.ts](../../tests/sanitizeHtml.test.ts), [tests/annotationSessionState.test.ts](../../tests/annotationSessionState.test.ts), [tests/pageTitle.test.ts](../../tests/pageTitle.test.ts), and [tests/darkModeProxy.test.ts](../../tests/darkModeProxy.test.ts).

## 8. Stage 7 — Offline field patches, D1 commit, recovery, and v2→v3 cutover

While offline, editing a comment emits a `field`-guarded `.update({ comment, updatedAt })` patch; concurrent edits to `color` on another device commute cleanly on `D1RemoteStorage` rebase, while competing same-field edits roll back cleanly and surface in `useSyncEngine().conflicts`.

If an error or conflict occurs, [components/SyncRecoveryDialog.tsx](../../components/SyncRecoveryDialog.tsx) evaluates pure [core/auth/syncRecovery.ts](../../core/auth/syncRecovery.ts) (`isLocalSyncStorageError`, `formatSyncError`):

- Server, auth, network, and rebase-conflict issues show **Keep working** / **Retry** / **Dismiss** — never deleting local data.
- Identified IndexedDB corruption additionally offers **Reset and reload**, which re-verifies `/api/auth/session` online and calls `resetLocalSyncStorage()` ([shell/sync/resetSyncReplica.ts](../../shell/sync/resetSyncReplica.ts)) under the per-scope Web Lock, deleting only `html-annotation` while preserving `annotation-snapshots` and Cache Storage frame bundles.

For existing v2 Cloudflare D1 deployments (`se_html_annotation_*`), pure [core/domain/v2Migration.ts](../../core/domain/v2Migration.ts) and [scripts/migrate-v2-to-v3.mjs](../../scripts/migrate-v2-to-v3.mjs) produce deterministic seed SQL resolving legacy URL-keyed annotations/notes and missing `Website` rows before cutover.

**Checkpoints:** [tests/syncRecovery.test.ts](../../tests/syncRecovery.test.ts), [tests/syncReplicaReset.test.ts](../../tests/syncReplicaReset.test.ts), [tests/v2Migration.test.ts](../../tests/v2Migration.test.ts), and [tests/syncD1Budget.test.ts](../../tests/syncD1Budget.test.ts).

## Find the right place for a change

| If you want to change…                                                                 | Start here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synchronized categorical schema, D1 DDL, or client hooks                               | [sync.config.ts](../../sync.config.ts), [migrations/0011_sync_v3_initial.sql](../../migrations/0011_sync_v3_initial.sql), and [lib/sync.ts](../../lib/sync.ts)                                                                                                                                                                                                                                                                                                                                                                                     |
| Pure domain record builders, validation, library search, or delete plans               | [core/domain/records.ts](../../core/domain/records.ts) and [core/domain/library.ts](../../core/domain/library.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| v2 → v3 D1 cutover migration planner or CLI                                            | [core/domain/v2Migration.ts](../../core/domain/v2Migration.ts) and [scripts/migrate-v2-to-v3.mjs](../../scripts/migrate-v2-to-v3.mjs)                                                                                                                                                                                                                                                                                                                                                                                                              |
| Browser write helpers or default palette seeding                                       | [shell/sync/syncWrites.ts](../../shell/sync/syncWrites.ts) and [shell/sync/useHighlightColors.ts](../../shell/sync/useHighlightColors.ts)                                                                                                                                                                                                                                                                                                                                                                                                          |
| Session verification, offline cache selector, or `<SyncProvider>` wiring               | [core/auth/syncIdentity.ts](../../core/auth/syncIdentity.ts), [shell/sync/syncSessionCache.ts](../../shell/sync/syncSessionCache.ts), [shell/sync/AuthSyncProvider.tsx](../../shell/sync/AuthSyncProvider.tsx)                                                                                                                                                                                                                                                                                                                                     |
| Sync endpoint authorization or Cloudflare D1 server reads                              | [core/auth/syncServerAuth.ts](../../core/auth/syncServerAuth.ts), [authorize.ts](../../authorize.ts), [app/api/sync/route.ts](../../app/api/sync/route.ts), [shell/server/d1.ts](../../shell/server/d1.ts)                                                                                                                                                                                                                                                                                                                                         |
| Local sync corruption classification or recovery dialog                                | [core/auth/syncRecovery.ts](../../core/auth/syncRecovery.ts), [shell/sync/resetSyncReplica.ts](../../shell/sync/resetSyncReplica.ts), [components/SyncRecoveryDialog.tsx](../../components/SyncRecoveryDialog.tsx)                                                                                                                                                                                                                                                                                                                                 |
| Pure text anchor matching, sanitizer, title rules, or retry state machine              | [core/annotation/model/index.ts](../../core/annotation/model/index.ts), [core/annotation/dom/sanitizeHtml.ts](../../core/annotation/dom/sanitizeHtml.ts), [core/annotation/session/title.ts](../../core/annotation/session/title.ts), [core/annotation/sessionState.ts](../../core/annotation/sessionState.ts)                                                                                                                                                                                                                                     |
| DOM text indexing, highlight wrapping, batch apply, or session hook                    | [shell/dom/dom.ts](../../shell/dom/dom.ts), [shell/dom/highlight.ts](../../shell/dom/highlight.ts), [shell/dom/highlight.ts](../../shell/dom/highlight.ts), [shell/react/useAnnotationSession.ts](../../shell/react/useAnnotationSession.ts)                                                                                                                                                                                                                                                                                                       |
| Annotator UI, providers, overlays, toolbars, resize handles, or side panel             | [components/SitePageClient.tsx](../../components/SitePageClient.tsx), [components/Annotator.tsx](../../components/Annotator.tsx), [components/providers/AnnotationDataProvider.tsx](../../components/providers/AnnotationDataProvider.tsx), [components/providers/FrameSessionProvider.tsx](../../components/providers/FrameSessionProvider.tsx), [components/providers/HighlightColorProvider.tsx](../../components/providers/HighlightColorProvider.tsx), [components/overlay/AnnotatorOverlayProvider.tsx](../../components/overlay/AnnotatorOverlayProvider.tsx), [components/SelectionToolbar.tsx](../../components/SelectionToolbar.tsx), [components/FocusedAnnotationToolbar.tsx](../../components/FocusedAnnotationToolbar.tsx), [components/AnnotationResizeHandles.tsx](../../components/AnnotationResizeHandles.tsx), [components/AnnotationsPanel.tsx](../../components/AnnotationsPanel.tsx) |
| Dashboard library, search, or page notes                                               | [components/Dashboard.tsx](../../components/Dashboard.tsx), [components/dashboard/PageLibrary.tsx](../../components/dashboard/PageLibrary.tsx), [components/dashboard/PageDetail.tsx](../../components/dashboard/PageDetail.tsx), [components/PageNoteEditor.tsx](../../components/PageNoteEditor.tsx)                                                                                                                                                                                                                                             |
| Pure HTML/CSS/URL/routing/outbound policies                                            | [core/frame/transformHtml.ts](../../core/frame/transformHtml.ts), [core/frame/rewriteHtml.ts](../../core/frame/rewriteHtml.ts), [core/frame/proxyCss.ts](../../core/frame/proxyCss.ts), [core/frame/urlRewrite.ts](../../core/frame/urlRewrite.ts), [core/frame/sourceBase.ts](../../core/frame/sourceBase.ts), [core/frame/routing.ts](../../core/frame/routing.ts), [core/frame/outboundPolicy.ts](../../core/frame/outboundPolicy.ts)                                                                                                           |
| Frame/asset proxy routes, outbound fetch I/O, or middleware                            | [app/frame/\[site\]/\[\[...path\]\]/route.ts](../../app/frame/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts), [app/proxy/\[site\]/\[\[...path\]\]/route.ts](../../app/proxy/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts), [shell/server/outboundFetch.ts](../../shell/server/outboundFetch.ts), [proxy.ts](../../proxy.ts)                                                                                                                                                                                                                                   |
| Pasted HTML R2 fallback                                                                | [core/frame/pastedHtml.ts](../../core/frame/pastedHtml.ts), [components/PasteHtmlDialog.tsx](../../components/PasteHtmlDialog.tsx), [app/api/webpages/route.ts](../../app/api/webpages/route.ts)                                                                                                                                                                                                                                                                                                                                                   |
| Service Worker caching, frame bundles, or fragment navigation | [public/sw.js](../../public/sw.js), [src/core/frame/cacheKey.ts](../../src/core/frame/cacheKey.ts), [src/core/frame/cacheScope.ts](../../src/core/frame/cacheScope.ts), [src/core/frame/fragments.ts](../../src/core/frame/fragments.ts), [src/browser/frameCacheClient.ts](../../src/browser/frameCacheClient.ts), [src/browser/fragments.ts](../../src/browser/fragments.ts), [src/plugins/href-click/dom.ts](../../src/plugins/href-click/dom.ts) |
| Frame plugins (dark mode, reading mode, link clicks, Paste HTML state, cookie cleanup) | [src/plugins/FramePluginProvider.tsx](../../src/plugins/FramePluginProvider.tsx), [src/plugins/dark-mode/index.ts](../../src/plugins/dark-mode/index.ts), [src/plugins/reading-mode/index.ts](../../src/plugins/reading-mode/index.ts), [src/plugins/href-click/index.ts](../../src/plugins/href-click/index.ts), [src/plugins/paste-html/index.ts](../../src/plugins/paste-html/index.ts), [src/plugins/cookie-cleanup/index.ts](../../src/plugins/cookie-cleanup/index.ts) |
| Auth routes and cookie handling                                                        | [app/api/auth/_shared.ts](../../app/api/auth/_shared.ts), [shell/server/auth.ts](../../shell/server/auth.ts), [migrations/0008_users.sql](../../migrations/0008_users.sql)                                                                                                                                                                                                                                                                                                                                                                         |
| Worker entry, Cloudflare bindings, ESLint FCIS rules, or Vite build                    | [worker/index.ts](../../worker/index.ts), [shell/server/env.ts](../../shell/server/env.ts), [wrangler.jsonc](../../wrangler.jsonc), [eslint.config.mjs](../../eslint.config.mjs), [vite.config.ts](../../vite.config.ts)                                                                                                                                                                                                                                                                                                                           |
| Component submodules                                                                   | [components/design-system/README.md](../../components/design-system/README.md), [components/text-editor/README.md](../../components/text-editor/README.md)                                                                                                                                                                                                                                                                                                                                                                                         |
