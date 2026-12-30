# ADR007 - One-off cutover from v2 `se_html_annotation_*` tables to v3 `app_*`/`sync_*`

* **Status:** Accepted
* **Date:** 2026-10-18 (Updated: 2026-12-30)

## Context

[SRS SR422–SR425](../1-requirements/srs.md) govern upgrading existing Cloudflare D1 user data safely when replacing the storage layout. The v2 integration stored per-stream records in `se_html_annotation_*` tables (plus a runtime on-demand importer `syncLegacyImport.ts` for v1 canonical logs).

`@mintcd/sync-engine@3.0.0` introduces a categorical SQL projection with `app_Website`, `app_Page`, `app_Annotation`, `app_PageNote`, `app_HighlightColor`, `app_SiteCookie`, and `sync_state` / `sync_auth` / `sync_log` / `sync_change` tables, enforcing non-null columns and deferred composite foreign keys (`(scope, website)` → `app_Website(scope, id)`, `(scope, page)` → `app_Page(scope, id)`). Keeping an on-demand runtime importer inside the hot request path adds per-request D1 query overhead and 503 complexity on Free-plan Workers.

## Decisions

### Explicit SQL schema rollout (`migrations/0011_sync_v3_initial.sql`)

- Generate [migrations/0011_sync_v3_initial.sql](../../migrations/0011_sync_v3_initial.sql) from [sync.config.ts](../../sync.config.ts) via `npm run sync` (`npx sync-engine generate sql --out migrations/0011_sync_v3_initial.sql --force`).
- Operators apply `migrations/0011_sync_v3_initial.sql` (and `migrations/0008_users.sql` on fresh databases) explicitly via `wrangler d1 execute`; builds and deployments never apply SQL automatically.

### Clean one-off v2 → v3 migration script (`scripts/migrate-v2-to-v3.mjs` + pure `core/domain/v2Migration.ts`)

- Retire the runtime v1 `syncLegacyImport.ts` hot-path importer from `POST /api/sync` and server routes so production requests incur zero legacy-check D1 reads.
- Provide a pure migration planner in [core/domain/v2Migration.ts](../../core/domain/v2Migration.ts) (`planV2ToV3Migration()`) paired with an executable operator CLI script [scripts/migrate-v2-to-v3.mjs](../../scripts/migrate-v2-to-v3.mjs) that converts exported v2 `se_html_annotation_*` rows per `stream_id` (`scope`) into valid v3 records and idempotent SQL / `D1RemoteStorage` seed transactions:
  1. Normalizes nullable v2 fields (`title`, `html`, `comment`) to `""` and strips retired count columns (`number_of_scripts`, `number_of_annotations`).
  2. Resolves every `Page`'s `website` arrow by matching its URL origin to a `Website` in the same scope (synthesizing a deterministic `Website` row via `siteIdForOrigin(origin)` if missing so referential totality holds).
  3. Resolves legacy URL-keyed `annotations` and `page_notes` (where `page_id` stored a URL instead of a `pages.id`) to the matching normalized `Page` ID in that scope, and reports any orphaned rows that have no matching `Page` rather than failing silently or inserting dangling foreign keys.
  4. Emits ordered commits (or batched SQL statements) creating `Website`, `HighlightColor`, `SiteCookie`, `Page`, `Annotation`, and `PageNote` records with initial `_rev = 1` and matching `sync_state` / `sync_log` / `sync_change` entries so fresh v3 clients can pull and subscribe seamlessly.
- Require old v2 writers to stop and flush pending browser edits before cutover; v2 browser IndexedDB replicas are untouched and v3 clients populate cleanly from the migrated D1 authority on first load.

## Options Considered

* **Option 1: Explicit `0011_sync_v3_initial.sql` + pure `core/domain/v2Migration.ts` + one-off `scripts/migrate-v2-to-v3.mjs` (Chosen)**
  * *Pros:* Zero per-request runtime migration overhead in production Workers; guarantees referential totality (resolving legacy URL-keyed annotations/notes and missing websites cleanly before D1 FK enforcement); pure planning logic is thoroughly unit-tested in Node; produces valid `sync_state`/`app_*` state pullable by fresh v3 clients.
  * *Cons:* Requires an explicit operator cutover window where old writers stop before running the script; unsent v2 browser edits must sync under v2 before switching.
* **Option 2: Run an on-demand v2 → v3 importer inside every `POST /api/sync` request**
  * *Pros:* Lazy per-user migration.
  * *Cons:* Consumes scarce Cloudflare Free-plan D1 queries on every sync request, complicates error handling with 503 retries, and cannot inspect or report orphaned rows before cutover.
* **Option 3: Drop foreign keys and keep `page` / `website` as plain `Type.String`**
  * *Pros:* Avoids resolving legacy URL-keyed rows.
  * *Cons:* Forfeits D1 referential integrity and atomic `Page` + `Annotation` + `PageNote` cascade guarantees.

## Consequences

* **Positive:** Production sync endpoints have zero legacy-import D1 overhead; migrated data satisfies all v3 categorical schema invariants and deferred foreign keys; fresh v3 clients bootstrap cleanly via `snapshotPage()`.
* **Negative / Trade-offs:** Operators must stop v2 writers, flush pending v2 clients, back up D1, apply `0011_sync_v3_initial.sql`, and run `scripts/migrate-v2-to-v3.mjs` deliberately before serving v3.
* **Implementation:** [migrations/0011_sync_v3_initial.sql](../../migrations/0011_sync_v3_initial.sql), [core/domain/v2Migration.ts](../../core/domain/v2Migration.ts), and [scripts/migrate-v2-to-v3.mjs](../../scripts/migrate-v2-to-v3.mjs); verified by [tests/v2Migration.test.ts](../../tests/v2Migration.test.ts).
