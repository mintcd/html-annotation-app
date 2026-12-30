# Annotation anchoring model

The [requirements](../1-requirements/srs.md) (`SR201`–`SR213`) require that text highlights survive page reloads, DOM wrapper changes, math rendering, and user resizing without storing live DOM node references or relying on sanitized HTML excerpts. [ADR002](../3-decisions/002-quote-based-annotation-anchors.md) records the design rationale.

## Why DOM ranges and excerpts cannot be the durable locator

A browser `Range` holds live DOM node pointers (`startContainer`, `endContainer`) that become invalid on reload — and even within the same session as soon as earlier highlights wrap in `<span class="highlighted-text">` elements. Conversely, persisted HTML excerpts pass through a strict allowlist sanitizer (`sanitizeAnnotationHtml()`) that strips attributes, media, and renderer markup for safe display; they cannot reconstruct exact source positions.

| Artifact | Durable in sync? | Role |
| --- | --- | --- |
| `exact`, `prefix`, `suffix` | Yes (`Annotation` arrows) | Canonical quote and surrounding context used to recover DOM ranges across reloads. |
| `start`, `end` offsets | No (transient in-memory hint) | Offsets into the current normalized `TextIndex`; reconstructed on load as `0` and `exact.length`. |
| `html` excerpt | Yes (`Annotation.html`, `""` when empty) | Sanitized display HTML for library/panel previews; never used as range-recovery input. |
| `<span class="highlighted-text">` | No (ephemeral DOM) | Presentation wrappers tagged with `data-highlight-id` and `--highlight-color`. |

## Normalized text index (`TextIndex`)

Both anchor creation and recovery operate on one deterministic projection from a live DOM subtree (`root: HTMLElement`) to a normalized string and reverse character-to-DOM map, implemented in [shell/dom/dom.ts](../../shell/dom/dom.ts) (`createTextIndex()`) backed by pure normalization helpers in [core/annotation/model/index.ts](../../core/annotation/model/index.ts):

1. **Non-content filtering:** Skip text inside `<script>`, `<style>`, `<template>`, `<noscript>`, hidden elements, and non-visible subtrees.
2. **Math renderer deduplication (`SR204`):** Allow the recognized visual MathJax / KaTeX rendering tree to contribute index text even when marked `aria-hidden="true"`, while excluding MathJax previews, assistive MathML, KaTeX MathML duplicates, and math source scripts.
3. **Segment normalization:** Apply Unicode NFC normalization per text segment (with grapheme segmentation when available), strip configured invisible characters (`INVISIBLE_TEXT_RE = /[\u00ad\u200b-\u200d\u2060\ufeff]/gu`), and collapse runs of whitespace into single spaces.
4. **Reverse coordinate mapping:** Retain the mapping from each normalized character position back to its originating `(Text, offset)` pair so any normalized interval $[s, e)$ converts back into a valid DOM `Range` (`getRange()`).

## `TextAnchor` representation

Implemented in [core/annotation/model/index.ts](../../core/annotation/model/index.ts):

```ts
type TextAnchor = {
  version: 1
  start: number   // transient offset in normalized TextIndex
  end: number     // transient offset in normalized TextIndex
  exact: string   // normalized selected quote
  prefix: string  // up to 48 UTF-16 code units before start
  suffix: string  // up to 48 UTF-16 code units after end
}
```

`TEXT_ANCHOR_CONTEXT_LENGTH = 48`. When `annotationFromRow()` in [core/domain/records.ts](../../core/domain/records.ts) hydrates an `Annotation` row, it builds a version-1 `TextAnchor` from `(exact, prefix, suffix)` with `start = 0` and `end = exact.length`.

## Deterministic three-tier recovery algorithm

Given normalized document text $T$, normalized quote $q = \mathrm{exact}$, and optional `anchor`, `findTextAnchorMatch(T, q, anchor)` resolves a start index $s \in \mathbb{N}$ or returns `null` (unresolved):

