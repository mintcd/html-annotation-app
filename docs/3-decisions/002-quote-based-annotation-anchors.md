# ADR002 - Persist quote/context anchors and reconstruct DOM highlights

* **Status:** Accepted
* **Date:** 2026-10-18 (Updated: 2026-12-30)

## Context

[SRS SR201–SR213](../1-requirements/srs.md) require recovering saved text highlights across reloads, dynamic page updates, math rendering, and resizing. Live DOM `Range` objects cannot survive reloads, wrapping earlier highlights mutates text nodes mid-session, MathJax/KaTeX renderers duplicate formula text across visual and assistive trees, and sanitized HTML excerpts discard source markup and therefore cannot act as range locators.

Under the Functional Core / Imperative Shell boundary, quote-anchor matching, excerpt sanitization, title adoption, and dynamic retry state transitions belong in pure `core/annotation/` modules, while live DOM traversal, highlight span wrapping, `MutationObserver` scheduling, and persistence effects belong in `shell/dom/` and thin React hooks.

## Decisions

### Quote-and-context `TextAnchor` over one normalized `TextIndex`

- Represent anchors in memory as version-1 `TextAnchor` objects (`version: 1`, `exact`, `prefix`, `suffix`, transient `start`/`end`) capturing up to `TEXT_ANCHOR_CONTEXT_LENGTH = 48` UTF-16 code units on each side of the selection. Persist `exact`, `prefix`, and `suffix` on synchronized `Annotation` entities; reconstruct `start: 0`, `end: exact.length` on load.
- Keep pure matching and normalization rules in `core/annotation/model/index.ts`, `core/annotation/dom/sanitizeHtml.ts`, `core/annotation/session/title.ts`, and `core/annotation/sessionState.ts`.
- Keep DOM `TextIndex` construction (`createTextIndex()`), DOM range resolution (`getRange()`), highlight wrapping (`highlightRange()`, `removeHighlights()`), and highlight geometry in `shell/dom/`, accepting caller-provided IDs rather than embedding `Date.now()` / `Math.random()` inside the core.

### Three-tier deterministic recovery, effect-returning batch apply, and pure retry state machine

- Resolve a range in `findTextAnchorMatch()` in strict order: (1) runtime `anchor.start` fast path when the slice equals `exact`; (2) unique occurrence of `exact`; (3) for multiple occurrences, score adjacent prefix/suffix overlap and break ties by distance to `anchor.start`, requiring non-empty context and at least $\min(8, |\mathrm{prefix}| + |\mathrm{suffix}|)$ matching characters while rejecting exact ties on `(context, distance)`. Never fall back to fuzzy matching.
- Capture new anchors **before** wrapping DOM nodes. When applying a saved batch (`applyAnnotationHighlights()` in `shell/dom/highlights.ts`), resolve every annotation against one fresh `TextIndex` before mutating the DOM, wrap ranges in reverse document order (later starts first), and **return `{ matched, failed, anchorRepairs }`** as plain data rather than launching hidden background sync I/O internally. The calling React shell persists `anchorRepairs` via `useDatabase()` while preserving `updatedAt`.
- Drive dynamic-page retries (`150 ms` debounce, `1.5 s` idle limit, `10 s` hard cap) and load-generation fencing through a pure state machine (`core/annotation/sessionState.ts`) consumed by the thin `useAnnotationSession` hook (`shell/react/useAnnotationSession.ts`), ignoring annotator-owned markup and cancelling observers/timers on navigation or unmount.
- Route both desktop custom resize handles and coarse-pointer native selection through the same anchor capture, unwrap, range reconstruction, excerpt regeneration, rewrap, and best-effort rollback pipeline.
- Treat highlight spans (`highlighted-text`, `data-highlight-id`, `--highlight-color`) and sanitized HTML excerpts (`cleanHtml()` → `sanitizeAnnotationHtml()`) strictly as presentation.

## Options Considered

* **Option 1: Pure `core/annotation/` anchor/sanitizer/session-state modules + effect-returning `shell/dom/` helpers (Chosen)**
  * *Pros:* Survives DOM wrapper changes, math deduplication, and surrounding-text shifts without storing fragile node paths; reverse-order batch wrapping prevents self-invalidation; separating `sessionState.ts` and returning `anchorRepairs` makes retry timing and repair planning unit-testable in Node without a browser.
  * *Cons:* Edited quote wording is unresolved (no fuzzy match); reloaded rows default to `start = 0` because numeric offsets are not persisted.
* **Option 2: Persist DOM XPath / CSS node paths or character offsets alone**
  * *Pros:* Fast direct lookup on static pages.
  * *Cons:* Breaks whenever source pages or highlight wrappers alter DOM structure or insert preceding text.
* **Option 3: Perform background persistence directly inside `applyAnnotationHighlights()` and keep all retry state in `useRef` closures**
  * *Pros:* Slightly fewer return values passed to callers.
  * *Cons:* Couples DOM highlighting to global sync singletons and leaves dynamic retry/repair logic untestable outside a browser.

## Consequences

* **Positive:** Highlights reliably survive reloads, wrapper changes, and late initial rendering; `applyAnnotationHighlights()` has zero persistence coupling; retry windows and anchor-repair detection are covered by deterministic unit tests.
* **Negative / Trade-offs:** Reloaded rows lose durable start offsets; dynamic mutations after the 10-second initial window do not re-run matching; resize rollback and background anchor repair remain best effort on a mutating DOM; excerpt sanitization can discard source formatting and rendered math markup.
* **Implementation:** [core/annotation/model/index.ts](../../core/annotation/model/index.ts), [core/annotation/dom/sanitizeHtml.ts](../../core/annotation/dom/sanitizeHtml.ts), [core/annotation/session/title.ts](../../core/annotation/session/title.ts), [core/annotation/sessionState.ts](../../core/annotation/sessionState.ts), [shell/dom/dom.ts](../../shell/dom/dom.ts), [shell/dom/highlight.ts](../../shell/dom/highlight.ts), [shell/dom/highlights.ts](../../shell/dom/highlights.ts), [shell/react/useAnnotationSession.ts](../../shell/react/useAnnotationSession.ts), [components/SelectionToolbar.tsx](../../components/SelectionToolbar.tsx), and [components/AnnotationResizeHandles.tsx](../../components/AnnotationResizeHandles.tsx); verified by [tests/textAnchor.test.ts](../../tests/textAnchor.test.ts), [tests/sanitizeHtml.test.ts](../../tests/sanitizeHtml.test.ts), and [tests/annotationSessionState.test.ts](../../tests/annotationSessionState.test.ts).
