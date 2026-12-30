# ADR006 - Retain verified account identity for offline replica recovery

* **Status:** Accepted
* **Date:** 2026-10-18 (Updated: 2026-12-30)

## Context

[SRS SR410–SR417, SR421](../1-requirements/srs.md) require an account's browser replica to survive offline reloads without silently signing out on transient network errors, isolating data per user across both open tabs and the Service Worker, and enforcing fail-closed server-side authorization on every `POST /api/sync` operation. The application's existing authentication stores users in D1 `users` (SHA-256 password hashes) and identifies sessions via an `HttpOnly; SameSite=Lax` cookie (`html_annotation_user_id`).

In `@mintcd/sync-engine@3.0.0`, `attachSyncWorker()` opens a single configured `dbName` and partitions all stores, Web Locks, and `BroadcastChannel`s by `scope`, while `<SyncProvider>` manages ref-counted engine acquisition via `BrowserEngineRegistry`.

## Decisions

### Partition per user via `scope: "user:{normalizedUserId}"` inside shared `dbName: "html-annotation"`

- Map normalized authenticated user IDs to `scope = "user:{normalizedUserId}"` (`core/auth/syncIdentity.ts`); signed-out `anonymous` does not mount `<SyncProvider>`.
- Mount `<SyncProvider scope={session.streamId} swUrl={false}>` (omitting the separate `account` IndexedDB suffix) so browser tabs and `attachSyncWorker(self, { dbName: 'html-annotation', ... })` open the **exact same** IndexedDB database while isolating every table (`[scope, id]`), pending queue (`[scope, originSeq]`), confirmed base shadow, Web Lock (`sync-engine:user:{id}`), Background Sync tag, and `BroadcastChannel` per user.
- Switching accounts changes `scope` on `<SyncProvider>`, causing `BrowserEngineRegistry` to release and close the previous scope's engine and open the new scope cleanly while retaining local pending edits across ordinary sign-out.

### Separate verified online session bootstrap from cached offline recovery (`shell/sync/AuthSyncProvider.tsx`)

- Resolve session state from `GET /api/auth/session` (`Cache-Control: no-store`; excluded from Service Worker caching; worker activation removes retired `api-session-v1`).
- Treat a 2xx `/api/auth/session` response as **verified** for lifecycle decisions (note: this denotes a live server response under the current cookie auth, not a cryptographically signed session).
- Persist the last verified user ID in `localStorage` (`html-annotation:last-verified-session`, `shell/sync/syncSessionCache.ts`), recomputing `streamId` on read via pure `syncIdentity.ts` and clearing it only on a verified signed-out response. Storage exceptions never fail login.
- When offline (`!navigator.onLine`) or on a fetch `TypeError`, keep the cached identity active so `<SyncProvider>` reopens that user's existing IndexedDB scope seamlessly; treat non-2xx HTTP responses as session errors rather than verified sign-outs.

### Fail-closed `AuthorizeFn` (`authorize.ts` + pure `core/auth/syncServerAuth.ts`)

- Export `authorize: AuthorizeFn` in [authorize.ts](../../authorize.ts), delegating pure header/scope checks to `evaluateSyncAuthorization()` (`core/auth/syncServerAuth.ts`). Only an explicit `true` permits the request (`handleSyncRequest` returns HTTP `403` otherwise):
  1. Require a valid authenticated `html_annotation_user_id` cookie (ignoring public identity headers).
  2. Require exact same-origin `Origin` matching `new URL(request.url).origin` and `Sec-Fetch-Site !== "cross-site"`.
  3. Require `operation.scope === session.streamId`, and for `operation.kind === 'push'`, require every transaction's `tx.meta.scope === operation.scope`.
- Authorization failures keep pending local transactions durable in IndexedDB and never leak cross-user state.

## Options Considered

* **Option 1: Per-user `scope` inside shared `dbName` + thin `AuthSyncProvider` wrapping `<SyncProvider>` + fail-closed `authorize.ts` (Chosen)**
  * *Pros:* Guarantees tabs and Service Worker always target the exact same IndexedDB database; isolates every user's rows, pending queue, Web Locks, and BroadcastChannels by `scope`; replaces hand-rolled lifecycle queues with `BrowserEngineRegistry`; keeps `authorize.ts` fail-closed and unit-testable.
  * *Cons:* Retains the existing unsigned user-ID cookie and SHA-256 password scheme rather than migrating to signed sessions; a full IndexedDB corruption wipe deletes the shared database (mitigated by per-scope clear first and explicit online confirmation, see [ADR008](./008-local-sync-recovery-and-d1-budgets.md)).
* **Option 2: Pass `account={session.userId}` to `<SyncProvider>` creating `html-annotation:{userId}` databases**
  * *Pros:* Separate IndexedDB file per user.
  * *Cons:* Breaks Service Worker background sync because `attachSyncWorker()` opens a single configured `dbName` (`html-annotation`), causing tabs and SW to read/write disjoint databases.
* **Option 3: Treat cached `localStorage` identity as server authorization or log out on any session fetch error**
  * *Pros:* Fewer checks.
  * *Cons:* Either allows cross-user access or disrupts offline work on transient server errors.

## Consequences

* **Positive:** Offline reloads reliably reopen a user's IndexedDB scope and pending queue; Service Worker background sync and browser tabs stay synchronized on the same IndexedDB database; account switching cleans up old engine handles deterministically; `authorize.ts` enforces fail-closed scope and origin isolation on every operation.
* **Negative / Trade-offs:** Browser storage eviction can still remove local work; the `html_annotation_user_id` cookie and SHA-256 password scheme remain unchanged in this baseline; the local selector must never be treated as proof of online authorization.
* **Implementation:** [authorize.ts](../../authorize.ts), [core/auth/syncIdentity.ts](../../core/auth/syncIdentity.ts), [core/auth/syncServerAuth.ts](../../core/auth/syncServerAuth.ts), [shell/sync/syncSessionCache.ts](../../shell/sync/syncSessionCache.ts), [shell/sync/AuthSyncProvider.tsx](../../shell/sync/AuthSyncProvider.tsx), [app/api/auth/_shared.ts](../../app/api/auth/_shared.ts), and [public/sw.js](../../public/sw.js); verified by [tests/syncSessionCache.test.ts](../../tests/syncSessionCache.test.ts) and [tests/syncServerAuth.test.ts](../../tests/syncServerAuth.test.ts).
