# System architecture and data model

The [requirements](../1-requirements/srs.md) specify an offline-first web-page library and annotation workspace backed by Cloudflare Workers, D1, and R2. The codebase is organized around **Functional Core, Imperative Shell (FCIS)** — enforced mechanically in [eslint.config.mjs](../../eslint.config.mjs) — with pure logic in `core/` and thin I/O, DOM, React, and platform adapters in `shell/`, `app/`, `components/`, `lib/sync.ts`, and `public/sw.js`.

Deep subsystem models live in [Annotation anchoring](./2-annotation-anchoring-model.md), [Frame proxy and caching](./3-frame-proxy-and-caching.md), and [Sync, auth, and recovery](./4-sync-auth-and-recovery.md).

## System topology

```mermaid
flowchart TD
    UI["Dashboard & Annotator UI<br/>app/ · components/ · shell/react/"]
    Core["Functional Core (Pure)<br/>core/domain · core/annotation · core/frame · core/auth"]
    SyncHooks["Generated v3 Sync Hooks<br/>lib/sync.ts · shell/sync/"]
    Replica["IndexedDB Replica<br/>dbName: html-annotation · scope: user:id"]
    Frame["Same-Origin Iframe<br/>shell/dom/ + highlight spans"]
    SW["Application Service Worker<br/>public/sw.js (attachSyncWorker + Workbox + Frame Cache)"]
    Cache["Cache Storage<br/>shell · static · annotation-frame-v2-*"]
    Middleware["Vinext Middleware<br/>proxy.ts · core/frame/routing.ts"]
    Routes["Frame & Asset Proxy Routes<br/>/frame/{site}/... · /proxy/{site}/..."]
    SyncAPI["POST /api/sync & Auth Routes<br/>authorize.ts · app/api/auth/*"]
    D1["Cloudflare D1 (DB)<br/>app_* · sync_* · users"]
    R2["Cloudflare R2 (WEBPAGES_BUCKET)<br/>pasted HTML fallbacks"]
    Upstream["Upstream Source Websites"]

    UI --> Core
    UI --> SyncHooks --> Replica
    UI --> Frame
    Frame --> Cache
    Frame --> Middleware --> Routes
    Routes --> Core
    Routes --> R2
    Routes --> Upstream
    Routes --> D1
    Replica <--> SW
    SW --> Cache
    SW <--> SyncAPI
    Replica <-. "in-tab Web-Lock fallback" .-> SyncAPI
    SyncAPI <--> D1
```

## Subsystem ownership

| Boundary | Layer | Responsibility | Primary entry points |
| --- | --- | --- | --- |
| Domain records, library & migration | Pure Core | Record normalizers/builders, hex/URL validation, library composition/search, atomic delete plans, v2→v3 migration planner | [core/domain/records.ts](../../core/domain/records.ts), [core/domain/library.ts](../../core/domain/library.ts), [core/domain/v2Migration.ts](../../core/domain/v2Migration.ts), [core/utils/url.ts](../../core/utils/url.ts) |
| Annotation anchoring & session state | Pure Core | `TextAnchor` matching, excerpt HTML sanitizer, title adoption, bounded retry/debounce state machine | [core/annotation/model/index.ts](../../core/annotation/model/index.ts), [core/annotation/dom/sanitizeHtml.ts](../../core/annotation/dom/sanitizeHtml.ts), [core/annotation/session/title.ts](../../core/annotation/session/title.ts), [core/annotation/sessionState.ts](../../core/annotation/sessionState.ts) |
| Frame rewriting, routing & cache keys | Pure Core | Fetched/stored HTML transforms, URL/CSS rewriting, source bases, R2 key normalization, middleware routing, frame cache key hashing, outbound URL policy | [core/frame/transformHtml.ts](../../core/frame/transformHtml.ts), [core/frame/rewriteHtml.ts](../../core/frame/rewriteHtml.ts), [core/frame/proxyCss.ts](../../core/frame/proxyCss.ts), [core/frame/routing.ts](../../core/frame/routing.ts), [core/frame/cacheKey.ts](../../core/frame/cacheKey.ts), [core/frame/outboundPolicy.ts](../../core/frame/outboundPolicy.ts) |
| Sync identity, auth & error policy | Pure Core | Cookie/stream identity parsing, fail-closed sync authorization rules, local-vs-server error classification | [core/auth/syncIdentity.ts](../../core/auth/syncIdentity.ts), [core/auth/syncServerAuth.ts](../../core/auth/syncServerAuth.ts), [core/auth/syncRecovery.ts](../../core/auth/syncRecovery.ts) |
| Browser DOM & cache adapters | Imperative Shell | `TextIndex` DOM walk, range wrapping, effect-returning `applyAnnotationHighlights()`, frame preparation, reading/dark mode, SW frame cache RPC, snapshot IDB | [shell/dom/dom.ts](../../shell/dom/dom.ts), [shell/dom/highlights.ts](../../shell/dom/highlights.ts), [shell/dom/frameRuntime.ts](../../shell/dom/frameRuntime.ts), [shell/dom/frameCacheClient.ts](../../shell/dom/frameCacheClient.ts), [shell/dom/snapshotStore.ts](../../shell/dom/snapshotStore.ts) |
| Sync, auth & React shells | Imperative Shell | Shared `sync.config.ts`, generated `lib/sync.ts`, `AuthSyncProvider`, typed writes, palette seeding, verified IndexedDB reset, annotation session hook | [sync.config.ts](../../sync.config.ts), [lib/sync.ts](../../lib/sync.ts), [shell/sync/AuthSyncProvider.tsx](../../shell/sync/AuthSyncProvider.tsx), [shell/sync/syncWrites.ts](../../shell/sync/syncWrites.ts), [shell/react/useAnnotationSession.ts](../../shell/react/useAnnotationSession.ts) |
| Cloudflare server & Worker shells | Imperative Shell | Worker entry, `D1RemoteStorage` helpers, outbound fetch & size caps, `POST /api/sync`, `authorize.ts`, `/frame` & `/proxy` routes, Workbox + `attachSyncWorker` SW | [worker/index.ts](../../worker/index.ts), [shell/server/d1.ts](../../shell/server/d1.ts), [shell/server/outboundFetch.ts](../../shell/server/outboundFetch.ts), [authorize.ts](../../authorize.ts), [public/sw.js](../../public/sw.js) |
| App shell & UI components | Imperative Shell | Layout, dashboard, annotator overlays, toolbars, resize handles, Paste HTML dialog, global sync recovery dialog | [app/layout.tsx](../../app/layout.tsx), [components/Dashboard.tsx](../../components/Dashboard.tsx), [components/Annotator.tsx](../../components/Annotator.tsx), [components/SyncRecoveryDialog.tsx](../../components/SyncRecoveryDialog.tsx) |

