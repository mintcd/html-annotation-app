# ADR003 - Store user-pasted HTML as an R2 loading fallback

* **Status:** Accepted
* **Date:** 2026-10-18 (Updated: 2026-12-30)

## Context

[SRS SR303, SR310–SR313](../1-requirements/srs.md) address websites that reject server-side fetches (e.g., bot protection, paywalls, or missing server credentials) even when the user can view them in their own browser. The annotator still needs an app-origin document for text indexing and highlighting, scoped per user and per page query variant, without executing stored scripts blindly.

## Decisions

### User- and query-scoped R2 storage (`POST /api/webpages`)

- Provide [PasteHtmlDialog](../../components/PasteHtmlDialog.tsx) to submit `{ site, path, search, html }` to `POST /api/webpages`. Reject anonymous sessions, malformed fields, empty HTML, unsafe key segments, and unknown confirmed websites (checked in D1 via `D1RemoteStorage` in `shell/server/d1.ts`) before writing trimmed HTML to Cloudflare R2 (`WEBPAGES_BUCKET`) with `Cache-Control: no-store`.
- Partition R2 objects by normalized user ID, site slug, normalized path, and normalized query segment via pure `scopedWebpageStorageKey()` (`core/frame/pastedHtml.ts`):
  ```text
  users/{normalizedUserId}/webpages/{site}/{pagePath}/{querySegment}
  ```
  using `__root__` for the root path, `query-none` for an empty query, and a stable hash for nonempty normalized queries (excluding `__annotation_cache_scope`).

### Pure static fallback transformation (`core/frame/transformHtml.ts`)

- Prefer a nonempty stored R2 object over upstream fetching in `/frame/{site}/...`.
- Transform stored HTML through pure `transformStoredFrameHtml()` (`core/frame/transformHtml.ts`):
  - Resolve the document's source base via `storedHtmlSourceBase()` (preferring a valid authored HTTP(S) `<base>`, else recovering a same-document trailing slash from `<link rel="canonical">` or `og:url`, else the requested source URL) and install `<meta name="annotation-source-base">` so relative assets load directly from the source site in the user's browser and relative fragment links retain directory semantics.
  - Disable active markup before serving: clear executable `<script>` bodies, strip `src` and mark script type disabled, remove inline `on*` event handlers and refresh meta tags, apply empty `sandbox=""` to nested iframes, strip nested `srcdoc`, remove frame-blocking meta tags, and inject reading/dark-mode styles.

## Options Considered

* **Option 1: User-scoped R2 HTML fallback with pure execution-disabling transform and direct source base (Chosen)**
  * *Pros:* Recovers blocked pages across all of the user's devices; isolates users and query variants; preserves source directory semantics and direct asset loading while neutralizing stored scripts; transform logic is unit-testable purely without R2/Worker mocks.
  * *Cons:* Stores HTML only (external assets can still fail or be unavailable offline); interactive site features relying on JS stop working; selective disabling is not a full HTML sanitizer or origin sandbox.
* **Option 2: Retry automatic server fetches only**
  * *Pros:* No R2 storage or upload endpoint.
  * *Cons:* Leaves bot-protected or authenticated pages permanently unannotatable.
* **Option 3: Store one shared HTML copy per `(site, path)`**
  * *Pros:* Simpler R2 keys.
  * *Cons:* Leaks personalized content across users and collapses distinct query-string pages into one object.
* **Option 4: Archive every page asset alongside the HTML**
  * *Pros:* Fuller offline fidelity.
  * *Cons:* Requires full dependency crawling and asset storage budgets well beyond a single HTML fallback object.

## Consequences

* **Positive:** Users can annotate blocked pages cleanly across their devices; saving again overwrites that user's page key cleanly without coupling to browser Cache Storage lifecycle; HTML disabling rules are verified directly in unit tests.
* **Negative / Trade-offs:** R2 objects are independent of page-row deletion and browser frame-cache deletion; the upload route currently enforces no explicit maximum HTML upload size; selective script disabling is not a complete sanitizer or isolated origin.
* **Implementation:** [core/frame/pastedHtml.ts](../../core/frame/pastedHtml.ts), [core/frame/sourceBase.ts](../../core/frame/sourceBase.ts), [core/frame/transformHtml.ts](../../core/frame/transformHtml.ts), [shell/server/d1.ts](../../shell/server/d1.ts), [components/PasteHtmlDialog.tsx](../../components/PasteHtmlDialog.tsx), [app/api/webpages/route.ts](../../app/api/webpages/route.ts), and [app/frame/\[site\]/\[\[...path\]\]/route.ts](../../app/frame/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts); verified by [tests/pastedHtml.test.ts](../../tests/pastedHtml.test.ts), [tests/sourceBase.test.ts](../../tests/sourceBase.test.ts), and [tests/frameHtmlRewrite.test.ts](../../tests/frameHtmlRewrite.test.ts).
