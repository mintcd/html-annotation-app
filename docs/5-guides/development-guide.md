# Development guide

This guide covers local environment setup, verification commands, the FCIS boundary, and workflows for modifying annotations or synchronized schemas. Start with the [linear walkthrough](./linear-walkthrough.md) and [architecture](../2-architecture/1-system-and-data-model.md) if you are new to the codebase.

## 1. Prerequisites and local setup

- **Node.js 24** (recommended; `@mintcd/sync-engine` requires `>=22.18.0`, and Node 24 runs the TypeScript test suite directly via `node --test`)
- **npm**
- **Cloudflare account access** for the remote D1 (`annotations`) and R2 (`webpages`) bindings configured in [wrangler.jsonc](../../wrangler.jsonc)

Initialize the three Git submodules (`components/design-system`, `src/hooks`, `components/text-editor`), install dependencies, and generate the v3 sync migration and client hooks:

```sh
git submodule update --init --recursive
npm ci
npm run sync
```

> **Remote bindings warning:** Both `DB` and `WEBPAGES_BUCKET` in [wrangler.jsonc](../../wrangler.jsonc) set `"remote": true`. Running `npm run dev` talks to the configured remote Cloudflare resources rather than an isolated local database.

### Preparing a fresh D1 database

Code generation (`npm run sync`) and deployment never apply SQL automatically. Before running against a fresh D1 database, review your target (`--local` or `--remote`) and apply **both** the v3 sync schema and the separate authentication table:

```sh
npx wrangler d1 execute annotations --local --file migrations/0011_sync_v3_initial.sql
npx wrangler d1 execute annotations --local --file migrations/0008_users.sql
```

