# Annotation anchoring model

The [requirements](../1-requirements/srs.md) (`SR201`–`SR213`) require that text highlights survive page reloads, DOM wrapper changes, math rendering, overlapping batches, minor editorial edits, and user resizing without storing live DOM node references or relying on sanitized HTML excerpts. [ADR002](../3-decisions/002-quote-based-annotation-anchors.md) records the design rationale, failure analysis of the prior approach, and remaining edge cases.

## Why DOM ranges and excerpts cannot be the durable locator

A browser `Range` holds live DOM node pointers (`startContainer`, `endContainer`) that become invalid on reload — and even within the same session as soon as `appendChild()` wraps an earlier overlapping highlight (per the WHATWG DOM `remove` spec, moving a node ejects overlapping live `Range` boundaries out of that node). Conversely, persisted HTML excerpts pass through a strict allowlist sanitizer (`sanitizeAnnotationHtml()`) that strips attributes, media, and renderer markup for safe display; they cannot reconstruct exact source positions.

| Artifact                           | Durable in sync?                         | Role                                                                                                                                                                                        |
| ---------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exact`, `prefix`, `suffix`        | Yes (`Annotation` arrows)                | Canonical trimmed quote and surrounding context used to recover DOM ranges across reloads.                                                                                                  |
| `start`, `end`, `transientOffsets` | No (transient in-memory hint)            | Offsets into the current normalized `TextIndex`; hydrated on load as `start: 0`, `end: exact.length`, `transientOffsets: true` so reloaded rows never masquerade as verified offset-0 hits. |
| `html` excerpt                     | Yes (`Annotation.html`, `""` when empty) | Sanitized display HTML for library/panel previews; never used as range-recovery input.                                                                                                      |
| `<span class="highlighted-text">`  | No (ephemeral DOM)                       | Presentation wrappers around leaf `Text` nodes and atomic math containers, tagged with `data-highlight-id` and `--highlight-color`.                                                         |

## Stable anchoring root and normalized text index (`TextIndex`)

Both anchor creation and recovery operate on one deterministic projection from a live DOM subtree (`root: HTMLElement`) to a normalized string and reverse character-to-DOM map, implemented in [shell/dom/dom.ts](../../shell/dom/dom.ts) (`createTextIndex()`) backed by pure normalization helpers in [core/annotation/model/index.ts](../../core/annotation/model/index.ts):

1. **Stable anchoring root (`doc.body`):** [prepareFrameDocument()](../../shell/dom/frameRuntime.ts) anchors against `doc.body || doc.documentElement` rather than a heuristic subtree so sidebar, ad, or bibliography changes never cause `root` to drift across reloads. `findBestContentNode()` is reserved for Reading Mode (`applyReadingMode()`), excludes non-content/hidden nodes (`<script>`, `<style>`, etc.), and refuses to descend past an article's `<h1>` or substantial sibling prose.
2. **Top-down pruned traversal:** `createTextIndex()` walks the DOM top-down, pruning `<script>`, `<style>`, `<template>`, `<noscript>`, `[hidden]`, `display: none` / `visibility: hidden` / `visibility: collapse`, and non-math `[aria-hidden="true"]` subtrees immediately without visiting their descendants.
3. **Math renderer deduplication (`SR204`):** Rendered math containers (`[data-mathml], .MathJax, .MathJax_CHTML, mjx-container, .katex`) are checked once via `getComputedStyle()` at their outer frame; their visual subtree remains indexable despite renderer `aria-hidden` attributes (checking only inline styles internally to avoid tens of thousands of style lookups), while `.MathJax_Preview`, `.MJX_Assistive_MathML`, `mjx-assistive-mml`, `.katex-mathml`, math `<script type="math/...">` sources, and MathJax v2 `.msqrt` decorative vinculum minus strokes are excluded.
4. **Synthetic block boundaries & segment normalization:** Entering/leaving block elements (`p`, `div`, `h1`–`h6`, `li`, `tr`, `td`, `th`, `blockquote`, etc.) and `<br>` injects a single zero-width synthetic space spanning `(prev.endNode, prev.endOffset) → (nextNode, nextOffset)` when no whitespace separates them. That prevents cross-block word gluing (e.g., `</h1><div>`) and makes anchors invariant to HTML minification/reformatting. Pure ASCII text runs take a direct fast path; non-ASCII segments reuse one module-level `Intl.Segmenter` (`granularity: 'grapheme'`), apply Unicode NFC normalization, strip invisible formatting characters (`INVISIBLE_TEXT_RE = /[\u00ad\u200b\u200c\u2060\ufeff]/gu`, preserving `\u200d` ZWJ), and collapse whitespace runs to single spaces.
5. **Fast binary-search capture & trimming:** `createTextAnchor()` locates range boundaries in $O(\log N)$ via binary search over `index.characters` and trims leading/trailing space indices from `[start, end)` before slicing `exact`, `prefix`, and `suffix`, keeping captured anchors aligned with `normalizeAnchorText()`.

## `TextAnchor` representation

Implemented in [core/annotation/model/index.ts](../../core/annotation/model/index.ts) and [@types/database.d.ts](../../@types/database.d.ts):

```ts
type TextAnchor = {
  version: 1
  start: number              // transient offset in normalized TextIndex
  end: number                // transient offset in normalized TextIndex
  exact: string              // normalized, trimmed selected quote
  prefix: string             // up to 48 UTF-16 code units before start
  suffix: string             // up to 48 UTF-16 code units after end
  transientOffsets?: boolean // true when hydrated from storage (start/end not trusted hints)
}
```

`TEXT_ANCHOR_CONTEXT_LENGTH = 48`. When `annotationFromRow()` in [core/domain/records.ts](../../core/domain/records.ts) hydrates an `Annotation` row, it builds a version-1 `TextAnchor` with `start: 0`, `end: exact.length`, and `transientOffsets: true`.

## Four-tier recovery algorithm

Given normalized document text $T$, normalized quote $q = \mathrm{normalizeAnchorText}(\mathrm{exact})$, and optional `anchor` (whose `prefix` and `suffix` are normalized without trimming via `normalizeAnchorContext()`), `findTextAnchorRange(T, q, anchor)` resolves `{ start, end, matchType: 'exact' | 'fuzzy' }` or returns `null`:

```mermaid
flowchart TD
    Start["Input: normalized text T, quote q, anchor"] --> Empty{"q is empty?"}
    Empty -- Yes --> Fail["Return null (unresolved)"]
    Empty -- No --> Hint{"Reliable runtime offset?<br/>(!transientOffsets AND !(start==0 && |prefix|>0))"}
    Hint -- Yes --> Fast{"T[start..+q] == q AND<br/>prefix & suffix match at start?"}
    Fast -- Yes --> HitFast["Tier 1: Return exact (start, end)"]
    Hint -- No --> Scan["Find exact occurrences S = findOccurrences(T, q)"]
    Fast -- No --> Scan
    Scan --> Count{"|S|"}
    Count -- "1" --> HitUnique["Tier 2: Return exact (S[0], S[0] + |q|)"]
    Count -- "> 1" --> HasAnchor{"anchor present?"}
    HasAnchor -- No --> Fail
    HasAnchor -- Yes --> Score["Tier 3: Score candidates by boundary-aligned<br/>context c(s) desc, then runtime distance asc"]
    Score --> Threshold{"required = min(8, |prefix| + |suffix|)<br/>required > 0 AND c(best) >= required?"}
    Threshold -- No --> Fail
    Threshold -- Yes --> Tie{"c(best) == c(second) AND<br/>(!hasPositionHint OR d(best) == d(second))?"}
    Tie -- Yes --> Fail
    Tie -- No --> HitCtx["Tier 3: Return exact (best.start, best.start + |q|)"]
    Count -- "0" --> FuzzyGate{"|q| >= 24?"}
    FuzzyGate -- No --> Fail
    FuzzyGate -- Yes --> Fuzzy["Tier 4: Seed lookup + edge refinement +<br/>banded Levenshtein (edits <= min(32, max(2, 0.12|q|)),<br/>similarity >= 0.88) + context & tie checks"]
    Fuzzy --> FuzzyHit{"Unambiguous fuzzy match?"}
    FuzzyHit -- Yes --> HitFuzzy["Tier 4: Return fuzzy (start, end)<br/>(never emits anchorRepairs)"]
    FuzzyHit -- No --> Fail
