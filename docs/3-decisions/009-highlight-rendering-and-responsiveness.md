# ADR009 - Keep DOM highlight spans and optimize the annotation hot path

* **Status:** Accepted
* **Date:** 2027-01-01

## Context

Users expect highlight creation and resizing (including mobile touch handle drags) to feel instantaneous while preserving the exact current highlight styling (`background-color`, horizontal `box-shadow` padding, `border-radius: 2px`, crisp readability across light mode, dark mode, Reading Mode, and rendered MathJax/KaTeX).

When diagnosing why highlight creation and resizing could feel sluggish on long or formula-heavy articles (such as the 184k-character, 1,856-formula Stanford Encyclopedia of Philosophy benchmark in [ADR002](./002-quote-based-annotation-anchors.md)), we evaluated whether replacing `<span class="highlighted-text">` DOM wrapping with a geometric rectangle overlay (`Range.getClientRects()` merged to max line height per line) or the CSS Custom Highlight API (`CSS.highlights`) would lower computational cost.

Auditing the actual execution path showed that browser style recalculation from `<span>` wrapping (~0.5–2 ms scoped to the touched inline block) was **not** the dominant bottleneck. Instead, three much larger costs dominated perceived latency:

1. **Uncached full-document `createTextIndex(doc.body)` walks:** Every highlight creation in `SelectionToolbar.createHighlight()` traversed the entire `doc.body`, called `getComputedStyle()` on every element, and allocated a full character index (~53 ms on the SEP Chromium benchmark). `AnnotationResizeHandles.commitRange()` called `createTextIndex(root)` **twice** — the second time immediately after `removeHighlight()` mutated the DOM, forcing a synchronous full-document style recalculation.
2. **Blocking visual paint behind IndexedDB writes:** `SelectionToolbar.createHighlight()` cleared the user's live selection (`sel.removeAllRanges()`), awaited two IndexedDB operations (`HighlightColor` lookup + `Annotation` insert + sync engine status refresh), and only then called `highlightRange()`, leaving a visible blank flash and 100–400 ms delay on mobile.
3. **Mobile `selectionchange` vs. DOM mutation:** Mutating `Text` nodes (`splitText`, `insertBefore`, `normalize`) during an active mobile selection drag interrupts or drops OS-managed iOS Safari and Android Chrome selection handles, forcing mobile resize to stage edits without live highlight-color feedback until confirmation.

## Decisions

We will **keep pre-split `<span class="highlighted-text">` DOM wrappers for resting highlights** and optimize the annotation hot path across four layers:

1. **Document-scoped cached `TextIndex` with in-place annotator patching (`src/browser/dom.ts`, `src/browser/highlight.ts`):**
   - Cache one `TextIndex` per `root` element via `getCachedTextIndex(root)` and track each indexed `Text` node's character-index span (`nodeSpans`).
   - Attach a lightweight `MutationObserver` on `root` that invalidates the cache on meaningful external page mutations (content, visibility, attributes, Reading Mode).
   - Run annotator-owned mutations (`highlightRangesBatch()`, `removeHighlight()`) inside `withAnnotatorMutation(root, fn)` so they patch affected `Text` node pointers in `TextIndex` in-place in $O(|\text{affected text node}|)$ (handling `splitText` splits and explicit sibling text-node merges instead of blind `parent.normalize()`) and drain their own mutation records via `takeRecords()`. This keeps the cache warm and exact across page load, consecutive highlights, resizes, and Find-in-Page.
2. **Optimistic instant highlight paint before IndexedDB persistence (`components/SelectionToolbar.tsx`):**
   - Pre-generate the annotation UUID (`crypto.randomUUID()`), capture the `TextAnchor` from the warm `TextIndex` and sanitized HTML excerpt before DOM mutation, clear the native selection, and call `highlightRange(range, resolvedHex, id)` synchronously before awaiting `addAnnotation({ id, ... })`.
   - Roll back with `removeHighlight(root, id)` if local persistence rejects, or reconcile span color if palette fallback selected a different color ID.
3. **Single-pass resize commit without forced post-mutation `createTextIndex()` (`components/AnnotationResizeHandles.tsx`):**
   - Compute `position`, `previousPosition`, and `cleanHtml` against the warm cached `TextIndex`, unwrap with `removeHighlight()` (which patches the cache in-place), reconstruct the clean range from the patched cache without calling `getComputedStyle()`, and re-wrap once.
4. **Zero-DOM-mutation live preview during active resize (`components/AnnotationResizeHandles.tsx`, `src/browser/frameRuntime.ts`):**
   - While resizing (on mobile `selectionchange` and desktop pointer drags), hide only the active annotation's old `<span>` fill via a `data-highlight-resizing="true"` attribute (zero text-node splitting) and paint the live resized range using `CSS.highlights` (`::highlight(annotation-resize-preview)`), falling back cleanly to the native selection highlight where `CSS.highlights` is unavailable.
   - Commit the single `<span>` DOM update only when the resize finishes.

## Options Considered

