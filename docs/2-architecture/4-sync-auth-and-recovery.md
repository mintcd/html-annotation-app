# Synchronization, authentication, and recovery model

The [requirements](../1-requirements/srs.md) (`SR401`–`SR427`) define how edits persist durably offline in IndexedDB, synchronize with a per-user Cloudflare D1 authority, survive account transitions and offline reloads, cut over cleanly from v2 storage, and recover safely from local IndexedDB corruption. Decisions are recorded in [ADR005](../3-decisions/005-schema-driven-local-first-sync.md)–[ADR008](../3-decisions/008-local-sync-recovery-and-d1-budgets.md).

## Schema-driven generation boundary (`SR401`–`SR403`)

Annotation Studio uses `@mintcd/sync-engine@3.0.0` directly (with no separate framework wrapper package):

```mermaid
flowchart LR
    Config["sync.config.ts<br/>defineSchema + defineSyncConfig<br/>dbName: html-annotation · replica: partial"] --> CLI["npm run sync<br/>sync-engine validate & generate"]
    CLI --> SQL["migrations/0011_sync_v3_initial.sql<br/>app_* · sync_* · deferred FKs"]
    CLI --> Client["lib/sync.ts ('use client')<br/>SyncProvider · useLiveQuery · useDatabase · useSyncStatus"]
    AppAuth["authorize.ts -> core/auth/syncServerAuth.ts"] --> Endpoint["app/api/sync/route.ts<br/>handleSyncRequest + D1RemoteStorage"]
    Config --> Endpoint
    Config --> SW["public/sw.js<br/>attachSyncWorker(self, ...) + Workbox + Frame Cache"]
```

- `npm run sync:check` runs `sync-engine validate` across SQL remote, Ordered KV complete/partial, and D1 checks without writing or touching remote D1.
- `npm run sync` validates and regenerates `migrations/0011_sync_v3_initial.sql` and `lib/sync.ts`. Migrations are always applied explicitly via `wrangler d1 execute`.

## Local-first persistence, live queries, and atomic transactions (`SR404`–`SR409`, `SR418`–`SR420`)

1. **Unified typed `database.from(...)` API:** Both browser writes ([shell/sync/syncWrites.ts](../../shell/sync/syncWrites.ts) over `useDatabase()`) and Cloudflare Worker route reads ([shell/server/d1.ts](../../shell/server/d1.ts) over `D1RemoteStorage.driver(scope)`) share the exact same typed `Database` builder derived from `sync.config.ts`.
2. **Precondition-guarded optimistic writes & field commutativity:** Local mutations persist immediately in IndexedDB under Kleene $K_3$ validation. `.update(...)` defaults to `field` (`fieldEquals`) OCC guards so disjoint concurrent edits (e.g., `comment` vs. `color`) commute cleanly on rebase while same-field conflicts roll back and emit `ConflictEvent`s.
3. **Atomic multi-entity transactions:** Creating a new `Website` + `Page` or deleting a `Page` + all referencing `Annotation` and `PageNote` records ([core/domain/library.ts](../../core/domain/library.ts) `buildPageDeletePlan()` → `deletePageAtomically()`) executes inside one `database.transaction(tx => ...)`, enforced atomically in D1 by deferred composite foreign keys.
4. **Reactive `useLiveQuery` with re-render isolation:** Components subscribe directly to scoped queries (e.g., `useLiveQuery(q => q.from("Annotation").select().where("page", "=", pageId))`). Because `<SyncProvider>` keeps `status` and `conflicts` outside React Context, query and write components never re-render when sync status flickers `idle → syncing → idle`, and `replica: 'partial'` automatically subscribes covering streams on demand.
5. **Server-visibility bridge:** Before navigating to a newly created site, `ensureWebsiteAvailableForRoute()` polls `GET /api/websites` (5-second inter-attempt deadline) until the confirmed `Website` record is readable in D1.
6. **Composable Service Worker host:** [public/sw.js](../../public/sw.js) calls `attachSyncWorker(self, ...)` (`@mintcd/sync-engine/worker`), which handles only `message` (`sync-engine:sync`) and Chromium Background Sync `sync` (`sync-engine:<scope>`) events under Web Locks and `BroadcastChannel`, never touching `fetch` so Workbox and per-frame caches compose cleanly. On Safari/Firefox or before worker activation, `SyncEngine` falls back transparently to in-tab Web-Lock-serialized sync.

## Account identity, offline recovery, and fail-closed authorization (`SR410`–`SR417`, `SR421`)

### Per-user scope inside shared `dbName`

- Normalized authenticated user IDs map to `scope = "user:{normalizedUserId}"` ([core/auth/syncIdentity.ts](../../core/auth/syncIdentity.ts)); signed-out `anonymous` does not mount `<SyncProvider>`.
- [shell/sync/AuthSyncProvider.tsx](../../shell/sync/AuthSyncProvider.tsx) mounts `<SyncProvider scope={session.streamId} swUrl={false}>` (sharing `dbName: "html-annotation"` with `attachSyncWorker()` in `public/sw.js`). Every IndexedDB store key, Web Lock (`sync-engine:user:{id}`), Background Sync tag, and `BroadcastChannel` is partitioned by `scope`. Switching accounts clears `defaultBrowserEngineRegistry` cleanly while retaining local data across ordinary sign-out.

