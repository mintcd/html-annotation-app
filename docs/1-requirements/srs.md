# Software Requirements Specification

Status: Current implementation baseline (`@mintcd/sync-engine@3.0.0` + FCIS architecture). Reviewed: 2026-12-30.

HTML Annotation App ("Annotation Studio" in the UI) is an offline-first web-page library and annotation Progressive Web Application (PWA). This specification defines the observable user and system requirements, verification evidence, and explicit baseline limits.

Related documentation:

- [Use cases](./use-cases.md)
- Architecture: [System & data model](../2-architecture/1-system-and-data-model.md), [Annotation anchoring](../2-architecture/2-annotation-anchoring-model.md), [Frame proxy & caching](../2-architecture/3-frame-proxy-and-caching.md), and [Sync, auth & recovery](../2-architecture/4-sync-auth-and-recovery.md)
- Architecture Decision Records: [ADR001](../3-decisions/001-same-origin-frame-proxy.md)–[ADR008](../3-decisions/008-local-sync-recovery-and-d1-budgets.md)

## User Requirements

**UR001.** The user can create an account, sign in, sign out, and continue working offline on an already initialized device.

**UR002.** The user can save a web page by URL, organize saved pages in a searchable library, customize titles, and maintain page-level notes and a highlight color legend.

**UR003.** The user can open a saved page in an annotation workspace with reading-mode and dark-mode presentation controls, and recover blocked sites by pasting page source HTML.

**UR004.** The user can select text in a rendered page to create highlights, edit highlight comments and colors, resize highlight boundaries, delete highlights, and see highlights restored across reloads.

**UR005.** Edits persist locally without waiting for network connectivity and synchronize automatically to the user's remote Cloudflare D1 authority when online.

**UR006.** The user can inspect sync progress, rebase conflicts, and pending counts, refresh or remove cached offline frame bundles, and explicitly recover from local IndexedDB corruption without losing data silently.

## System Requirements

### 1. Saved-page library and workspace (`SR101`–`SR112`)

| ID | Requirement | Observable acceptance criterion |
| --- | --- | --- |
| SR101 | Expose account and replica readiness. | The dashboard displays session opening, signed-out login/signup, or the signed-in library according to resolved session state; live query errors surface visibly rather than appearing as an empty library. |
| SR102 | Reuse canonical page identity. | Opening a URL normalizes it, strips configured tracking parameters, and reuses an existing `Page` record when found. `Website` lookup uses the source origin; the stored website slug selects the route. |
| SR103 | Wait for server-visible route metadata. | Before dashboard navigation, `Website` is found or created locally (triggering sync). `GET /api/websites` is polled for matching ID and origin under a 5-second inter-attempt deadline; failure reports that the site was saved locally but is unavailable to the server yet. |
| SR104 | Present the retained page library. | Each saved page displays its title/URL, website metadata, annotation count, highlights, and selected page note, sorted by descending `updatedAt`. |
| SR105 | Search across saved work. | Case-insensitive search matches page title, website title, URL, highlighted text, annotation comment, or selected page-note content; clearing the query restores the library. |
| SR106 | Preserve user page titles. | Users can save a trimmed page title. Frame title discovery fills an empty title or accepts an identical title, and never overwrites a different nonempty saved title. |
| SR107 | Edit comments and page notes. | A highlight comment can be updated or cleared (`""` in storage). Saving a nonempty page note updates the selected note or creates one; saving whitespace-only content deletes the selected note. When multiple notes exist, the most recent `updatedAt` selects the displayed note. |
| SR108 | Manage highlight meanings. | An empty confirmed palette seeds four defaults (`#87ceeb` Reference, `#90ee90` Confirmed, `#ff6b6b` Concern, `#d3d3d3` Follow-up) in one transaction. Users can save valid 3- or 6-digit hex colors (normalized to lowercase `#rrggbb`) and nonempty trimmed meanings; dashboard deletion refuses to remove the final palette entry. |
| SR109 | Confirm destructive library actions and delete pages atomically. | Page deletion and individual highlight deletion require confirmation before mutating. Page deletion deletes all referencing `Annotation`s, `PageNote`s, and the `Page` in one atomic `database.transaction(...)` (enforced by D1 deferred foreign keys), then attempts to remove the scoped frame bundle. |
| SR110 | Decouple cache cleanup from data deletion. | Failure to remove a frame bundle after page deletion is logged without reporting the persisted deletion as failed. |
| SR111 | Surface operation failures. | Invalid URLs, failed saves, failed deletes, and failed route preparation display visible feedback. A page-row read/creation failure in `SitePageClient` displays an opening error instead of an empty workspace. |
| SR112 | Provide an in-page annotation workspace. | A resolved saved page mounts the same-origin iframe with selection/focused-highlight overlays, a notes/highlights panel, loading/fallback feedback, and frame reading-mode / dark-mode transforms. |

