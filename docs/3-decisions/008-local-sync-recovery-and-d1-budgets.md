# ADR008 - Explicit account-scoped local recovery and D1 invocation budgets

* **Status:** Accepted
* **Date:** 2026-10-25 (Updated: 2026-12-30)

## Context

[SRS SR426–SR427](../1-requirements/srs.md) address two operational failure modes on Cloudflare Workers Free-plan deployments:

1. **D1 per-invocation query limits:** Cloudflare Workers Free plan limits each invocation to **50 D1 queries**. Both normal sync pushes/pulls and snapshot pagination must stay comfortably inside that limit, and `sync_change` log growth must be bounded via periodic compaction (`D1RemoteStorage.compact()`).
2. **Distinguishing local IndexedDB corruption from server/network/conflict errors:** When a browser IndexedDB replica fails to open or corrupts (`VersionError`, `NotFoundError`, `InvalidStateError`, `UnknownError`, `DataError`), users need an explicit, safe recovery path — without ever deleting local edits in response to server HTTP errors, missing D1 tables, auth failures, offline states, or normal OCC rebase conflicts.

## Decisions

### Bound D1 per-invocation work and verify under a 50-call Miniflare harness

- Configure `snapshotPageSize: 50` in [sync.config.ts](../../sync.config.ts) so snapshot bootstrap and compaction fallback pages stay small and predictable.
- Retiring the runtime v1 legacy importer ([ADR007](./007-canonical-log-upgrade.md)) removes per-request migration queries from `POST /api/sync`.
- Because `D1RemoteStorage.commitBatch()` executes all writes, `lastSeq` CAS checks, and constraint checks inside a single `D1Database.batch([...])` (counted efficiently alongside minimal pre-read queries), verify single-mutation pushes, atomic page-delete transactions, `pullDeltas`, and `snapshotPage` in [tests/syncD1Budget.test.ts](../../tests/syncD1Budget.test.ts) under a strict 50-call D1 budget wrapper.
- Log unexpected server-side storage failures in [app/api/sync/route.ts](../../app/api/sync/route.ts) without logging request bodies, cookies, or account identifiers.
- Schedule periodic `D1RemoteStorage.compact()` maintenance for production deployments to prune old `sync_change` rows cleanly (any lagging offline client automatically recovers via `resyncRequired: true` snapshot fallback).

### Strict local error classification, conflict visibility, and verified reset UI

- Keep pure error classification and sanitized diagnostics (`isLocalSyncStorageError()` and `formatSyncError()`) in [core/auth/syncRecovery.ts](../../core/auth/syncRecovery.ts):
  - Return `true` **only** for local IndexedDB / storage corruption errors (`VersionError`, `NotFoundError`, `InvalidStateError`, `UnknownError`, `DataError`, or local schema/upgrade mismatch errors) that carry no HTTP status (`httpStatus` / `SyncHttpError`).
  - Always return `false` for `SyncHttpError` (401/403/405/500/503), network/offline errors, and OCC rebase conflicts.
- Mount [components/SyncRecoveryDialog.tsx](../../components/SyncRecoveryDialog.tsx) globally in [app/layout.tsx](../../app/layout.tsx):
  - Surface sync errors (`status.state === 'error'`) and rebase conflicts (`useSyncEngine().conflicts`) with **Keep working**, **Retry** (or **Dismiss** for conflicts), and sanitized diagnostic details.
  - Offer **Reset and reload** **only** when `isLocalSyncStorageError()` is true, with an explicit warning that unsynced local edits will be lost (and pending count when readable).
- Execute reset safely via `resetLocalSyncStorage()` (`shell/sync/resetSyncReplica.ts`):
  1. Re-verify `GET /api/auth/session` online and confirm the authenticated user matches the active session.
  2. Close active engines in `defaultBrowserEngineRegistry` (`clear()`).
  3. Acquire Web Lock `sync-engine:${scope}` and delete the IndexedDB sync database (`syncConfig.dbName`), preserving `annotation-snapshots` and Cache Storage frame bundles.
  4. Reload the window so the fresh v3 replica bootstraps confirmed state from D1.

## Options Considered

* **Option 1: 50-call D1 budget tests + strict local-vs-server error classification + verified reset dialog + conflict surfacing (Chosen)**
  * *Pros:* Guarantees v3 D1 operations fit Free-plan limits; prevents destructive IndexedDB wipes on server/auth/network/conflict errors; surfaces OCC rebase conflicts transparently instead of silently dropping feedback; preserves snapshot and frame caches during reset.
  * *Cons:* Because browser tabs and the Service Worker share `dbName: "html-annotation"` ([ADR006](./006-verified-account-offline-recovery.md)), deleting the database on severe IndexedDB corruption requires closing other open tabs first (`onblocked` warning) and affects cached local sync state for all scopes stored in that browser profile.
* **Option 2: Automatically delete and recreate IndexedDB on any sync error**
  * *Pros:* Zero user prompts.
  * *Cons:* Destroys unsynced offline edits whenever a server outage, auth expiry, or missing D1 migration returns an error over HTTP.
* **Option 3: Swallow rebase conflicts silently**
  * *Pros:* Fewer UI notifications.
  * *Cons:* Leaves users unaware when an offline edit was rolled back due to a concurrent same-field conflict.

## Consequences

* **Positive:** Cloudflare Free-plan D1 limits are verified continuously in automated tests; users get clear diagnostics for server/auth/conflict failures and an explicit, verified recovery path for real IndexedDB corruption.
* **Negative / Trade-offs:** Production deployments should wire a periodic Cron Trigger for `D1RemoteStorage.compact()` once `sync_change` grows; multi-tab reset still requires browser verification for `onblocked` handling.
* **Implementation:** [sync.config.ts](../../sync.config.ts), [core/auth/syncRecovery.ts](../../core/auth/syncRecovery.ts), [shell/sync/resetSyncReplica.ts](../../shell/sync/resetSyncReplica.ts), [components/SyncRecoveryDialog.tsx](../../components/SyncRecoveryDialog.tsx), [app/api/sync/route.ts](../../app/api/sync/route.ts), and [app/layout.tsx](../../app/layout.tsx); verified by [tests/syncRecovery.test.ts](../../tests/syncRecovery.test.ts) and [tests/syncD1Budget.test.ts](../../tests/syncD1Budget.test.ts).