```mermaid
stateDiagram-v2
    [*] --> Checking: App mount / window online
    Checking --> OnlineVerified: 2xx /api/auth/session
    Checking --> OfflineCached: !navigator.onLine or fetch TypeError
    Checking --> SessionError: Non-2xx HTTP or parse error

    OnlineVerified --> MountSync: authenticated (update localStorage cache + mount SyncProvider)
    OnlineVerified --> SignedOut: !authenticated (clear cache + clear registry)
    OfflineCached --> MountSync: cached user exists (reopen scope offline)
    OfflineCached --> SignedOut: no cached user
    SessionError --> ErrorState: Surface sessionError (never auto-logout)
```

- `/api/auth/session` sets `Cache-Control: no-store`; `public/sw.js` bypasses caching it and deletes the retired `api-session-v1` cache on activation.
- [shell/sync/syncSessionCache.ts](../../shell/sync/syncSessionCache.ts) stores only the last verified user ID in `localStorage` (`html-annotation:last-verified-session`) as an offline selector, granting zero server access.

### Fail-closed `authorize.ts`

Every `POST /api/sync` request passes through [authorize.ts](../../authorize.ts) → pure `evaluateSyncAuthorization()` ([core/auth/syncServerAuth.ts](../../core/auth/syncServerAuth.ts)). Only an explicit `true` permits the request (returning HTTP `403` otherwise):

| Check | Behavior on failure |
| --- | --- |
| Valid authenticated `html_annotation_user_id` cookie (public identity header ignored) | Denied (`403` at `handleSyncRequest`; `401` in pure decision) |
| `Origin` exactly matches `new URL(request.url).origin` and `Sec-Fetch-Site !== "cross-site"` | Denied (`403`) |
| `operation.scope === session.streamId`, and for `push`, every `tx.meta.scope === operation.scope` | Denied (`403`) |

Authorization failures keep pending local writes durable in IndexedDB.

## Cloudflare D1 budgets and v2 → v3 cutover (`SR422`–`SR425`, `SR427`)

- **50-call Free-plan budget:** `D1RemoteStorage.commitBatch()` bundles writes, `lastSeq` CAS checks, and deferred FK checks into a single `D1Database.batch([...])`, and `sync.config.ts` sets `snapshotPageSize: 50`. [tests/syncD1Budget.test.ts](../../tests/syncD1Budget.test.ts) verifies atomic multi-entity inserts, disjoint field patches, atomic page cascade deletes, `pull`, and `snapshot` under a strict 50-call Miniflare D1 harness.
- **One-off v2 → v3 cutover:** Instead of carrying runtime legacy-import overhead on every sync request, [core/domain/v2Migration.ts](../../core/domain/v2Migration.ts) and [scripts/migrate-v2-to-v3.mjs](../../scripts/migrate-v2-to-v3.mjs) convert exported v2 `se_html_annotation_*` rows into referentially total v3 seed SQL (resolving missing `Website` rows and legacy URL-keyed annotations/notes and reporting orphans), verified against Miniflare D1 in [tests/v2Migration.test.ts](../../tests/v2Migration.test.ts).
- **Compaction:** Schedule periodic `D1RemoteStorage.compact(scope, throughSeq)` calls in production; lagging offline clients recover automatically via `resyncRequired: true` snapshot pagination.

## Explicit local recovery and conflict visibility (`SR426`)

[core/auth/syncRecovery.ts](../../core/auth/syncRecovery.ts) (`isLocalSyncStorageError`, `formatSyncError`), [shell/sync/resetSyncReplica.ts](../../shell/sync/resetSyncReplica.ts), and [components/SyncRecoveryDialog.tsx](../../components/SyncRecoveryDialog.tsx) separate local IndexedDB corruption from server errors and OCC conflicts:

- **Rebase conflicts (`useSyncEngine().conflicts`):** Shown with **Dismiss** and conflict details — never offering local deletion.
- **Server, auth, or network errors (`SyncHttpError`, `TypeError`):** Shown with **Keep working**, **Retry**, and sanitized diagnostics — never offering local deletion.
- **Local IndexedDB corruption (`VersionError`, `NotFoundError`, `InvalidStateError`, `UnknownError`, `DataError`, `ConstraintError` without HTTP status):** Adds **Reset and reload** with explicit data-loss warning and pending count. Confirming re-verifies `/api/auth/session` online, closes active registry engines, acquires Web Lock `sync-engine:${scope}`, deletes only `html-annotation` (preserving `annotation-snapshots` and Cache Storage frame bundles), and reloads confirmed state from D1.