## Cloudflare runtime and routes

[worker/index.ts](../../worker/index.ts) stores bindings on `globalThis.__env` (read through `getEnv()` in [shell/server/env.ts](../../shell/server/env.ts)), handles `/_vinext/image` via `IMAGES`, and delegates routing to Vinext.

### Cloudflare bindings ([wrangler.jsonc](../../wrangler.jsonc))

| Binding | Type | Target / Purpose |
| --- | --- | --- |
| `DB` | D1 | Database `annotations` (`remote: true`) — auth (`users`) and v3 sync tables (`app_*`, `sync_*`, `__sync_check__`). |
| `WEBPAGES_BUCKET` | R2 | Bucket `webpages` (`remote: true`) — user-scoped pasted HTML fallback documents. |
| `ASSETS` | Static assets | Compiled client bundle in `dist/client`. |
| `IMAGES` | Cloudflare Images | Image transformation for Vinext `/_vinext/image`. |

### Page and API routes

| Route | Runtime | Source | Purpose |
| --- | --- | --- | --- |
| `/` | edge | [app/page.tsx](../../app/page.tsx) | Dashboard (auth, saved library, search, palette, notes). |
| `/{site}/{path...}` | edge | [app/\[site\]/\[\[...path\]\]/page.tsx](../../app/%5Bsite%5D/%5B%5B...path%5D%5D/page.tsx) | Resolves confirmed `Website` origin from D1 (`shell/server/d1.ts`) and mounts `SitePageClient`. |
| `/frame/{site}/{path...}` | edge | [app/frame/\[site\]/\[\[...path\]\]/route.ts](../../app/frame/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts) | Serves same-origin iframe HTML (R2 pasted HTML or fetched HTML transformed via `core/frame/transformHtml.ts`). |
| `/proxy/{site}/{path...}` | default route | [app/proxy/\[site\]/\[\[...path\]\]/route.ts](../../app/proxy/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts) | Proxies same-origin iframe assets with bounded reads and CSS dependency rewriting. |
| `POST /api/sync` | workerd | [app/api/sync/route.ts](../../app/api/sync/route.ts) | Binary sync RPC (`handleSyncRequest` + `D1RemoteStorage` + fail-closed `authorize.ts`). |
| `GET /api/auth/session`, `POST /api/auth/{login,signup,logout}` | edge | [app/api/auth/_shared.ts](../../app/api/auth/_shared.ts) | D1 `users` auth and `html_annotation_user_id` cookie (`Cache-Control: no-store`). |
| `GET /api/websites` | edge | [app/api/websites/route.ts](../../app/api/websites/route.ts) | Reads confirmed `Website` rows from D1 (`readConfirmedWebsites`). |
| `POST /api/webpages` | edge | [app/api/webpages/route.ts](../../app/api/webpages/route.ts) | Validates session and confirmed `Website`, writes pasted HTML to R2 (`no-store`). |
| `GET /api/website-metadata`, `GET /api/website-logo` | edge | [app/api/website-metadata/route.ts](../../app/api/website-metadata/route.ts), [app/api/website-logo/route.ts](../../app/api/website-logo/route.ts) | Fetches site title/logo metadata and proxies cached site logo images. |