* **Option 1: Keep `<span>` wrappers for resting highlights + optimize hot path (cached/patched `TextIndex`, optimistic paint, single-pass resize, transient `CSS.highlights` resize preview) (Chosen)**
  * *Pros:*
    * Eliminates the real latency sources (full-document `getComputedStyle()` walks and IDB-blocked paint), dropping tap-to-highlight and resize commit CPU time from ~50–400 ms to ~1–2 ms.
    * Preserves the exact current highlight styling (`background-color`, `box-shadow`, `border-radius`, light/dark mode contrast, rendered MathJax containers).
    * Zero ongoing JS cost during scrolling, viewport resize, font loads, lazy images, inner `overflow: auto` scrolling (`<pre>`, `<table>`), sticky headers, or Reading Mode transitions — the browser layout and compositor engines handle all of them natively.
    * Enables live zero-DOM-mutation resize preview on mobile `selectionchange` without breaking iOS/Android native selection handles.
  * *Cons:*
    * In-place `TextIndex` patching must accurately preserve `startNode`/`endNode` offsets across `splitText()`, explicit text-node merges, and synthetic block-boundary spaces (mitigated by exact invariant tests against fresh `createTextIndex()` runs).
    * Resting highlights still mutate the source DOM with `<span>` wrappers (same baseline caveat as [ADR002](./002-quote-based-annotation-anchors.md) for hostile SPA reconcilers).

* **Option 2: Replace `<span>` tags with a full-document geometric Rect Overlay (`Range.getClientRects()` merged to max height per line)**
  * *Pros:*
    * Zero DOM mutation of the source document (`splitText`/`normalize` disappear entirely).
    * Fast initial creation ($O(k)$ rects for the active range) and uniform PDF-style highlight box heights across `<sup>`, `<sub>`, inline code, and math.
    * Flat sibling layers simplify overlapped highlight rendering and multi-hit point testing.
  * *Cons:*
    * **Higher ongoing computational cost across page lifecycle:** Every viewport resize, font load, lazy image, accordion toggle, Reading Mode switch, or inner container scroll requires re-running `getClientRects()` (forced layout reads) across highlights, re-clustering lines, updating positioned DOM nodes, and managing viewport culling.
    * **Inner scroll containers & sticky stacking bugs:** A document-level overlay leaks outside `overflow: auto/scroll` blocks (`<pre>`, `<table>`) unless clipped to every scrollable ancestor on capture-phase `scroll`, and paints over `position: sticky` headers or modals.
    * **Cannot match current styles cleanly across light & dark mode:** Placing the overlay behind content hides highlights under any opaque element background (`body`, `article`, `blockquote`, `pre`, dark mode `#0f172a`); placing it above content requires `pointer-events: none` (forcing custom click hit-testing) plus `mix-blend-mode` (which adds GPU compositing layer overhead and behaves inconsistently between light and dark themes).
    * Calling `range.getClientRects()` directly on multi-element ranges can emit giant enclosing block rects, still requiring leaf target collection (`collectLeafWrapTargets()`) and horizontal-gap guards for multi-column/table layouts.

* **Option 3: Replace `<span>` tags with the CSS Custom Highlight API (`CSS.highlights`) everywhere**
  * *Pros:*
    * Zero DOM mutation and native browser reflow, scroll, inner-container clipping, and background-to-text paint ordering (already used by `find-in-page` and `read-aloud` plugins).
    * Instant $O(1)$ updates during `selectionchange` and natural multi-color overlap painting.
  * *Cons:*
    * `::highlight()` only permits a small subset of text styling properties (`background-color`, `color`, `text-decoration`, `text-shadow`) — it cannot reproduce the current `border-radius: 2px` and horizontal `box-shadow` padding, and does not consistently highlight non-text SVG/positioned math containers.
    * Provides no DOM target elements for click/focus, requiring geometric/caret hit-testing on every tap/click and a fallback renderer for older browsers.

## Consequences

* **Positive:** Highlight creation paints immediately before IndexedDB settles; repeated highlights, resizes, and Find-in-Page reuse one warm `TextIndex` patched incrementally in microseconds instead of re-scanning `doc.body`; resize commits avoid forced post-mutation full-document style recalculations; mobile and desktop resize show live color feedback without mutating `Text` nodes mid-gesture.
* **Negative / Trade-offs:** Adds cache lifecycle management (`getCachedTextIndex`, `withAnnotatorMutation`, `disposeTextIndexCache`) and explicit sibling text-node merge logic in `removeHighlight()` that must stay strictly faithful to `createTextIndex()`. Full overlapped-annotation interaction (translucent blending + multi-ID click switcher) remains an orthogonal enhancement compatible with this design.
* **Implementation:** [src/browser/dom.ts](../../src/browser/dom.ts), [src/browser/highlight.ts](../../src/browser/highlight.ts), [src/browser/frameRuntime.ts](../../src/browser/frameRuntime.ts), [src/browser/useAnnotationSession.ts](../../src/browser/useAnnotationSession.ts), [src/plugins/find-in-page/dom.ts](../../src/plugins/find-in-page/dom.ts), [components/providers/AnnotationDataProvider.tsx](../../components/providers/AnnotationDataProvider.tsx), [components/SelectionToolbar.tsx](../../components/SelectionToolbar.tsx), and [components/AnnotationResizeHandles.tsx](../../components/AnnotationResizeHandles.tsx); verified by [tests/textIndexCache.test.ts](../../tests/textIndexCache.test.ts) and [tests/realWebpageReconstruction.test.ts](../../tests/realWebpageReconstruction.test.ts).
