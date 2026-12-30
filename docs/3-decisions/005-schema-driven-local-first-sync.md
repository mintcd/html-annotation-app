# ADR005 - Schema-driven local-first sync with `@mintcd/sync-engine` v3 and FCIS boundaries

* **Status:** Accepted
* **Date:** 2026-10-18 (Updated: 2026-12-30)

## Context

[SRS SR401–SR409, SR418–SR420](../1-requirements/srs.md) require typed local reads, durable offline writes, field-level conflict preservation, atomic multi-entity transactions (such as deleting a page along with its annotations and page notes), and confirmed server-side reads from Cloudflare D1 across the six domain entities (`Website`, `Page`, `Annotation`, `PageNote`, `HighlightColor`, `SiteCookie`).

The earlier v2 integration (`@mintcd/sync-engine@2.x` + `@mintcd/sync-engine-vinext`) required a large amount of hand-rolled browser runtime glue (`syncRuntime.tsx`, `syncClientLifecycle.ts`, `syncQueries.ts`, `syncData.ts` global singletons, and full-table re-reads on every revision) and could not enforce relational references or atomic page deletion. Upgrading to `@mintcd/sync-engine@3.0.0` provides a categorical schema model with D1 deferred foreign keys, precondition-guarded optimistic transactions with rebase, unified `database.from(...)` queries across IndexedDB and D1, reactive `useLiveQuery` with Context re-render isolation, and a composable `attachSyncWorker()` Service Worker helper.

## Decisions

### Pure shared categorical schema (`sync.config.ts`)

- Declare all six entities with total, non-null arrows and real internal entity references in [sync.config.ts](../../sync.config.ts) using `defineSchema` and `defineSyncConfig` (`framework: 'vinext'`, `binding: 'DB'`, `endpoint: '/api/sync'`, `dbName: 'html-annotation'`, `replica: 'partial'`, `snapshotPageSize: 50`):
  - `Website`: `{ origin: String, title: String, createdAt: String, updatedAt: String }` (keyed by route-safe site slug)
  - `Page`: `{ website: 'Website', url: String, title: String, createdAt: String, updatedAt: String }` (keyed by UUID)
  - `Annotation`: `{ page: 'Page', exact: String, prefix: String, suffix: String, html: String, color: String, comment: String, createdAt: String, updatedAt: String }` (keyed by UUID)
  - `PageNote`: `{ page: 'Page', content: String, format: String, createdAt: String, updatedAt: String }` (keyed by UUID)
  - `HighlightColor`: `{ semantics: String }` (keyed by normalized lowercase `#rrggbb`)
  - `SiteCookie`: `{ website: 'Website', cookie: String, updatedAt: String }` (keyed by site slug)
- Empty optional strings (`title`, `html`, `comment`) are represented as `""` rather than `null`, matching v3 total-record semantics.
- Use `replica: 'partial'` so `useLiveQuery()` automatically subscribes covering `fullEntity` / predicate streams on demand (while dashboard queries watch `Website`, `Page`, `Annotation`, `PageNote`, and `HighlightColor` so full-library search stays instant offline, and Kleene $K_3$ allows optimistic offline writes even when unsubscribed entities like `SiteCookie` are absent locally).

### Unified `database.from(...)` API, atomic transactions, and reactive hooks (`lib/sync.ts`)

- Generate [lib/sync.ts](../../lib/sync.ts) (`'use client'` exporting `{ SyncProvider, useSyncEngine, useLiveQuery, useDatabase, useSyncStatus }`), [app/api/sync/route.ts](../../app/api/sync/route.ts), and [migrations/0011_sync_v3_initial.sql](../../migrations/0011_sync_v3_initial.sql) from `sync.config.ts` via the `sync-engine` CLI (`npm run sync`). Generation never inspects remote D1 or applies SQL automatically.
- Use default `field` OCC guards on `.update(...)` so disjoint concurrent edits (e.g., comment and color) commute cleanly on rebase while same-field edits conflict explicitly and surface through `useSyncEngine().conflicts`.
- Delete a `Page` together with all referencing `Annotation` and `PageNote` records inside a single `database.transaction(tx => ...)` enforced atomically by D1 deferred foreign keys.
- Read confirmed server state in routes (`/{site}/{path}`, `/frame`, `/proxy`, `/api/websites`, `/api/webpages`) using `D1RemoteStorage` (`shell/server/d1.ts`) through the exact same `database.from(...)` query builder.

