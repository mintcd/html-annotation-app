# ADR001 - Serve source pages through a same-origin frame and asset proxy

* **Status:** Accepted
* **Date:** 2026-10-18 (Updated: 2026-12-30)

## Context

[SRS SR301–SR310, SR319](../1-requirements/srs.md) require inspecting selections, creating DOM `Range` objects, wrapping highlight spans, intercepting links, and applying reading/dark-mode presentation changes inside displayed web pages. Loading an external origin directly in an `<iframe>` blocks parent access to `iframe.contentDocument` under the browser Same-Origin Policy. Source documents also resolve relative subresources and links against their own origin and directory path, which differ from the app's route structure.

Under the application's Functional Core / Imperative Shell boundary, HTML/CSS rewriting, routing decisions, and outbound URL validation policies must stay pure and unit-testable in `core/frame/`, while Cloudflare route handlers and network fetches stay thin in `app/` and `shell/server/`.

## Decisions

### App-origin frame proxy (`/frame/{site}/...`) and asset proxy (`/proxy/{site}/...`)

- Resolve each website's canonical origin from the current session's confirmed Cloudflare D1 state via `D1RemoteStorage` (`shell/server/d1.ts`, reading entity `Website` by `site` ID), then serve HTML from `/frame/{site}/...` on the application origin with `X-Frame-Options: SAMEORIGIN` and `Cache-Control: no-store`. Prefer an existing user-scoped R2 pasted-HTML copy ([ADR003](./003-pasted-html-fallback.md)); otherwise fetch upstream.
- Permit scripts, same-origin access, and forms on the outer iframe so fetched source pages render with their native behavior while allowing parent DOM access.
- Keep all HTML/CSS/URL transformations in pure `core/frame/` modules (`transformHtml.ts`, `rewriteHtml.ts`, `proxyCss.ts`, `urlRewrite.ts`, `sourceBase.ts`):
  - For fetched HTML, derive the effective source base from the **final response URL after redirects** and any authored `<base>` element, and store it in `<meta name="annotation-source-base">`. When that base belongs to the stored site origin, install `<base href="{appOrigin}/proxy/{site}/{complete-source-path}?{source-query}">` so relative resource references resolve natively through `/proxy/{site}/...`; rewrite root-relative, absolute same-origin, `srcset`, and escaping references explicitly. Leave cross-origin bases and cross-origin resources external.
  - Resolve `<a href>` and `<form action>` to absolute source URLs (including `#fragments`) so parent link interception and fragment scrolling operate on true source targets. Strip frame-blocking meta tags, resource hints, and a configured list of analytics/consent script hosts (`BLOCKED_SCRIPT_HOSTS`), and reject JSON-only payloads (`isJsonOnly()`).
- In `/proxy/{site}/...`, buffer upstream responses up to `10 MiB`, rewrite CSS `url(...)` and qualified `@import` dependencies against the final stylesheet URL for the stored site origin only, pass JavaScript unchanged, strip `integrity` from proxied stylesheet links (retaining integrity on direct external resources), and emit `nosniff` and CORS headers.

### Narrow middleware fallback (`proxy.ts`)

- Delegate request routing purely to `frameRequestRewrite()` (`core/frame/routing.ts`), remapping eligible `GET`, `HEAD`, or `OPTIONS` subresource requests (checking `Sec-Fetch-Dest` before `Accept`) to `/proxy/{site}/...` only when the same-origin `Referer` starts with `/frame/{site}` or `/proxy/{site}` (supporting legacy `/{site}/...` asset prefixes without ever inferring a site from cookies, and bypassing `/api`, `/_next`, `/_vinext`, `/frame`, `/favicon.ico`, and `/robots.txt`).
- Rewrite iframe navigations (`Sec-Fetch-Dest: iframe`) targeting `/{site}/...` or `/proxy/{site}/...` to `/frame/{site}/...` while preserving trailing slashes and query parameters (`?frame` has no effect).

### Handled frame errors and outbound bounds