```

### Boundary-aligned context scoring (Tier 3)

For each candidate occurrence $s \in S$, `scoreBoundaryContext()` aligns up to `48` expected context characters against a candidate window of up to `48 + 8` characters anchored at the quote boundary using `+1` for match, `-1` for mismatch, and `-1` for insertion/deletion, returning $\max_{i,j} \mathrm{dp}[i][j]$:

- Exact contiguous agreement scores $|p|$ (fast-pathed without DP).
- A 1–3 character punctuation edit or footnote insertion right next to the quote loses only a few points instead of collapsing to `0`, preventing a wrong occurrence with a short shared phrase from hijacking the highlight.
- Unrelated text drifts strongly negative from $(0,0)$, keeping background noise near `0`.
- When `hasPositionHint` is `false` (all hydrated/reloaded anchors), `distance` is ignored and exact context ties are always rejected (`null`).

### Bounded high-similarity fuzzy fallback (Tier 4)

When `findOccurrences(T, q)` returns `0` matches and $|q| \ge 24$, `findFuzzyAnchorRange()` extracts non-overlapping seeds from `q`, searches $T$ via `indexOf`, refines candidate start/end edges against `q` and `prefix`/`suffix`, and verifies banded Levenshtein edit distance $\le \min(32, \max(2, \lfloor 0.12 |q| \rfloor))$ with similarity $\ge 0.88$, context gating, and strict tie rejection. Fuzzy matches return `matchType: 'fuzzy'` and intentionally omit `resolvedPosition` so transient DOM states never overwrite the user's saved `exact` quote.

## Atomic pre-split batch wrapping and pure retry state machine

Under the FCIS split, DOM highlight application and retry timing remain cleanly decoupled from sync I/O:

1. **Pre-split atomic leaf-node & math wrapping (`SR207`–`SR208`):** `applyAnnotationHighlights()` ([shell/dom/highlight.ts](../../shell/dom/highlight.ts)) builds one fresh `TextIndex`, resolves every annotation via `getRange()`, and delegates DOM wrapping to `highlightRangesBatch()` ([shell/dom/dom.ts](../../shell/dom/dom.ts)):
   - Expands any range boundary landing inside a rendered math container to wrap the container atomically (avoiding fragmenting highlights inside MathJax's internal positioned `<nobr aria-hidden="true">` spans).
   - Collects all leaf `Text` slices and atomic math containers across the whole batch **before mutating the DOM** (pruning `<script>`, `<style>`, assistive MathML, hidden nodes, whitespace-only slices, and structural table/list parents like `<tbody>`/`<tr>`).
   - Splits each affected `Text` node **once** right-to-left across all combined cut points in the batch, then wraps the resulting immutable atomic `Text` pieces and math containers directly. Because no live `Range` pointers are reused across `appendChild()` mutations, overlapping, nested, and identical highlights render exact boundaries and survive independent `removeHighlights()` calls.
   - Returns `{ matched, failed, anchorRepairs }` as plain data, emitting an `anchorRepair` only when an exact match's durable `(exact, prefix, suffix)` differs (`!durableTextAnchorsEqual()`), eliminating spurious repair reads on clean reloads.
2. **Explicit repair persistence:** [shell/react/useAnnotationSession.ts](../../shell/react/useAnnotationSession.ts) receives `anchorRepairs` and persists changed `(exact, prefix, suffix)` patches explicitly via `updateAnnotation(db, ...)` while preserving `updatedAt`.
3. **Pure retry state machine (`SR209`):** [core/annotation/sessionState.ts](../../core/annotation/sessionState.ts) (`startMatchBatch`, `handleRelevantMutation`, `recordRetryAttempt`, `finalizeMatchBatch`) models generation fencing, unmatched sets, and timer commands (`MATCH_RETRY_DEBOUNCE_MS = 150`, `MATCH_IDLE_FINALIZE_MS = 1500`, `MATCH_MAX_WINDOW_MS = 10000`) purely without timers or DOM globals. `useAnnotationSession` observes `contentRoot` (including `"open"` for `<details>` disclosures) and interprets the returned commands with `MutationObserver` and `window.setTimeout`.

## Creation, resizing, excerpt sanitization, and real-webpage verification

- **Capture-before-wrap (`SR201`):** [SelectionToolbar](../../components/SelectionToolbar.tsx) clones the selection range, computes the trimmed `TextAnchor` and sanitized excerpt (`cleanHtml()`), awaits `createAnnotation()`, and wraps (`highlightRange()`) only after local persistence succeeds.
- **Resize validation and rollback (`SR210`):** Desktop custom handles and coarse-pointer native selection feed [AnnotationResizeHandles](../../components/AnnotationResizeHandles.tsx), capturing the candidate anchor, unwrapping old spans (`removeHighlights()`), reconstructing the new range, sanitizing the excerpt, rewrapping, and persisting with best-effort visual rollback on failure.
- **Excerpt sanitization (`SR211`):** `cleanHtml()` strips `.highlighted-text` wrappers while keeping inner nodes and runs pure `sanitizeAnnotationHtml()` ([core/annotation/dom/sanitizeHtml.ts](../../core/annotation/dom/sanitizeHtml.ts)).
- **Real-webpage test verification:** In addition to pure unit tests ([tests/textAnchor.test.ts](../../tests/textAnchor.test.ts), [tests/annotationSessionState.test.ts](../../tests/annotationSessionState.test.ts)), the reconstruction pipeline is verified against a frozen post-MathJax v2.7.2 snapshot of Stanford Encyclopedia of Philosophy's *Computational Complexity Theory* entry (1,856 formulae, 12 tables, ~184k chars; [tests/fixtures/sep-computational-complexity.html.gz](../../tests/fixtures/sep-computational-complexity.html.gz)) in both `jsdom` ([tests/realWebpageReconstruction.test.ts](../../tests/realWebpageReconstruction.test.ts)) and real headless Chromium ([tests/browser/realWebpageReconstruction.browser.test.ts](../../tests/browser/realWebpageReconstruction.browser.test.ts)).