```mermaid
flowchart TD
    Start["Input: normalized text T, quote q, anchor"] --> Empty{"q is empty?"}
    Empty -- Yes --> Fail["Return null (unresolved)"]
    Empty -- No --> Fast{"T[anchor.start .. +|q|] == q?"}
    Fast -- Yes --> HitFast["Return anchor.start (position fast path)"]
    Fast -- No --> Scan["Find all occurrences S = findOccurrences(T, q)"]
    Scan --> Count{"|S|"}
    Count -- "0" --> Fail
    Count -- "1" --> HitUnique["Return S[0] (unique match)"]
    Count -- "> 1" --> HasAnchor{"anchor present?"}
    HasAnchor -- No --> Fail
    HasAnchor -- Yes --> Score["Rank candidates by:<br/>1. context score c(s) desc<br/>2. distance |s - anchor.start| asc<br/>3. start offset s asc"]
    Score --> Threshold{"required = min(8, |prefix| + |suffix|)<br/>required > 0 AND c(best) >= required?"}
    Threshold -- No --> Fail
    Threshold -- Yes --> Tie{"c(best) == c(second)<br/>AND d(best) == d(second)?"}
    Tie -- Yes --> Fail
    Tie -- No --> HitCtx["Return best.start"]
```

For each candidate occurrence $s \in S$, the context score $c(s)$ measures exact adjacent agreement:

$$
c(s) = \operatorname{lcsuf}\bigl(T[\max(0, s - |p|) \dots s],\; p\bigr)
     + \operatorname{lcpref}\bigl(T[s + |q| \dots s + |q| + |u|],\; u\bigr),
$$

requiring non-empty context and $c(\mathrm{best}) \ge \min(8, |p| + |u|)$, with strict tie rejection when the top two candidates have identical $(c, |s - \mathrm{anchor.start}|)$.

## Effect-returning batch apply and pure retry state machine

Under the FCIS split, DOM highlight application and retry timing are decoupled cleanly from sync I/O:

1. **Effect-returning batch apply (`SR207`–`SR208`):** `applyAnnotationHighlights()` ([shell/dom/highlights.ts](../../shell/dom/highlights.ts)) builds one fresh `TextIndex`, resolves every annotation before modifying the DOM, wraps ranges in reverse document order, and **returns `{ matched, failed, anchorRepairs }`** as plain data.
2. **Explicit repair persistence:** [shell/react/useAnnotationSession.ts](../../shell/react/useAnnotationSession.ts) receives `anchorRepairs` and persists changed `(exact, prefix, suffix)` patches explicitly via `updateAnnotation(db, ...)` while preserving `updatedAt`.
3. **Pure retry state machine (`SR209`):** [core/annotation/sessionState.ts](../../core/annotation/sessionState.ts) (`startMatchBatch`, `handleRelevantMutation`, `recordRetryAttempt`, `finalizeMatchBatch`) models generation fencing, unmatched sets, and timer commands (`MATCH_RETRY_DEBOUNCE_MS = 150`, `MATCH_IDLE_FINALIZE_MS = 1500`, `MATCH_MAX_WINDOW_MS = 10000`) purely without timers or DOM globals, verified by [tests/annotationSessionState.test.ts](../../tests/annotationSessionState.test.ts). `useAnnotationSession` interprets the returned commands with `MutationObserver` and `window.setTimeout`.

## Creation, resizing, and excerpt sanitization

- **Capture-before-wrap (`SR201`):** [SelectionToolbar](../../components/SelectionToolbar.tsx) clones the selection range, computes the `TextAnchor` and sanitized excerpt (`cleanHtml()`), awaits `createAnnotation()`, and wraps (`highlightRange()`) only after local persistence succeeds.
- **Resize validation and rollback (`SR210`):** Desktop custom handles and coarse-pointer native selection feed [AnnotationResizeHandles](../../components/AnnotationResizeHandles.tsx), capturing the candidate anchor, unwrapping old spans (`removeHighlights()`), reconstructing the new range, sanitizing the excerpt, rewrapping, and persisting with best-effort visual rollback on failure.
- **Excerpt sanitization (`SR211`):** `cleanHtml()` strips `.highlighted-text` wrappers while keeping inner nodes and runs pure `sanitizeAnnotationHtml()` ([core/annotation/dom/sanitizeHtml.ts](../../core/annotation/dom/sanitizeHtml.ts)).
