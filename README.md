# HTML Annotation App

Offline-first web-page library and annotation Progressive Web Application ("Annotation Studio") built with React, Vinext, Cloudflare Workers, Cloudflare D1, Cloudflare R2, and `@mintcd/sync-engine@3.0.0`. Save web pages, highlight passages with durable quote/context anchors, keep notes while offline, and synchronize edits per account to Cloudflare D1.

## Highlights

- **Functional Core, Imperative Shell (FCIS):** Pure domain logic, anchoring, HTML/CSS rewriting, routing, auth evaluation, and session state machines live in `core/` (mechanically enforced in ESLint), separate from thin I/O and React adapters in `shell/`, `app/`, and `components/`.
- **Categorical local-first sync (`@mintcd/sync-engine@3.0.0`):** Shared [sync.config.ts](./sync.config.ts) generates Cloudflare D1 DDL with deferred foreign keys (enabling atomic `Page` + `Annotation` + `PageNote` deletion) and SSR-safe reactive hooks (`lib/sync.ts`), composed with `attachSyncWorker()` inside [public/sw.js](./public/sw.js).
- **Same-origin frame & asset proxy:** Renders external web pages on the app origin (`/frame/{site}/...`, `/proxy/{site}/...`, plus narrow middleware fallback) so the annotator can inspect `contentDocument`, toggle reading/dark mode, and intercept source links and fragments.
- **Resilient quote/context text anchoring:** Builds one NFC-normalized `TextIndex` (deduplicating visual/assistive MathJax and KaTeX text), recovers highlights deterministically across reloads without fragile DOM paths, wraps batches in reverse document order, and sanitizes display excerpts.
- **Blocked-site Paste HTML fallback & scoped offline caches:** Stores user-supplied HTML in Cloudflare R2 scoped per user, site, path, and query (disabling executable markup), and caches observed frame bundles locally in `annotation-frame-v2-*` caches.

## Prerequisites & quick start

Requires **Node.js 24** (`>=22.18.0` for `sync-engine` CLI) and Cloudflare binding access for the remote D1 (`annotations`) and R2 (`webpages`) resources configured in [wrangler.jsonc](./wrangler.jsonc).

### 1. Clone submodules, install, and generate sync artifacts

```sh
git submodule update --init --recursive
npm ci
npm run sync
```

### 2. Apply D1 migrations explicitly

Code generation (`npm run sync`) and deployment never apply SQL. For a **fresh** D1 database, review your target (`--local` or `--remote`) and apply both the v3 sync schema and the `users` table:

```sh
npx wrangler d1 execute annotations --local --file migrations/0011_sync_v3_initial.sql
npx wrangler d1 execute annotations --local --file migrations/0008_users.sql
```

*(Upgrading an existing v2 `se_html_annotation_*` deployment? Follow the [v2 → v3 cutover procedure](./docs/4-guides/operations-guide.md#upgrade-from-v2-to-v3-sync) first.)*

### 3. Run the development server

```sh
npm run dev
```

Open **`http://localhost:5001`**.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vinext dev server on `http://localhost:5001` |
| `npm run sync` | Validate `sync.config.ts` and regenerate `migrations/0011_sync_v3_initial.sql` & `lib/sync.ts` |
| `npm run sync:check` | Validate `sync.config.ts` across SQL/IndexedDB/D1 without writing |
| `npm run cf:typegen` | Refresh `worker-configuration.d.ts` from `wrangler.jsonc` |
| `npm test` | Run automated Node + Miniflare D1 test suite (`tests/*.test.ts`) |
| `npm run typecheck` | Run Vinext route typegen and `tsc --noEmit` |
| `npm run lint` | Run ESLint checks including `core/**` FCIS purity enforcement |
| `npm run build` | Validate schema (`prebuild`) and build client + Worker |
| `npm run deploy` | Deploy to Cloudflare Workers (`npx @vinext/cloudflare deploy`) |

## Project shape & Cloudflare bindings

| Path | Responsibility |
| --- | --- |
| `sync.config.ts`, `authorize.ts`, `lib/sync.ts` | Shared categorical sync schema, fail-closed `AuthorizeFn`, and generated React/Vinext sync hooks |
| `core/` | Pure Functional Core: domain records/library/migration (`core/domain/`), anchoring & retry state (`core/annotation/`), HTML/CSS/routing/cache-key policies (`core/frame/`), auth & error classification (`core/auth/`), URL utilities (`core/utils/`) |
| `shell/` | Imperative Shell adapters: browser DOM/highlights/frame cache (`shell/dom/`), Cloudflare D1/env/auth/outbound fetch (`shell/server/`), auth/sync provider & write helpers (`shell/sync/`), annotation session hook (`shell/react/`) |
| `app/` | Vinext App Router pages, auth/webpages/websites/logo APIs, `/frame` & `/proxy` shells, and `POST /api/sync` |
| `components/` | Dashboard, annotator overlays/toolbars, `SyncRecoveryDialog`, and submodules (`design-system`, `text-editor`) |
| `public/sw.js` | Application-owned Service Worker composing `attachSyncWorker()`, Workbox caches, and per-frame caches |
| `worker/index.ts` | Cloudflare Worker entry point exposing bindings (`DB`, `WEBPAGES_BUCKET`, `ASSETS`, `IMAGES`) and Vinext image optimization |
| `migrations/` & `scripts/` | Explicit D1 migrations (`0011_sync_v3_initial.sql`, `0008_users.sql`) and one-off `scripts/migrate-v2-to-v3.mjs` cutover CLI |
| `tests/` | Automated Node & Miniflare D1 tests covering pure core modules, D1 50-call budgets, v2→v3 migration, auth, and worker sync |

## Documentation

- [Documentation index](./docs/README.md)
- [Linear code walkthrough](./docs/4-guides/linear-walkthrough.md)
- [Development guide](./docs/4-guides/development-guide.md) & [Operations and troubleshooting guide](./docs/4-guides/operations-guide.md)
- [Architecture models](./docs/2-architecture/1-system-and-data-model.md) ([anchoring](./docs/2-architecture/2-annotation-anchoring-model.md), [frame proxy & caching](./docs/2-architecture/3-frame-proxy-and-caching.md), [sync, auth & recovery](./docs/2-architecture/4-sync-auth-and-recovery.md))
- [Software Requirements Specification](./docs/1-requirements/srs.md) & [Use Cases](./docs/1-requirements/use-cases.md)
- [Architecture Decision Records (`ADR001`–`ADR008`)](./docs/README.md#start-here)