## Logical and physical data model

The synchronized categorical schema is authored once in [sync.config.ts](../../sync.config.ts) (`@mintcd/sync-engine@3.0.0`). Every entity record has an engine-managed composite primary key `(scope, id)` and authoritative sequence `_rev`, plus total (non-null) declared arrows. `npm run sync` generates [migrations/0011_sync_v3_initial.sql](../../migrations/0011_sync_v3_initial.sql) (`app_*`, `sync_state`, `sync_auth`, `sync_log`, `sync_change`, deferred composite foreign keys, and `__sync_check__`).

```mermaid
erDiagram
    Website ||--o{ SiteCookie : "website -> Website"
    Website ||--o{ Page : "website -> Website"
    Page ||--o{ Annotation : "page -> Page"
    Page ||--o{ PageNote : "page -> Page"
```

### Synchronized entities ([sync.config.ts](../../sync.config.ts))

| Entity (`app_<Entity>`) | Record `id` convention | Arrows (all non-null) | Foreign keys (D1 deferred) |
| --- | --- | --- | --- |
| `Website` | Route-safe site slug (`siteIdForOrigin`) | `origin: String`, `title: String` (`""` when empty), `createdAt: String`, `updatedAt: String` | — |
| `Page` | UUID | `website: 'Website'`, `url: String`, `title: String`, `createdAt: String`, `updatedAt: String` | `(scope, website) → app_Website(scope, id)` |
| `Annotation` | UUID | `page: 'Page'`, `exact: String`, `prefix: String`, `suffix: String`, `html: String`, `color: String`, `comment: String`, `createdAt: String`, `updatedAt: String` | `(scope, page) → app_Page(scope, id)` |
| `PageNote` | UUID | `page: 'Page'`, `content: String`, `format: String` (`"plain_text"`), `createdAt: String`, `updatedAt: String` | `(scope, page) → app_Page(scope, id)` |
| `HighlightColor` | Normalized `#rrggbb` | `semantics: String` (seeds `#87ceeb` Reference, `#90ee90` Confirmed, `#ff6b6b` Concern, `#d3d3d3` Follow-up when empty) | — |
| `SiteCookie` | Matches `Website` slug | `website: 'Website'`, `cookie: String`, `updatedAt: String` | `(scope, website) → app_Website(scope, id)` |

### Authentication table ([migrations/0008_users.sql](../../migrations/0008_users.sql))

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key — SHA-256 hex digest of normalized username. |
| `username` | `TEXT` | Unique normalized username. |
| `password_hash` | `TEXT` | SHA-256 hex digest of trimmed password. |

### Non-sync storage spaces

| Store | Owner | Namespace / Key format | Lifecycle |
| --- | --- | --- | --- |
| Cloudflare R2 (`WEBPAGES_BUCKET`) | [core/frame/pastedHtml.ts](../../core/frame/pastedHtml.ts) | `users/{normalizedUserId}/webpages/{site}/{pagePath}/{querySegment}` (`__root__`, `query-none` or hash) | Shared across devices for the same user; independent of browser cache deletion and page-row deletion. |
| Browser IndexedDB (`annotation-snapshots`) | [shell/dom/snapshotStore.ts](../../shell/dom/snapshotStore.ts) | Store `snapshots` keyed by `id` with `by_url` index | Local browser DOM snapshot store; preserved during local sync replica reset. |
| Browser `localStorage` | [shell/sync/syncSessionCache.ts](../../shell/sync/syncSessionCache.ts) | `html-annotation:last-verified-session` | Offline recovery selector only (never a server credential); cleared on verified sign-out. |
| Browser Cache Storage | [public/sw.js](../../public/sw.js), [core/frame/cacheKey.ts](../../core/frame/cacheKey.ts) | Workbox caches (`app-shell-v1`, `static-assets-v1`, images/logos) + per-frame `annotation-frame-v2-{stableFrameId}` | Browser-local; frame bundles delete individually via `deleteFrameBundle()` and are preserved across sync replica resets. |
