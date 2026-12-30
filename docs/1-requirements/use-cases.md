# Use Cases

These use cases trace the primary user and system workflows across the browser tab, IndexedDB (`html-annotation`), Service Worker (`public/sw.js`), Cloudflare Worker routes, D1 (`app_*` / `sync_*` / `users`), and R2 (`WEBPAGES_BUCKET`). For detailed requirements, see the [SRS](./srs.md).

## UC001 — Session bootstrap and offline recovery

When the app loads, `AuthSyncProvider` verifies the session with `GET /api/auth/session` when online, caches the verified user ID in `localStorage`, and mounts `<SyncProvider scope="user:<id>" swUrl={false}>`. When offline (or on a fetch `TypeError`), `AuthSyncProvider` keeps the cached identity active so `<SyncProvider>` reopens that user's existing IndexedDB scope seamlessly.

```mermaid
sequenceDiagram
    participant Browser as Browser Tab (AuthSyncProvider)
    participant Local as localStorage / IndexedDB
    participant Auth as GET /api/auth/session

    alt Online
        Browser->>Auth: Fetch session (𝚌𝚊𝚌𝚑𝚎: 𝚗𝚘-𝚜𝚝𝚘𝚛𝚎)
        Auth-->>Browser: 200 { userId, streamId, authenticated }
        Browser->>Local: Cache last verified identity
        Browser->>Local: Mount 𝚂𝚢𝚗𝚌𝙿𝚛𝚘𝚟𝚒𝚍𝚎𝚛 (𝚜𝚌𝚘𝚙𝚎: 𝚞𝚜𝚎𝚛:𝚒𝚍)
    else Offline or fetch TypeError
        Browser->>Local: Read cached selector
        Browser->>Local: Mount 𝚂𝚢𝚗𝚌𝙿𝚛𝚘𝚟𝚒𝚍𝚎𝚛 offline on retained scope
    end
```

## UC002 — Save and open a web page through the frame proxy

From the dashboard, the user submits a URL. The app normalizes it, inserts missing `Website` and `Page` records inside one local transaction, polls `GET /api/websites` until the confirmed `Website` record is readable in D1 (`ensureWebsiteAvailableForRoute()`), and navigates to `/{site}/{path}`. The page route resolves `Website` via `D1RemoteStorage` and mounts an iframe targeting `/frame/{site}/{path}` with `__annotation_cache_scope`.

```mermaid
sequenceDiagram
    participant User
    participant Dashboard
    participant IDB as IndexedDB (html-annotation)
    participant Worker as Cloudflare Worker (/api/websites, /frame, /proxy)
    participant D1 as Cloudflare D1 / R2
    participant Upstream as Source Website

    User->>Dashboard: Enter URL and open
    Dashboard->>IDB: 𝚎𝚗𝚜𝚞𝚛𝚎𝙿𝚊𝚐𝚎 + 𝚐𝚎𝚝𝙾𝚛𝙲𝚛𝚎𝚊𝚝𝚎𝚆𝚎𝚋𝚜𝚒𝚝𝚎
    Dashboard->>Worker: Poll GET /api/websites (5s deadline)
    Worker->>D1: 𝙳𝟷𝚁𝚎𝚖𝚘𝚝𝚎𝚂𝚝𝚘𝚛𝚊𝚐𝚎.𝚍𝚛𝚒𝚟𝚎𝚛(scope).from(𝚆𝚎𝚋𝚜𝚒𝚝𝚎)
    D1-->>Worker: Confirmed Website origin
    Worker-->>Dashboard: Site visible
    Dashboard->>Worker: Navigate /{site}/{path} → iframe /frame/{site}/{path}
    Worker->>D1: Check R2 pasted HTML key
    alt Stored R2 HTML exists
        D1-->>Worker: Pure 𝚝𝚛𝚊𝚗𝚜𝚏𝚘𝚛𝚖𝚂𝚝𝚘𝚛𝚎𝚍𝙵𝚛𝚊𝚖𝚎𝙷𝚝𝚖𝚕 (scripts disabled)
    else Fetch upstream
        Worker->>Upstream: Fetch source HTML (≤ 5 MiB)
        Upstream-->>Worker: HTML response
        Worker->>Worker: Pure 𝚝𝚛𝚊𝚗𝚜𝚏𝚘𝚛𝚖𝙵𝚎𝚝𝚌𝚑𝚎𝚍𝙵𝚛𝚊𝚖𝚎𝙷𝚝𝚖𝚕 (/𝚙𝚛𝚘𝚡𝚢/{site}/ base)
    end
    Worker-->>Dashboard: Same-origin iframe document
```