### 2. Annotations and text anchoring (`SR201`–`SR213`)

| ID | Requirement | Observable acceptance criterion |
| --- | --- | --- |
| SR201 | Capture annotations before mutating the DOM. | A non-collapsed selection inside the session root produces a `TextAnchor` and sanitized excerpt before wrapping. Annotation text equals `exact`; a failed local create leaves the DOM unwrapped. |
| SR202 | Persist quote and context independently of DOM nodes. | Synchronized `Annotation` rows store trimmed `exact`, `prefix`, and `suffix` (up to 48 UTF-16 code units per side on creation). Loading reconstructs a version-1 `TextAnchor` with transient runtime offsets (`start: 0`, `end: exact.length`, `transientOffsets: true`) so hydrated offsets never act as trusted position hints. |
| SR203 | Use one normalized, block-separated text index for creation and recovery. | `createTextIndex()` anchors against the stable `doc.body` root, prunes non-content and hidden subtrees top-down, inserts synthetic spaces at block boundaries and `<br>`, applies NFC normalization (preserving ZWJ `\u200d`), strips invisible characters (`\u00ad`, `\u200b`, `\u200c`, `\u2060`, `\ufeff`), collapses whitespace, and captures trimmed anchors via $O(\log N)$ binary search. |
| SR204 | Count supported rendered math once and wrap math atomically. | Visual MathJax/KaTeX text remains indexable despite renderer `aria-hidden` attributes; MathJax previews, assistive MathML, KaTeX MathML duplicates, math source scripts, and MathJax v2 `.msqrt` decorative vinculum minus strokes are excluded. Highlight wrapping treats rendered math containers atomically instead of splitting internal layout nodes or wrapping `<script>` siblings. |
| SR205 | Recover unchanged, unique, and lightly edited quotes safely. | A context-verified runtime fast path resolves unchanged positions; otherwise a unique exact occurrence resolves. When zero exact matches exist for a long quote ($\ge 24$ chars), a bounded high-similarity fuzzy tier ($\ge 88\%$ similarity, $\le \min(32, \max(2, \lfloor 0.12 |q| \rfloor))$ edits, context-gated) recovers minor inline edits without overwriting saved `exact`. Empty, short-mismatched, or unrelated quotes fail cleanly. |
| SR206 | Disambiguate repeated quotes with resilient context scoring and strict tie rejection. | Multiple exact occurrences rank by boundary-aligned approximate prefix/suffix context score (`+1` match, `-1` mismatch/gap), requiring non-empty context and at least $\min(8, |\mathrm{prefix}| + |\mathrm{suffix}|)$ score. Distance to `anchor.start` breaks ties only when reliable runtime offsets exist; reloaded context ties remain unresolved. |
| SR207 | Resolve and pre-split a saved batch cleanly without hidden persistence I/O. | `applyAnnotationHighlights()` shares one fresh `TextIndex`, resolves all ranges before mutating the DOM, pre-splits affected leaf `Text` nodes across all combined cut points (`highlightRangesBatch()`), wraps leaf text and atomic math containers without invalid table/script markup or live-range overlap corruption, and returns `{ matched, failed, anchorRepairs }`. |
| SR208 | Repair changed durable quote context in the background. | `getRange()` emits `resolvedPosition` only for exact matches whose durable `(exact, prefix, suffix)` changed (`!durableTextAnchorsEqual()`), avoiding clean-reload churn. The session shell persists returned `anchorRepairs` via `updateAnnotation()` while preserving `updatedAt`; repair errors log without undoing visible highlights. |
| SR209 | Bound dynamic-page recovery via a pure state machine. | `core/annotation/sessionState.ts` drives retry debounce (`150 ms`), idle finalization (`1.5 s`), hard cap (`10 s`), and generation fencing. `useAnnotationSession` observes `class`, `style`, `hidden`, `aria-hidden`, `data-mathml`, and `open` mutations, ignores annotator-owned markup, and cancels observers/timers on navigation or disposal. |
| SR210 | Validate resized annotations through the anchor model. | Resizing (desktop custom handles or coarse-pointer native selection) captures a non-collapsed candidate anchor, removes old wrappers, reconstructs the new range, saves the sanitized excerpt and quote/context, and rewraps, attempting visual rollback on failure. |
| SR211 | Store excerpts as sanitized display HTML. | `cleanHtml()` unwraps annotation spans while keeping text and runs pure `sanitizeAnnotationHtml()`, retaining allowed formatting elements and validated HTTP(S)/fragment links while stripping dangerous content, media, and ordinary attributes. Saved excerpts never locate ranges. |
| SR212 | Associate highlight wrappers with annotation identity. | Highlight spans carry `highlighted-text`, `data-highlight-id`, background color, and `--highlight-color`. Removal unwraps contents and normalizes parent nodes without deleting source text. |
| SR213 | Support comment, color, and deletion edits. | Comment edits persist trimmed or empty text (`""`); color edits update matching spans immediately and queue a field patch; deletion unwraps spans and deletes the local row. Failures update save status. |

