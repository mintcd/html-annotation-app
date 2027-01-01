# HTML Annotation App Documentation

HTML Annotation App ("Annotation Studio" in the UI) is an offline-first Progressive Web Application (PWA) for saving web pages, highlighting text with durable quote/context anchors, and keeping notes synchronized across devices via `@mintcd/sync-engine@3.0.0`, Cloudflare D1, and Cloudflare R2.

## Start here

- **[Linear code walkthrough](./4-guides/linear-walkthrough.md):** Traces one saved URL linearly through the Functional Core (`core/`) and Imperative Shell (`shell/`, `app/`, `components/`, `public/sw.js`) — from `sync.config.ts` to D1/R2, `TextAnchor`, offline sync, and recovery — plus a *"Find the right place for a change"* map.
- **[Development guide](./4-guides/development-guide.md):** Local setup (Node 24, Git submodules, Cloudflare remote bindings, fresh-database migrations), ESLint FCIS purity guardrails, verification commands, test matrix, and change workflows.
- **[Operations and troubleshooting guide](./4-guides/operations-guide.md):** Runbooks for debugging pages that fail to load, migrating from v2 (`se_html_annotation_*`) to v3 (`app_*`/`sync_*`), and troubleshooting post-deployment sync, conflict, or D1 issues.
- **Architecture models:**
  - [System architecture and data model](./2-architecture/1-system-and-data-model.md) — FCIS topology, subsystem ownership, Vinext routes, Cloudflare bindings, v3 categorical schema, `users` auth table, and browser/R2 storage spaces.
  - [Annotation anchoring model](./2-architecture/2-annotation-anchoring-model.md) — normalized `TextIndex`, MathJax/KaTeX deduplication, three-tier deterministic `TextAnchor` recovery, effect-returning batch wrapping, pure retry state machine, resize rollback, and excerpt sanitization.
  - [Frame proxy, pasted HTML, and caching model](./2-architecture/3-frame-proxy-and-caching.md) — pure HTML/CSS/URL transforms, `/frame` and `/proxy` shells, middleware fallback, outbound policy vs. fetch I/O, R2 user-scoped pasted HTML, scoped `annotation-frame-v2-*` caches, and 60-second refresh windows.
  - [Synchronization, authentication, and recovery model](./2-architecture/4-sync-auth-and-recovery.md) — `@mintcd/sync-engine@3.0.0` categorical sync, reactive `lib/sync.ts` hooks, atomic page deletion, `AuthSyncProvider` offline recovery selector, fail-closed `authorize.ts`, composable `attachSyncWorker()`, D1 50-call budgets, one-off v2→v3 cutover, and `SyncRecoveryDialog`.
  - [Frontend context and state architecture](./2-architecture/5-frontend-context-architecture.md) — layered provider hierarchy, store-backed slice isolation (`AnnotatorOverlayProvider` & `FramePluginProvider`), sync-status isolation (`useSyncTrigger`, leaf seeders/badges), split workspace data/action/session/palette providers, and placement rules for new client state.
  - [Read Aloud (TTS) architecture](./2-architecture/6-read-aloud-tts-architecture.md) — sentence extraction, zero-DOM-mutation `CSS.highlights`, local bypass vs. stateless remote CORS proxy, sequential FIFO lookahead queue, 12-entry history-preserving LRU cache, continuous Web Audio `MediaStream` playback, `MediaSession` controls, and transient retry/recovery.
- **Requirements & use cases:** [SRS](./1-requirements/srs.md) and [Use Cases](./1-requirements/use-cases.md).
- **Architecture Decision Records (ADRs):**
  - [ADR001 — Serve source pages through a same-origin frame and asset proxy](./3-decisions/001-same-origin-frame-proxy.md)
  - [ADR002 — Persist quote/context anchors and reconstruct DOM highlights](./3-decisions/002-quote-based-annotation-anchors.md)
  - [ADR003 — Store user-pasted HTML as an R2 loading fallback](./3-decisions/003-pasted-html-fallback.md)
  - [ADR004 — Partition browser frame caches by scoped page URL](./3-decisions/004-frame-cache-partitioning.md)
  - [ADR005 — Schema-driven local-first sync with `@mintcd/sync-engine` v3 and FCIS boundaries](./3-decisions/005-schema-driven-local-first-sync.md)
  - [ADR006 — Retain verified account identity for offline replica recovery](./3-decisions/006-verified-account-offline-recovery.md)
  - [ADR007 — One-off cutover from v2 `se_html_annotation_*` tables to v3 `app_*`/`sync_*`](./3-decisions/007-canonical-log-upgrade.md)
  - [ADR008 — Explicit account-scoped local recovery and D1 invocation budgets](./3-decisions/008-local-sync-recovery-and-d1-budgets.md)
  - [ADR009 — Keep DOM highlight spans and optimize the annotation hot path](./3-decisions/009-highlight-rendering-and-responsiveness.md)
  - [ADR010 — Client-side Read Aloud plugin with BYO TTS proxy, lookahead caching, and flicker-free transitions](./3-decisions/010-read-aloud-tts-pipeline-and-caching.md)
  - [ADR011 — Continuous Web Audio MediaStream for background TTS playback and steady device controls](./3-decisions/011-continuous-audio-stream-for-background-tts.md)
  - [ADR template](./3-decisions/template.md)

## Overview

Each signed-in browser maintains an account-scoped **IndexedDB sync replica** (`scope = "user:<userId>"` inside shared `dbName: "html-annotation"`) alongside **Cache Storage** for the Workbox app shell and per-URL observed frame bundles. Source pages render inside a same-origin iframe served by Cloudflare Workers (`/frame` and `/proxy`, or user-scoped R2 pasted HTML when upstream sites block server fetches), allowing the annotator to index visible text and inject highlight spans directly while edits persist locally offline and synchronize to Cloudflare D1 via `attachSyncWorker()` in `public/sw.js` or in-tab Web-Lock fallback.

Component submodules maintain their own documentation: [design-system](../components/design-system/README.md) and [text-editor](../components/text-editor/README.md).