## UC003 — Create, recover, and resize an annotation

Inside the prepared iframe, `SelectionToolbar` builds a `TextIndex`, captures a trimmed `TextAnchor` (`exact`, `prefix`, `suffix`) and sanitized HTML excerpt **before** mutating the DOM, persists the `Annotation` via `useDatabase()`, and wraps leaf text nodes and atomic math containers in highlight spans. On subsequent loads, `applyAnnotationHighlights()` resolves all saved anchors against one fresh index, pre-splits affected text nodes once across the batch, wraps atomic pieces cleanly, and returns `{ matched, failed, anchorRepairs }` while `core/annotation/sessionState.ts` drives bounded retries.

```mermaid
sequenceDiagram
    participant User
    participant UI as SelectionToolbar / ResizeHandles
    participant DOM as Iframe Document (shell/dom)
    participant IDB as IndexedDB (useDatabase)
    participant SW as Service Worker (attachSyncWorker)

    User->>UI: Select text & choose color
    UI->>DOM: 𝚌𝚛𝚎𝚊𝚝𝚎𝚃𝚎𝚡𝚝𝙸𝚗𝚍𝚎𝚡 + 𝚌𝚛𝚎𝚊𝚝𝚎𝚃𝚎𝚡𝚝𝙰𝚗𝚌𝚑𝚘𝚛 + 𝚌𝚕𝚎𝚊𝚗𝙷𝚝𝚖𝚕
    DOM-->>UI: TextAnchor (𝚎𝚡𝚊𝚌𝚝, 𝚙𝚛𝚎𝚏𝚒𝚡, 𝚜𝚞𝚏𝚏𝚒𝚡) + excerpt
    UI->>IDB: 𝚌𝚛𝚎𝚊𝚝𝚎𝙰𝚗𝚗𝚘𝚝𝚊𝚝𝚒𝚘𝚗 (optimistic local commit)
    IDB-->>UI: Persisted locally
    UI->>DOM: 𝚑𝚒𝚐𝚑𝚕𝚒𝚐𝚑𝚝𝚁𝚊𝚗𝚐𝚎 (wrap text nodes)
    UI->>SW: 𝚙𝚘𝚜𝚝𝙼𝚎𝚜𝚜𝚊𝚐𝚎(𝚜𝚢𝚗𝚌-𝚎𝚗𝚐𝚒𝚗𝚎:𝚜𝚢𝚗𝚌)
```

## UC004 — Edit offline, delete atomically, and synchronize via Service Worker

While offline, edits persist as precondition-guarded transactions (`field` guards on `.update()`, atomic `database.transaction()` for deleting a `Page` plus its `Annotation`s and `PageNote`s). When connectivity returns, `attachSyncWorker()` in `public/sw.js` (or in-tab Web-Lock fallback) sends binary RPC (`application/vnd.sync-engine+bin`) to `POST /api/sync`, where fail-closed `authorize.ts` validates cookie, `Origin`, `Sec-Fetch-Site`, and `scope` before `D1RemoteStorage` commits atomically.

```mermaid
sequenceDiagram
    participant Tab as Browser Tab (useLiveQuery / useDatabase)
    participant IDB as IndexedDB (html-annotation)
    participant SW as Service Worker (attachSyncWorker)
    participant SyncAPI as POST /api/sync (authorize.ts)
    participant D1 as Cloudflare D1 (D1RemoteStorage)

    Tab->>IDB: Guarded local write / atomic transaction (offline)
    IDB-->>Tab: LiveQuery updates optimistically
    Note over Tab,SW: Connectivity returns (message or Background Sync)
    SW->>IDB: Acquire Web Lock (𝚜𝚢𝚗𝚌-𝚎𝚗𝚐𝚒𝚗𝚎:𝚞𝚜𝚎𝚛:𝚒𝚍)
    SW->>SyncAPI: POST /api/sync (binary codec + same-origin cookie)
    SyncAPI->>SyncAPI: Fail-closed 𝚊𝚞𝚝𝚑𝚘𝚛𝚒𝚣𝚎 (cookie, Origin, scope)
    SyncAPI->>D1: 𝚌𝚘𝚖𝚖𝚒𝚝𝙱𝚊𝚝𝚌𝚑 (CAS + deferred FKs) & 𝚙𝚞𝚕𝚕𝙳𝚎𝚕𝚝𝚊𝚜
    D1-->>SyncAPI: Push outcomes + stream deltas
    SyncAPI-->>SW: Binary SyncResponse
    SW->>IDB: Atomic 𝚛𝚎𝚋𝚊𝚜𝚎()
    SW-->>Tab: BroadcastChannel(𝚜𝚢𝚗𝚌-𝚎𝚗𝚐𝚒𝚗𝚎:𝚞𝚙𝚍𝚊𝚝𝚎𝚍)
    Tab->>IDB: Re-read affected entity LiveQueries
```