### 3. Page loading, pasted HTML, and offline frame caching (`SR301`–`SR319`)

| ID | Requirement | Observable acceptance criterion |
| --- | --- | --- |
| SR301 | Resolve annotator routes from confirmed server website state. | `/{site}/{path}` reads the current session's `Website` record from D1 (`findConfirmedWebsite`), validates site slug, path segments, and HTTP(S) origin, and displays an error for unknown or invalid sites. |
| SR302 | Separate source page identity from browser cache scope. | The route appends `__annotation_cache_scope` to `/frame/{site}/...`; the frame handler strips it before constructing the upstream URL or R2 pasted-HTML key. |
| SR303 | Prefer saved pasted HTML over upstream fetches. | A nonempty R2 object at the current user/site/path/query key renders directly via `transformStoredFrameHtml()` without fetching upstream. |
| SR304 | Serve fetched HTML on the app origin for DOM access. | `/frame/{site}/...` returns rewritten HTML from the app origin with `X-Frame-Options: SAMEORIGIN` and `Cache-Control: no-store`; parent code accesses `iframe.contentDocument`. |
| SR305 | Preserve source URL resolution while proxying same-origin resources. | `transformFetchedFrameHtml()` installs `/proxy/{site}/{path}?{query}` as `<base>` for same-origin bases, rewrites escaping/root-relative/absolute same-origin references, leaves other origins external, and resolves `<a href>` and `<form action>` to absolute source URLs (including fragments). |
| SR306 | Retain source base metadata for link handling. | Frames embed `meta[name="annotation-source-base"]` preserving original source directory semantics. Canonical/Open Graph trailing-slash recovery applies only to pasted source. |
| SR307 | Proxy assets with bounded reads and CSS rewriting. | `/proxy/{site}/...` resolves confirmed `Website` origin, reads at most `10 MiB`, rewrites same-origin CSS dependencies against the final stylesheet URL, passes JS unchanged, and sets content-type, cache, CORS, and `nosniff` headers. |
| SR308 | Recover eligible runtime-generated resource requests via middleware. | `proxy.ts` delegates to pure `frameRequestRewrite()`, remapping eligible `GET`/`HEAD`/`OPTIONS` subresources to `/proxy/{site}/...` only when same-origin `Referer` starts with `/frame/{site}` or `/proxy/{site}` and rewriting iframe navigations from `/{site}/...` or `/proxy/{site}/...` to `/frame/{site}/...`. |
| SR309 | Validate outbound URLs and bound response sizes. | Pure `validateOutboundUrl()` rejects non-HTTP(S) schemes, credentials, and private/local/reserved literal hosts; readers cap HTML at `5 MiB` and assets at `10 MiB`. |
| SR310 | Signal handled frame fetch failures to the annotator. | Unknown sites, non-2xx upstream responses, and caught fetch/read errors return HTTP `200` with `meta[name="frame-error"]`, `X-Annotation-Frame-Error: 1`, and `Cache-Control: no-store`. |
| SR311 | Gate pasted HTML uploads on session and site validity. | `POST /api/webpages` rejects anonymous sessions, malformed fields, empty HTML, unsafe key segments, and unknown confirmed websites; valid requests store trimmed HTML in R2 (`no-store`). |
| SR312 | Scope pasted HTML by user, site, path, and query. | R2 keys follow `users/{normalizedUserId}/webpages/{site}/{pagePath}/{querySegment}` (`__root__`, `query-none`, or stable query hash). |
| SR313 | Disable executable markup in rendered pasted HTML. | `transformStoredFrameHtml()` clears executable script bodies/sources, strips inline `on*` handlers and refresh meta tags, sandboxes nested iframes, removes nested `srcdoc`, and keeps assets loading directly from the source base. |
| SR314 | Partition browser frame caches by normalized scoped URL. | Pure `frameCacheName()` hashes the fragment-free absolute frame URL (retaining query and `__annotation_cache_scope`) into `annotation-frame-v2-{stableFrameId}`. |
| SR315 | Cache eligible frame documents and observed resources. | The Service Worker reads cache-first and stores eligible `GET` documents and frame-associated resources, excluding `Range`, `206`, `Vary: *`, unsuccessful non-opaque responses, and `X-Annotation-Frame-Error: 1`. |
| SR316 | Preserve good cached documents on failed refresh. | `refreshFrameBundle()` fetches with `X-Annotation-Frame-Refresh: 1` and `cache: 'reload'`, rejecting non-2xx or error-marked responses before updating the cache. |
| SR317 | Refresh observed assets within a bounded window. | After storing a refreshed document, the client opens a 60-second network-first asset refresh window in the Service Worker with cache fallback. |
| SR318 | Support targeted browser frame-bundle deletion. | `deleteFrameBundle()` removes the normalized frame cache and refresh marker without deleting R2 pasted HTML or shared Workbox caches. |
| SR319 | Handle same-document source fragments in place. | The `href-click` plugin updates the parent fragment and scrolls in place for matching origin, query, and path (ignoring trailing slashes). It accepts a matching HTML filename on the same origin and query only when the target exists in the frame. |