*(Upgrading an existing v2 `se_html_annotation_*` deployment? Follow the [operations guide](./operations-guide.md#upgrade-from-v2-to-v3-sync) first.)*

### Start the dev server and smoke-test

```sh
npm run dev
```

Open **`http://localhost:5001`**:

1. Create or sign into a test account.
2. Open a public HTTPS page from the dashboard.
3. Select text, create a highlight, and attach a comment (if the source blocks fetching, test **Paste HTML** from the side panel, which writes to R2).
4. Reload to verify the highlight and comment recover through `TextAnchor`.
5. Once the Service Worker controls the page and the frame has loaded, go offline in DevTools, edit an annotation or page note, and reconnect to verify pending changes flush to D1.

## 2. Commands and checks

All scripts are defined in [package.json](../../package.json):

| Command                | Underlying action                                                                         | Purpose                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `npm run dev`          | `vinext dev --port 5001 --host 0.0.0.0`                                                   | Start local development server on port `5001`.                                                           |
| `npm run sync`         | `sync-engine validate && sync-engine generate sql ... && sync-engine generate client ...` | Validate `sync.config.ts` and regenerate `migrations/0011_sync_v3_initial.sql` and `lib/sync.ts`.        |
| `npm run sync:check`   | `sync-engine validate`                                                                    | Validate schema across SQL remote, Ordered KV complete/partial, and D1 checks without writing.           |
| `npm run cf:typegen`   | `wrangler types`                                                                          | Refresh `worker-configuration.d.ts` after editing `wrangler.jsonc`.                                      |
| `npm test`             | `node --test tests/*.test.ts`                                                             | Run the automated Node, `jsdom` real-webpage, and Miniflare D1 test suite.                               |
| `npm run test:browser` | `node --test tests/browser/*.browser.test.ts`                                             | Run full-page headless Chromium reconstruction & performance tests against frozen real-webpage fixtures. |
| `npm run typecheck`    | `vinext typegen && tsc --noEmit`                                                          | Generate Vinext route types and run TypeScript checking.                                                 |
| `npm run lint`         | `vinext lint`                                                                             | Run ESLint rules (including the `annotation/fcis-pure-core` purity guard on `core/**`).                  |
| `npm run build`        | `npm run sync:check && vinext build`                                                      | Validate schema (`prebuild`) and build client + Worker output.                                           |
| `npm run start`        | `vinext start`                                                                            | Serve the built app locally.                                                                             |
| `npm run deploy`       | `npx @vinext/cloudflare deploy`                                                           | Deploy the Worker and static assets to Cloudflare.                                                       |

### Automated test suite (`tests/*.test.ts`)

| Area                                                                       | Test files                                                                                                                                                                                                             |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure domain records, search & atomic delete plans                          | `domainRecords.test.ts`                                                                                                                                                                                                |
| Anchors, real-webpage reconstruction, sanitizer & pure retry session state | `textAnchor.test.ts`, `realWebpageReconstruction.test.ts`, `browser/realWebpageReconstruction.browser.test.ts`, `sanitizeHtml.test.ts`, `annotationSessionState.test.ts`                                               |
| URL normalization, HTML/CSS transforms & routing                           | `url.test.ts`, `urlRewrite.test.ts`, `frameHtmlRewrite.test.ts`, `transformHtml.test.ts`, `frameRouting.test.ts`, `proxyCss.test.ts`, `sourceBase.test.ts`, `frameFragment.test.ts`, `externalLinkInterceptor.test.ts` |
| Outbound fetches, pasted HTML & caches                                     | `outboundRedirect.test.ts`, `pastedHtml.test.ts`, `frameCache.test.ts`                                                                                                                                                 |
| Titles & dark-mode transforms                                              | `pageTitle.test.ts`, `darkModeProxy.test.ts`                                                                                                                                                                           |
| Auth, session cache, worker, recovery, D1 50-call budget & v2→v3 migration | `syncServerAuth.test.ts`, `syncSessionCache.test.ts`, `syncWorker.test.ts`, `syncRecovery.test.ts`, `syncReplicaReset.test.ts`, `syncD1Budget.test.ts`, `v2Migration.test.ts`                                          |

## 3. Enforcing Functional Core / Runtime Boundaries

[eslint.config.mjs](../../eslint.config.mjs) enforces `annotation/fcis-pure-core` on `src/core/**/*.{ts,tsx}`:

- **Forbidden imports in `src/core/`:** `react`, `react-*`, `next`, `next/*`, `cloudflare:*`, `@/src/browser/*`, `@/src/server/*`, `@/src/sync/*`, `@/src/plugins/*`, `@/components/*`, `@/lib/sync`.
- **Forbidden globals in `src/core/`:** `window`, `document`, `navigator`, `localStorage`, `sessionStorage`, `indexedDB`, `caches`, `fetch`, `setTimeout`, `setInterval`.

Keep pure domain rules, anchor matching, HTML/CSS transforms, routing policies, and state reducers in `src/core/`; place runtime adapters in `src/browser/`, `src/server/`, and `src/sync/`, and place modular frame enhancements in `src/plugins/`.

## 4. Workflow: Changing annotations

Read [Annotation anchoring model](../2-architecture/2-annotation-anchoring-model.md) and [ADR002](../3-decisions/002-quote-based-annotation-anchors.md) before modifying anchoring or highlight behavior.

1. **Creation path ([components/SelectionToolbar.tsx](../../components/SelectionToolbar.tsx)):** Clone the non-collapsed range, build the `TextAnchor` and sanitized excerpt, and await local persistence (`createAnnotation`) **before** calling `highlightRange()`.
2. **Editing & resizing ([components/FocusedAnnotationToolbar.tsx](../../components/FocusedAnnotationToolbar.tsx), [components/AnnotationResizeHandles.tsx](../../components/AnnotationResizeHandles.tsx)):** Preserve the anchor capture → unwrap → reconstruct → sanitize excerpt → rewrap → persist → rollback sequence.
3. **Batch recovery ([shell/dom/highlight.ts](../../shell/dom/highlight.ts) & [core/annotation/sessionState.ts](../../core/annotation/sessionState.ts)):** Keep `applyAnnotationHighlights()` free of persistence I/O (returning `{ matched, failed, anchorRepairs }`) and put timing/retry state transitions in pure `sessionState.ts`.
4. **Verification:** Update `tests/textAnchor.test.ts`, `tests/realWebpageReconstruction.test.ts`, `tests/browser/realWebpageReconstruction.browser.test.ts`, `tests/sanitizeHtml.test.ts`, and `tests/annotationSessionState.test.ts`, run both `npm test` and `npm run test:browser`, and verify pointer/touch resizing, mode switches, and rollback in a browser.

## 5. Workflow: Changing synced data

Read [Sync, auth, and recovery model](../2-architecture/4-sync-auth-and-recovery.md) and [ADR005](../3-decisions/005-schema-driven-local-first-sync.md) before editing the schema.

1. Edit entities, arrows, or constraints in [sync.config.ts](../../sync.config.ts). Remember that all arrows in `@mintcd/sync-engine@3.0.0` are total (non-null) and entity references enforce D1 deferred foreign keys.
2. Run `npm run sync` to validate across SQL/IndexedDB/D1 projections and regenerate `lib/sync.ts` and `migrations/0011_sync_v3_initial.sql`. For already-deployed D1 databases, author a new explicit `ALTER TABLE` SQL migration rather than re-running initial DDL.
3. Update pure record builders/normalizers in [core/domain/records.ts](../../core/domain/records.ts) and thin write helpers in [shell/sync/syncWrites.ts](../../shell/sync/syncWrites.ts).
4. Run the full verification suite:
   ```sh
   npm run sync:check
   npm test
   npm run typecheck
   npm run lint
   npm run build
   ```

## 6. Ownership boundaries

| Files                                                                                                                                                        | Ownership                  | Rule                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ----------------------------------------------------------------------------------- |
| `lib/sync.ts`, `migrations/0011_sync_v3_initial.sql`                                                                                                         | Generated (`npm run sync`) | Regenerate from `sync.config.ts`; review SQL diffs and apply migrations explicitly. |
| `sync.config.ts`, `authorize.ts`, `app/api/sync/route.ts`, `public/sw.js`, `src/core/**`, `src/browser/**`, `src/server/**`, `src/sync/**`, `src/plugins/**` | Application-owned          | Edit directly; ESLint enforces `src/core/**` purity.                                |
| `components/design-system/`, `components/text-editor/`, `src/hooks/`                                                                                         | Git submodules             | Maintain in their upstream repositories and update submodule pointers.              |