### Composable Service Worker host (`public/sw.js`)

- Compose `attachSyncWorker(self, ...)` (`@mintcd/sync-engine/worker`) directly into [public/sw.js](../../public/sw.js) alongside Workbox precaching and per-frame caches. Because `attachSyncWorker` handles only `message` and Background Sync `sync` events (never `fetch`), Workbox and frame caches remain completely untouched, and `<SyncProvider swUrl={false}>` leaves Service Worker registration under [ServiceWorkerRegister.tsx](../../components/ServiceWorkerRegister.tsx).

### Functional Core / Imperative Shell (FCIS) boundary enforced in ESLint

- Keep `core/` strictly pure (zero React, DOM, `fetch`, IndexedDB, Cache Storage, `cloudflare:workers`, clocks, or UUID generation): pure record builders, normalizers, validators, search/sort filters, delete-plan builders, and v2→v3 migration planners live in `core/domain/`.
- Place I/O adapters in `shell/dom/`, `shell/server/`, `shell/sync/`, and `shell/react/`. Enforce `core/**` purity mechanically with ESLint `no-restricted-imports` and `no-restricted-globals` in [eslint.config.mjs](../../eslint.config.mjs).

## Options Considered

* **Option 1: `@mintcd/sync-engine@3.0.0` categorical schema + `lib/sync.ts` + `D1RemoteStorage` + strict `core/` vs `shell/` FCIS (Chosen)**
  * *Pros:* Eliminates ~1,000+ lines of hand-rolled runtime/lifecycle/pagination boilerplate; enables atomic page-cascade deletes with D1 foreign keys; gives reactive entity-scoped live queries with Context re-render isolation; unifies browser and server query APIs; enforces pure core via ESLint.
  * *Cons:* Requires clean cutover from v2 `se_html_annotation_*` tables to v3 `app_*`/`sync_*` tables ([ADR007](./007-canonical-log-upgrade.md)) and representing empty optional strings as `""`.
* **Option 2: Stay on `@mintcd/sync-engine@2.x` + `@mintcd/sync-engine-vinext`**
  * *Pros:* Avoids schema cutover.
  * *Cons:* Retains hand-rolled `syncRuntime.tsx` singletons, full-table re-reads on every revision, non-atomic page deletions, and a second framework-wrapper package.
* **Option 3: Use `replica: 'complete'` with v3**
  * *Pros:* Local queries always report `complete: true`.
  * *Cons:* `useLiveQuery()` auto-subscription triggers only when `complete === false`, requiring manual stream subscription plumbing before first pull.

## Consequences

* **Positive:** Browser tabs, Service Worker, and D1 routes share one typed categorical schema and query API; page deletions are atomic; UI components avoid status-flicker re-renders; `core/` is strictly pure and testable in Node without mocks.
* **Negative / Trade-offs:** Requires running the one-off v2→v3 migration script on existing D1 databases ([ADR007](./007-canonical-log-upgrade.md)); background sync remains best effort on Safari/Firefox (falling back automatically to in-tab Web-Lock-serialized sync).
* **Implementation:** [sync.config.ts](../../sync.config.ts), [lib/sync.ts](../../lib/sync.ts), [app/api/sync/route.ts](../../app/api/sync/route.ts), [authorize.ts](../../authorize.ts), [public/sw.js](../../public/sw.js), [core/domain/records.ts](../../core/domain/records.ts), [core/domain/library.ts](../../core/domain/library.ts), [shell/server/d1.ts](../../shell/server/d1.ts), [shell/sync/AuthSyncProvider.tsx](../../shell/sync/AuthSyncProvider.tsx), and [eslint.config.mjs](../../eslint.config.mjs); verified by [tests/domainRecords.test.ts](../../tests/domainRecords.test.ts), [tests/syncServerAuth.test.ts](../../tests/syncServerAuth.test.ts), [tests/syncD1Budget.test.ts](../../tests/syncD1Budget.test.ts), and [tests/syncWorker.test.ts](../../tests/syncWorker.test.ts).