### 4. Synchronization, accounts, cutover, and recovery (`SR401`–`SR427`)

| ID | Requirement | Observable acceptance criterion |
| --- | --- | --- |
| SR401 | Declare the categorical synchronized schema explicitly. | `sync.config.ts` declares `Website`, `Page`, `Annotation`, `PageNote`, `HighlightColor`, and `SiteCookie` with non-null arrows and `Website`/`Page` entity references (`dbName: "html-annotation"`, `replica: "partial"`, `snapshotPageSize: 50`). |
| SR402 | Validate and generate sync artifacts locally without touching remote D1. | `npm run sync` validates the schema and generates `migrations/0011_sync_v3_initial.sql` and `lib/sync.ts`; `npm run sync:check` validates without writing. |
| SR403 | Enforce strict Functional Core / Imperative Shell boundaries. | ESLint `annotation/fcis-pure-core` forbids React, Next/Vinext, Cloudflare, browser globals, timers, and `shell/`/`components/` imports inside `core/**`. |
| SR404 | Persist mutations locally before network delivery. | `database.from(...).[insert/update/delete]` and `database.transaction(...)` persist optimistically in IndexedDB under Kleene $K_3$ without requiring connectivity. |
| SR405 | Preserve disjoint concurrent edits and surface conflicts. | Default `field` OCC guards allow disjoint concurrent field patches (e.g., comment and color) to commute cleanly on rebase, while competing same-field edits roll back and emit `ConflictEvent`s. |
| SR406 | Use one unified typed query builder across browser and server. | Browser components use `useLiveQuery` / `useDatabase` from `lib/sync.ts`, and server routes use `D1RemoteStorage.driver(scope)` (`shell/server/d1.ts`). |
| SR407 | Isolate live query updates from sync status transitions. | `<SyncProvider>` keeps `status` and `conflicts` out of React Context; `useLiveQuery` refreshes only when matching entities change and deduplicates unchanged row results structurally. |
| SR408 | Expose sync status and conflicts to the UI. | `useSyncStatus()` and `useSyncEngine()` expose `state` (`idle`/`syncing`/`offline`/`error`), `confirmedSeq`, `pendingCount`, `lastError`, and `conflicts`. |
| SR409 | Wait for server route visibility on newly created sites. | `ensureWebsiteAvailableForRoute()` polls `GET /api/websites` with a 5-second inter-attempt deadline before navigating to a new site route. |
| SR410 | Partition each account by `scope = "user:{normalizedUserId}"`. | Signed-in accounts map to `user:{normalizedUserId}`; `anonymous` does not mount `<SyncProvider>`. Auth uses D1 `users` and the `html_annotation_user_id` cookie. |
| SR411 | Distinguish verified online session bootstrap from offline recovery. | 2xx `/api/auth/session` updates the cached selector; offline state or fetch `TypeError` reopens the cached scope without signing out; non-2xx responses surface `sessionError`. |
| SR412 | Treat cached local identity solely as a recovery selector. | `html-annotation:last-verified-session` in `localStorage` recomputes `streamId` on read, clears on verified sign-out, ignores storage exceptions, and grants zero server access. |
| SR413 | Share IndexedDB between tabs and Service Worker safely. | `<SyncProvider scope={session.streamId} swUrl={false}>` and `attachSyncWorker(self, { dbName: "html-annotation", ... })` share one IndexedDB database partitioned by `scope`, coordinated via Web Locks and `BroadcastChannel`. |
| SR414 | Clean up active engine leases on account switches. | Switching accounts or signing out clears `defaultBrowserEngineRegistry` before mounting a replacement scope, retaining local data across ordinary logout. |
| SR415 | Keep Service Worker registration under application control. | `<SyncProvider swUrl={false}>` leaves `/sw.js` registration and skip-waiting updates to `ServiceWorkerRegister.tsx`. |
| SR416 | Authorize every `POST /api/sync` operation fail-closed. | `authorize.ts` delegates to pure `evaluateSyncAuthorization()`, requiring an authenticated `html_annotation_user_id` cookie (ignoring public headers), exact same-origin `Origin`, no `Sec-Fetch-Site: cross-site`, `operation.scope === session.streamId`, and every pushed `tx.meta.scope === operation.scope`. |
| SR417 | Separate authorization failures from domain conflicts. | Failed sync authorization returns HTTP `403` and leaves pending local transactions intact in IndexedDB. |
| SR418 | Serve confirmed server state from v3 D1 tables. | Authenticated routes query `app_Website` and `app_SiteCookie` via `D1RemoteStorage` (`shell/server/d1.ts`). |
| SR419 | Compose `attachSyncWorker()` into `public/sw.js` without hijacking `fetch`. | `attachSyncWorker()` attaches only `message` and Background Sync `sync` listeners, leaving Workbox precaching and per-frame caches untouched. |
| SR420 | Fall back cleanly to in-tab sync when worker sync is unavailable. | When no controlling Service Worker is active (Safari/Firefox/first load), `SyncEngine` executes the same Web-Lock-guarded sync loop in-tab on reconnect and visibility changes. |
| SR421 | Exclude session verification from runtime caches. | `/api/auth/session` returns `Cache-Control: no-store`, `public/sw.js` bypasses caching it, and worker activation deletes retired `api-session-v1`. |
| SR422 | Make D1 schema rollout explicit. | Operators apply `migrations/0011_sync_v3_initial.sql` (and `migrations/0008_users.sql` on fresh DBs) explicitly via `wrangler d1 execute`. |
| SR423 | Provide a clean, verified one-off v2 → v3 cutover tool. | `core/domain/v2Migration.ts` and `scripts/migrate-v2-to-v3.mjs` convert exported `se_html_annotation_*` rows into referentially total v3 seed SQL, resolving missing `Website` rows and legacy URL-keyed annotations/notes and reporting orphans. |
| SR424 | Eliminate runtime legacy-import overhead from hot sync paths. | `POST /api/sync` and server routes perform zero legacy-table checks on normal requests. |
| SR425 | Require a controlled cutover from v2 writers. | Pending v2 browser edits sync under v2 and v2 writers stop before applying v3 seed SQL; v3 clients bootstrap cleanly from D1 via `snapshotPage()`. |
| SR426 | Offer explicit, verified recovery for local IndexedDB corruption and surface conflicts. | `SyncRecoveryDialog` surfaces rebase conflicts (**Dismiss**) and sync errors (**Keep working**, **Retry**) with sanitized diagnostics. Only identified local IndexedDB corruption (`isLocalSyncStorageError()`) offers **Reset and reload**, requiring an online verified matching session, clearing the engine registry, deleting only `html-annotation` under the per-scope Web Lock, and preserving `annotation-snapshots` and Cache Storage frame bundles. |
| SR427 | Stay inside Cloudflare D1 Free-plan 50-call invocation limits. | `snapshotPageSize: 50` and batched D1 commits are verified in `tests/syncD1Budget.test.ts` under a strict 50-call Miniflare D1 budget across multi-entity inserts, field patches, atomic page deletes, pull, and snapshot. |