## UC005 — Recover a blocked page with Paste HTML

When an upstream site blocks server fetches, `/frame/{site}/...` returns HTTP `200` with `meta[name="frame-error"]` and `X-Annotation-Frame-Error: 1`. `useAnnotationSession()` opens `PasteHtmlDialog`; saving posts trimmed HTML to `POST /api/webpages` (verified against confirmed `Website` in D1) and writes it to R2. Refreshing renders the disabled-script static fallback.

```mermaid
sequenceDiagram
    participant User
    participant Annotator
    participant Frame as GET /frame/{site}/{path}
    participant Webpages as POST /api/webpages
    participant R2 as Cloudflare R2 (WEBPAGES_BUCKET)

    Annotator->>Frame: Load iframe
    Frame-->>Annotator: 200 + X-Annotation-Frame-Error: 1 + meta[frame-error]
    Annotator-->>User: Show Paste HTML fallback option
    User->>Annotator: Paste copied page source & submit
    Annotator->>Webpages: POST { site, path, search, html }
    Webpages->>R2: Put 𝚞𝚜𝚎𝚛𝚜/{userId}/𝚠𝚎𝚋𝚙𝚊𝚐𝚎𝚜/{site}/{path}/{query}
    R2-->>Webpages: Stored
    Webpages-->>Annotator: 200 (no-store)
    Annotator->>Frame: Refresh frame bundle (X-Annotation-Frame-Refresh: 1)
    Frame->>R2: Read stored HTML & 𝚝𝚛𝚊𝚗𝚜𝚏𝚘𝚛𝚖𝚂𝚝𝚘𝚛𝚎𝚍𝙵𝚛𝚊𝚖𝚎𝙷𝚝𝚖𝚕
    Frame-->>Annotator: Rendered static document
```

## UC006 — Surface conflicts and recover from local IndexedDB corruption

`SyncRecoveryDialog` distinguishes normal OCC rebase conflicts and HTTP/auth/network errors from local IndexedDB corruption (`isLocalSyncStorageError()`):

- Rebase conflicts show **Dismiss** with transaction details.
- Server/auth/network errors show **Keep working** and **Retry**.
- Genuine local IndexedDB corruption adds **Reset and reload**, which re-verifies `/api/auth/session` online, closes active registry engines, acquires the per-scope Web Lock, deletes only `html-annotation` (preserving `annotation-snapshots` and Cache Storage frame bundles), and reloads confirmed state from D1.

```mermaid
sequenceDiagram
    participant User
    participant Dialog as SyncRecoveryDialog
    participant Auth as GET /api/auth/session
    participant Reset as resetLocalSyncStorage
    participant IDB as IndexedDB (html-annotation)

    IDB-->>Dialog: Local storage error (𝚅𝚎𝚛𝚜𝚒𝚘𝚗𝙴𝚛𝚛𝚘𝚛 / 𝙳𝚊𝚝𝚊𝙴𝚛𝚛𝚘𝚛)
    Dialog-->>User: Offer Keep working, Retry, Reset and reload
    User->>Dialog: Confirm Reset and reload
    Dialog->>Auth: Re-verify online session
    Auth-->>Dialog: 200 verified matching account
    Dialog->>Reset: Acquire Web Lock & clear 𝙱𝚛𝚘𝚠𝚜𝚎𝚛𝙴𝚗𝚐𝚒𝚗𝚎𝚁𝚎𝚐𝚒𝚜𝚝𝚛𝚢
    Reset->>IDB: Delete 𝚑𝚝𝚖𝚕-𝚊𝚗𝚗𝚘𝚝𝚊𝚝𝚒𝚘𝚗 only (keep snapshots & caches)
    Dialog->>Dialog: Reload window to bootstrap from D1
```