- Signal unknown sites, non-2xx upstream responses, JSON-only bodies, and fetch/read failures with an HTTP `200` error document carrying `<meta name="frame-error">`, `X-Annotation-Frame-Error: 1`, and `Cache-Control: no-store` so the parent annotator offers Paste HTML while the frame cache excludes error documents.
- Split pure outbound URL policy (`validateOutboundUrl()` in `core/frame/outboundPolicy.ts`) from network I/O (`fetchOutboundUrl()`, `readResponseText()`, `readResponseArrayBuffer()` in `shell/server/outboundFetch.ts`), rejecting non-HTTP(S) schemes, embedded credentials, and private/local/infrastructure literal hosts, and capping reads at `5 MiB` for frame HTML and `10 MiB` for proxy assets.

## Options Considered

* **Option 1: Same-origin `/frame` + `/proxy` with pure `core/frame/` transforms and thin route shells (Chosen)**
  * *Pros:* Full parent `contentDocument` access for selections and highlight wrapping; native relative URL resolution eliminates middleware from normal subresource loads; keeps `/frame` URLs and cache identities stable across rewrite updates; HTML/CSS/outbound policies are unit-testable without Worker runtime mocks.
  * *Cons:* Source scripts execute in the application origin (not an isolation boundary); cannot rewrite runtime root-relative URLs without a qualifying referer or arbitrary JS URL strings / `window.location`.
* **Option 2: Direct external `<iframe>`**
  * *Pros:* Preserves source origin isolation and native site loading.
  * *Cons:* Cross-origin restrictions completely block `contentDocument` selection reading, DOM range reconstruction, and highlight injection.
* **Option 3: Keep HTML rewriting and outbound URL validation inline in route handlers**
  * *Pros:* Fewer files.
  * *Cons:* Mixes pure document transforms with D1, R2, and `fetch` I/O, making transformation rules hard to test independently.

## Consequences

* **Positive:** The annotator inspects real DOM content, resolves source links and fragments accurately, and tests HTML/CSS/routing/outbound policies purely in Node. Existing cached pages pick up rewrite improvements via **Refresh saved page** without resetting cache versions.
* **Negative / Trade-offs:** Fetched source scripts share the app origin; proxy asset fetches do not forward `SiteCookie` values; some sites still block server fetches; `fetchOutboundUrl()` relies on runtime redirect following and validates input/final URLs plus byte caps rather than enforcing pre-redirect checks, DNS checks, abort timeouts, or content-type allowlists.
* **Implementation:** [core/frame/transformHtml.ts](../../core/frame/transformHtml.ts), [core/frame/rewriteHtml.ts](../../core/frame/rewriteHtml.ts), [core/frame/proxyCss.ts](../../core/frame/proxyCss.ts), [core/frame/urlRewrite.ts](../../core/frame/urlRewrite.ts), [core/frame/sourceBase.ts](../../core/frame/sourceBase.ts), [core/frame/routing.ts](../../core/frame/routing.ts), [core/frame/outboundPolicy.ts](../../core/frame/outboundPolicy.ts), [shell/server/outboundFetch.ts](../../shell/server/outboundFetch.ts), [shell/server/d1.ts](../../shell/server/d1.ts), [app/frame/\[site\]/\[\[...path\]\]/route.ts](../../app/frame/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts), [app/proxy/\[site\]/\[\[...path\]\]/route.ts](../../app/proxy/%5Bsite%5D/%5B%5B...path%5D%5D/route.ts), and [proxy.ts](../../proxy.ts); verified by [tests/frameHtmlRewrite.test.ts](../../tests/frameHtmlRewrite.test.ts), [tests/frameRouting.test.ts](../../tests/frameRouting.test.ts), [tests/proxyCss.test.ts](../../tests/proxyCss.test.ts), [tests/urlRewrite.test.ts](../../tests/urlRewrite.test.ts), [tests/sourceBase.test.ts](../../tests/sourceBase.test.ts), and [tests/outboundRedirect.test.ts](../../tests/outboundRedirect.test.ts).