## Verification Evidence and Baseline Limits

### Automated test coverage (`npm test` — 146 passing tests + `npm run test:browser` — 7 full-page Chromium tests)

| Subsystem | Automated test files |
| --- | --- |
| Pure domain records, library search & atomic delete plans (`SR102`, `SR104`–`SR109`) | [domainRecords.test.ts](../../tests/domainRecords.test.ts), [url.test.ts](../../tests/url.test.ts), [pageTitle.test.ts](../../tests/pageTitle.test.ts), [darkModeProxy.test.ts](../../tests/darkModeProxy.test.ts) |
| Anchors, real-webpage reconstruction, sanitizer & pure retry session state (`SR201`–`SR211`) | [textAnchor.test.ts](../../tests/textAnchor.test.ts), [realWebpageReconstruction.test.ts](../../tests/realWebpageReconstruction.test.ts), [realWebpageReconstruction.browser.test.ts](../../tests/browser/realWebpageReconstruction.browser.test.ts), [sanitizeHtml.test.ts](../../tests/sanitizeHtml.test.ts), [annotationSessionState.test.ts](../../tests/annotationSessionState.test.ts) |
| Frame rewriting, HTML transforms, routing, caches & fragments (`SR301`–`SR319`) | [transformHtml.test.ts](../../tests/transformHtml.test.ts), [frameHtmlRewrite.test.ts](../../tests/frameHtmlRewrite.test.ts), [urlRewrite.test.ts](../../tests/urlRewrite.test.ts), [proxyCss.test.ts](../../tests/proxyCss.test.ts), [frameRouting.test.ts](../../tests/frameRouting.test.ts), [sourceBase.test.ts](../../tests/sourceBase.test.ts), [outboundRedirect.test.ts](../../tests/outboundRedirect.test.ts), [pastedHtml.test.ts](../../tests/pastedHtml.test.ts), [frameCache.test.ts](../../tests/frameCache.test.ts), [frameFragment.test.ts](../../tests/frameFragment.test.ts), [hrefClick.test.ts](../../tests/hrefClick.test.ts) |
| v3 sync, auth, worker, recovery, D1 50-call budget & v2→v3 cutover (`SR401`–`SR427`) | [syncServerAuth.test.ts](../../tests/syncServerAuth.test.ts), [syncSessionCache.test.ts](../../tests/syncSessionCache.test.ts), [syncWorker.test.ts](../../tests/syncWorker.test.ts), [syncRecovery.test.ts](../../tests/syncRecovery.test.ts), [syncReplicaReset.test.ts](../../tests/syncReplicaReset.test.ts), [syncD1Budget.test.ts](../../tests/syncD1Budget.test.ts), [v2Migration.test.ts](../../tests/v2Migration.test.ts) |

### Explicit baseline limits

- **Authentication model:** Uses a plain user-ID cookie (`html_annotation_user_id`) and SHA-256 password hashes in D1 `users`. "Verified session" denotes a 2xx `/api/auth/session` response, not a cryptographically signed token.
- **Same-origin execution:** Fetched source scripts execute inside the app origin inside the iframe; the frame proxy is not an origin isolation boundary. Pasted HTML disables executable scripts selectively rather than acting as a full sanitizer.
- **Outbound fetch helper:** `fetchOutboundUrl()` relies on runtime redirect following and validates input/final URLs plus byte-read caps (`5 MiB` HTML / `10 MiB` assets); pre-redirect checks, DNS checks, abort timeouts, and content-type allowlists are not enforced in this baseline.
- **Offline scope:** Offline reading and editing depend on an already-initialized account scope and previously observed cached frame responses; first-visit offline pages, complete site archives, and guaranteed post-tab-close background execution on Safari/Firefox are outside this baseline.
- **Browser verification:** Interactive highlight wrapping, pointer/touch resize rollback, native Chromium Background Sync, and multi-tab IndexedDB reset `onblocked` behavior require browser verification.
