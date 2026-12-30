# Operations and troubleshooting guide

This guide collects operational runbooks for Cloudflare Workers development and production:

1. [Debug a page that will not load](#debug-a-page-that-will-not-load)
2. [Upgrade from v2 to v3 sync](#upgrade-from-v2-to-v3-sync)
3. [Troubleshoot sync errors after deployment](#troubleshoot-sync-errors-after-deployment)

---

## Debug a page that will not load

Use this runbook when the annotator opens but the iframe renders an error, missing styles/images, or prompts for Paste HTML. Reference contracts: [SRS SR301–SR319](../1-requirements/srs.md), [Frame proxy and caching](../2-architecture/3-frame-proxy-and-caching.md), and [ADR001](../3-decisions/001-same-origin-frame-proxy.md) / [ADR003](../3-decisions/003-pasted-html-fallback.md) / [ADR004](../3-decisions/004-frame-cache-partitioning.md).

### 1. Identify which stage failed

Inspect the browser Network panel for the first failing request across three stages:

1. **Route resolution:** `/{site}/{path}` resolves the website origin from confirmed D1 state (`app_Website`).
2. **Frame fetch:** `/frame/{site}/{path}` loads R2 pasted HTML or fetches/rewrites upstream HTML.
3. **Asset fetch:** Subresources load through `/proxy/{site}/{path}` (or middleware fallback).

### 2. Route resolution failures

Relevant files: [app/\[site\]/\[\[...path\]\]/page.tsx](../../app/%5Bsite%5D/%5B%5B...path%5D%5D/page.tsx), [shell/server/d1.ts](../../shell/server/d1.ts).

- Symptoms: *"Unknown site"*, *"The requested site is invalid"*, or *"The stored site origin is invalid"*.
- Cause: The route reads the current user's confirmed `Website` record from D1 (`app_Website`). If the site exists only in browser IndexedDB (offline or sync failed), the server cannot resolve it.

### 3. Frame fetch failures

Relevant files: [app/frame/\[site\]/\[\[...path\]\]/route.ts](../../app/frame/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts), [core/frame/transformHtml.ts](../../core/frame/transformHtml.ts), [shell/server/outboundFetch.ts](../../shell/server/outboundFetch.ts).

Handled frame failures return **HTTP 200** with `<meta name="frame-error" content="...">` and `X-Annotation-Frame-Error: 1`. `useAnnotationSession()` detects this marker and shows the Paste HTML fallback.

Likely causes:

- Upstream site blocks server-side fetches (WAF/bot challenge).
- Source requires cookies absent from `SiteCookie`.
- Source host is rejected by `validateOutboundUrl()` ([core/frame/outboundPolicy.ts](../../core/frame/outboundPolicy.ts)).
- HTML body exceeds the `5 MiB` cap.

### 4. Asset fetch and middleware fallback failures

Relevant files: [app/proxy/\[site\]/\[\[...path\]\]/route.ts](../../app/proxy/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts), [proxy.ts](../../proxy.ts), [core/frame/rewriteHtml.ts](../../core/frame/rewriteHtml.ts), [core/frame/proxyCss.ts](../../core/frame/proxyCss.ts), [core/frame/routing.ts](../../core/frame/routing.ts).

- Check the frame's `<base href>` and `meta[name="annotation-source-base"]`. Same-origin bases point to `{appOrigin}/proxy/{site}/{path}?{query}`; cross-origin bases and resources remain external.
- CSS dependencies (including qualified `@import`) rewrite against the final redirected stylesheet URL for the stored site origin only; proxied stylesheet `<link>` tags strip `integrity`. JavaScript bodies pass through unchanged.
- `/proxy` caps reads at `10 MiB` and does **not** forward `SiteCookie`.
- Runtime-generated root-relative requests rely on `proxy.ts` matching a same-origin `Referer` starting with `/frame/{site}` or `/proxy/{site}`.

### 5. Service Worker frame cache issues

Relevant files: [public/sw.js](../../public/sw.js), [core/frame/cacheKey.ts](../../core/frame/cacheKey.ts), [shell/dom/frameCacheClient.ts](../../shell/dom/frameCacheClient.ts).

- Frame bundles cache under `annotation-frame-v2-{stableFrameId}`.
- After deploying URL rewriting changes, existing cached pages retain their old HTML until the user clicks **Refresh saved page** in the annotations panel (`X-Annotation-Frame-Refresh: 1`, validating before replacing and opening a 60-second asset refresh window).

### 6. Pasted HTML fallback

Relevant files: [components/PasteHtmlDialog.tsx](../../components/PasteHtmlDialog.tsx), [app/api/webpages/route.ts](../../app/api/webpages/route.ts), [core/frame/pastedHtml.ts](../../core/frame/pastedHtml.ts), [core/frame/transformHtml.ts](../../core/frame/transformHtml.ts).

- Stored in R2 under `users/{normalizedUserId}/webpages/{site}/{pagePath}/{querySegment}`.
- Takes precedence over upstream fetches on `/frame/{site}/...`, disables executable scripts / `on*` handlers / nested `srcdoc`, and keeps a source `<base>` so assets load directly in the browser. Deleting a browser frame bundle does not delete the R2 object.

---

## Upgrade from v2 to v3 sync

This procedure migrates retained v2 `se_html_annotation_*` Cloudflare D1 tables cleanly into `@mintcd/sync-engine@3.0.0` (`app_*` + `sync_*`). Reference contracts: [SRS SR422–SR425](../1-requirements/srs.md) and [ADR007](../3-decisions/007-canonical-log-upgrade.md).

### 1. Prepare the cutover

1. **Flush pending v2 browser edits:** Have active v2 clients synchronize their pending edits before switching. The v3 client uses a fresh IndexedDB database (`html-annotation`) and populates cleanly from D1; v2 browser replicas are left untouched.
2. **Stop v2 writers:** Quiesce old Worker deployments during export, migration, and verification.
3. **Back up D1:** Take a recovery backup of database `annotations` before applying SQL.
4. **Export v2 materialized rows** from `se_html_annotation_websites`, `se_html_annotation_pages`, `se_html_annotation_annotations`, `se_html_annotation_page_notes`, `se_html_annotation_highlight_colors`, and `se_html_annotation_site_cookies` into one JSON file (`{ websites, pages, annotations, pageNotes, highlightColors, siteCookies }`).

### 2. Apply v3 schema and generate seed SQL

1. Apply the generated v3 DDL explicitly to the reviewed target:
   ```sh
   npx wrangler d1 execute annotations --remote --file migrations/0011_sync_v3_initial.sql
   ```
   *(Use `--local` for an intentional local target. On fresh databases, also apply `migrations/0008_users.sql`.)*

2. Generate deterministic seed SQL using [scripts/migrate-v2-to-v3.mjs](../../scripts/migrate-v2-to-v3.mjs) (backed by pure [core/domain/v2Migration.ts](../../core/domain/v2Migration.ts)):
   ```sh
   node scripts/migrate-v2-to-v3.mjs --input v2-export.json --out v3-seed.sql
   ```
   Review any `[warn]` lines reporting orphaned annotations/notes (whose `page_id` matched no `Page` ID or URL) or invalid hex colors before applying.

3. Apply the reviewed seed SQL:
   ```sh
   npx wrangler d1 execute annotations --remote --file v3-seed.sql
   ```

4. Deploy the v3 Worker and sign in on a fresh browser profile to confirm pages, highlights (including formerly URL-keyed rows), page notes, and highlight colors bootstrap via `snapshotPage()`.

---

## Troubleshoot sync errors after deployment

### Quick symptom lookup

| Symptom | Where to check | Cause & action |
| --- | --- | --- |
| `GET /api/sync` returns HTTP `405` | Browser address bar | Expected: `/api/sync` only accepts binary `POST` (`application/vnd.sync-engine+bin`). Inspect `POST /api/sync` in DevTools Network. |
| `POST /api/sync` returns HTTP `403` | Request cookies, `Origin`, `Sec-Fetch-Site`, `operation.scope` | `authorize.ts` is fail-closed; verify `html_annotation_user_id` cookie, exact same-origin `Origin`, and scope match. Pending local edits stay intact. |
| `POST /api/sync` returns HTTP `500` | Cloudflare Worker logs (`sync-storage-failed`) | Check whether `migrations/0011_sync_v3_initial.sql` was applied to the target D1 database. Deleting IndexedDB never creates missing D1 tables. |
| Conflict dialog appears | `SyncRecoveryDialog` details | Normal OCC conflict (e.g., two offline devices edited the same field on the same annotation); the server value won and rebase updated local state. |
| Local storage error dialog offers **Reset and reload** | IndexedDB `DOMException` (`VersionError`, `DataError`, etc.) | Genuine local IndexedDB corruption. Confirming re-verifies `/api/auth/session` online, closes active engines, deletes only `html-annotation` (preserving `annotation-snapshots` and Cache Storage frame bundles), and reloads from D1. |

### Verify remote D1 v3 tables (read-only)

```sh
npx wrangler d1 execute annotations --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'app_%' OR name LIKE 'sync_%') ORDER BY name;"
```

### Log compaction maintenance

Because `sync_change` grows with every write, schedule a periodic maintenance job calling `new D1RemoteStorage(env.DB, schema).compact(scope, throughSeq)` to prune old change payloads. Any offline device whose `confirmedSeq` falls behind `minRetainedSeq` recovers automatically via paginated snapshot fallback (`resyncRequired: true`, `snapshotPageSize: 50`) and rebases its surviving pending queue.
