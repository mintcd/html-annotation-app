import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import test from "node:test";
import * as cheerio from "cheerio";
import { JSDOM } from "jsdom";
import {
  RESIZE_PREVIEW_HIGHLIGHT_NAME,
  RESIZE_PREVIEW_STYLE_ID,
  clearResizePreviewHighlight,
  createTextAnchor,
  createTextIndex,
  disposeTextIndexCache,
  getCachedTextIndex,
  getRange,
  highlightAnnotations,
  highlightRange,
  invalidateTextIndex,
  removeHighlight,
  setHighlightResizingState,
  setResizePreviewHighlight,
  type TextIndex,
} from "../src/browser/index.ts";
import { annotationFromRow } from "../src/core/domain/records.ts";

function mountDom(html: string) {
  const dom = new JSDOM(html, { url: "https://example.com/article" });
  const { window } = dom;

  const originalGetComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
    if (
      el
      && el.namespaceURI
      && el.namespaceURI !== "http://www.w3.org/1999/xhtml"
      && !("style" in el)
    ) {
      return { display: "inline", visibility: "visible" } as CSSStyleDeclaration;
    }
    return originalGetComputedStyle(el, pseudo);
  }) as typeof window.getComputedStyle;

  const previousGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    NodeFilter: globalThis.NodeFilter,
    Range: globalThis.Range,
    MutationObserver: globalThis.MutationObserver,
    getComputedStyle: globalThis.getComputedStyle,
  };

  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    NodeFilter: window.NodeFilter,
    Range: window.Range,
    MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
  });

  return {
    dom,
    window,
    document: window.document,
    root: window.document.body,
    cleanup: () => {
      disposeTextIndexCache(window.document);
      Object.assign(globalThis, previousGlobals);
      window.close();
    },
  };
}

function assertIndexesIdentical(actual: TextIndex, expected: TextIndex, label: string): void {
  assert.equal(actual.text, expected.text, `${label}: text mismatch`);
  assert.equal(
    actual.characters.length,
    expected.characters.length,
    `${label}: character length mismatch`,
  );

  for (let i = 0; i < expected.characters.length; i++) {
    const a = actual.characters[i];
    const e = expected.characters[i];
    assert.equal(a.char, e.char, `${label}: char[${i}] mismatch`);
    assert.equal(a.startNode, e.startNode, `${label}: char[${i}] ("${e.char}") startNode mismatch`);
    assert.equal(a.startOffset, e.startOffset, `${label}: char[${i}] ("${e.char}") startOffset mismatch`);
    assert.equal(a.endNode, e.endNode, `${label}: char[${i}] ("${e.char}") endNode mismatch`);
    assert.equal(a.endOffset, e.endOffset, `${label}: char[${i}] ("${e.char}") endOffset mismatch`);
  }
}

function rangeForIndices(doc: Document, index: TextIndex, start: number, end: number): Range {
  const first = index.characters[start];
  const last = index.characters[end - 1];
  assert.ok(first && last, `Indices [${start}, ${end}) out of bounds`);
  const range = doc.createRange();
  range.setStart(first.startNode, first.startOffset);
  range.setEnd(last.endNode, last.endOffset);
  return range;
}

test("getCachedTextIndex reuses cached index and stays bit-for-bit exact across overlapping splits, cross-paragraph highlights, and removals", () => {
  const env = mountDom(`<!DOCTYPE html>
    <html><body>
      <article>
        <p id="p1">  Alpha   beta gamma delta epsilon<sup>[1]</sup></p><p id="p2">Zeta eta theta iota kappa lambda.</p>
      </article>
    </body></html>`);

  try {
    const cached = getCachedTextIndex(env.root);
    assert.equal(getCachedTextIndex(env.root), cached, "Repeated reads return the same cached TextIndex");

    // 1. Highlight overlapping spans inside p1 + one crossing the synthetic block break p1 -> p2
    const idxBeta = cached.text.indexOf("beta");
    const idxEpsilon = cached.text.indexOf("epsilon");
    const idxTheta = cached.text.indexOf("theta");

    highlightRange(rangeForIndices(env.document, cached, idxBeta, idxBeta + 15), "#87ceeb", "h-a");
    assert.equal(getCachedTextIndex(env.root), cached, "highlightRange preserves warm cache");
    assertIndexesIdentical(cached, createTextIndex(env.root), "after h-a");

    highlightRange(rangeForIndices(env.document, cached, idxBeta + 3, idxBeta + 10), "#90ee90", "h-b");
    assert.equal(getCachedTextIndex(env.root), cached, "nested overlap preserves warm cache");
    assertIndexesIdentical(cached, createTextIndex(env.root), "after h-b (nested)");

    highlightRange(rangeForIndices(env.document, cached, idxEpsilon, idxTheta + 5), "#fbbc04", "h-cross");
    assert.equal(getCachedTextIndex(env.root), cached, "cross-paragraph highlight preserves warm cache");
    assertIndexesIdentical(cached, createTextIndex(env.root), "after h-cross (synthetic block break)");

    // 2. Simulate full resize commit cycle (remove -> getRange from patched cache -> re-wrap)
    const resizedAnchor = createTextAnchor(
      env.root,
      rangeForIndices(env.document, cached, idxBeta - 2, idxBeta + 18),
      cached,
    );
    assert.ok(resizedAnchor);
    removeHighlight(env.root, "h-a");
    assert.equal(getCachedTextIndex(env.root), cached, "removeHighlight preserves warm cache");
    assertIndexesIdentical(cached, createTextIndex(env.root), "after removing h-a");

    const rebuilt = getRange(env.root, resizedAnchor, getCachedTextIndex(env.root));
    highlightRange(rebuilt.range, "#87ceeb", "h-a");
    assert.equal(getCachedTextIndex(env.root), cached, "re-highlighting resized range preserves warm cache");
    assertIndexesIdentical(cached, createTextIndex(env.root), "after resize re-wrap");

    // 3. Remove all remaining highlights and confirm text nodes merged cleanly back
    removeHighlight(env.root, "h-b");
    assertIndexesIdentical(cached, createTextIndex(env.root), "after removing h-b");
    removeHighlight(env.root, "h-cross");
    assertIndexesIdentical(cached, createTextIndex(env.root), "after removing h-cross");
    removeHighlight(env.root, "h-a");
    assert.equal(getCachedTextIndex(env.root), cached, "cache stays warm through full cleanup");
    assertIndexesIdentical(cached, createTextIndex(env.root), "after removing all highlights");
  } finally {
    env.cleanup();
  }
});

test("getCachedTextIndex invalidates synchronously on external DOM/text/visibility edits but ignores highlight styling updates", () => {
  const env = mountDom(`<!DOCTYPE html>
    <html><body>
      <p id="p1">First paragraph text.</p>
      <p id="p2">Second paragraph text.</p>
    </body></html>`);

  try {
    const first = getCachedTextIndex(env.root);
    const r = rangeForIndices(env.document, first, 0, 5);
    highlightRange(r, "#87ceeb", "h-style");

    // Mutating highlight span styles or resizing data attribute must NOT evict cache
    const span = env.document.querySelector<HTMLSpanElement>('span.highlighted-text[data-highlight-id="h-style"]')!;
    span.style.backgroundColor = "#ff6b6b";
    setHighlightResizingState(env.document, "h-style", true);
    setHighlightResizingState(env.document, "h-style", false);
    assert.equal(getCachedTextIndex(env.root), first, "Highlight color/resizing attr tweaks keep cache hot");

    // Synchronous external characterData edit invalidates immediately before microtask
    const p2Text = env.document.getElementById("p2")!.firstChild as Text;
    p2Text.nodeValue = "Updated second paragraph.";
    const afterTextEdit = getCachedTextIndex(env.root);
    assert.notEqual(afterTextEdit, first, "External text edit invalidates cache synchronously");
    assert.ok(afterTextEdit.text.includes("Updated second paragraph."));

    // Synchronous external visibility change invalidates immediately
    env.document.getElementById("p2")!.setAttribute("hidden", "");
    const afterHide = getCachedTextIndex(env.root);
    assert.notEqual(afterHide, afterTextEdit, "External hidden attribute invalidates cache synchronously");
    assert.ok(!afterHide.text.includes("Updated second paragraph."));

    // Explicit invalidation forces rebuild
    invalidateTextIndex(env.root);
    const afterExplicit = getCachedTextIndex(env.root);
    assert.notEqual(afterExplicit, afterHide);
  } finally {
    env.cleanup();
  }
});

test("live resize preview uses CSS.highlights without mutating Text nodes or invalidating TextIndex", () => {
  const env = mountDom(`<!DOCTYPE html>
    <html><head></head><body>
      <p id="p1">Resize preview should not split text nodes during drag.</p>
    </body></html>`);

  try {
    const cached = getCachedTextIndex(env.root);
    const p1 = env.document.getElementById("p1")!;
    const originalTextNode = p1.firstChild as Text;
    const range = env.document.createRange();
    range.setStart(originalTextNode, 0);
    range.setEnd(originalTextNode, 14);

    // Without CSS.highlights support -> graceful false return
    assert.equal(setResizePreviewHighlight(env.document, range, "#87ceeb"), false);

    // Mock CSS.highlights + Highlight constructor on iframe window
    const registered = new Map<string, unknown>();
    class MockHighlight {
      readonly ranges: AbstractRange[];
      constructor(...ranges: AbstractRange[]) {
        this.ranges = ranges;
      }
    }
    Object.assign(env.window, {
      CSS: {
        highlights: {
          set: (name: string, value: unknown) => registered.set(name, value),
          delete: (name: string) => registered.delete(name),
        },
      },
      Highlight: MockHighlight,
    });

    assert.equal(setResizePreviewHighlight(env.document, range, "#87ceeb"), true);
    assert.ok(registered.has(RESIZE_PREVIEW_HIGHLIGHT_NAME));
    const styleEl = env.document.getElementById(RESIZE_PREVIEW_STYLE_ID);
    assert.ok(styleEl?.textContent?.includes("#87ceeb"));
    assert.equal(p1.childNodes.length, 1, "No span/text splitting occurred during preview");
    assert.equal(getCachedTextIndex(env.root), cached, "Preview leaves TextIndex cache untouched");

    // Updating the range on subsequent selectionchange updates in O(1) without duplicating style tag
    const expanded = env.document.createRange();
    expanded.setStart(originalTextNode, 0);
    expanded.setEnd(originalTextNode, 30);
    assert.equal(setResizePreviewHighlight(env.document, expanded, "#87ceeb"), true);
    assert.equal(env.document.querySelectorAll(`#${RESIZE_PREVIEW_STYLE_ID}`).length, 1);

    clearResizePreviewHighlight(env.document);
    assert.equal(registered.has(RESIZE_PREVIEW_HIGHLIGHT_NAME), false);
  } finally {
    env.cleanup();
  }
});

test("SEP real formula-heavy fixture: highlightAnnotations warms cache and preserves exact TextIndex across repeated edits", () => {
  const rawHtml = gunzipSync(
    readFileSync(resolve("tests/fixtures/sep-computational-complexity.html.gz")),
  ).toString("utf8");
  const $ = cheerio.load(rawHtml);
  const ps = $("#main-text p").toArray();
  const slice = `<!DOCTYPE html><html><body><div id="main-text">${$.html(ps[13])}\n${$.html(ps[14])}\n${$.html(ps[62])}</div></body></html>`;
  const env = mountDom(slice);

  try {
    const initial = getCachedTextIndex(env.root);
    const start1 = initial.text.indexOf("There are thus natural numbers");
    const start2 = initial.text.indexOf("Turing machine");
    assert.ok(start1 >= 0 && start2 >= 0);

    const a1 = createTextAnchor(env.root, rangeForIndices(env.document, initial, start1, start1 + 60), initial)!;
    const a2 = createTextAnchor(env.root, rangeForIndices(env.document, initial, start2, start2 + 40), initial)!;
    const reloaded = [a1, a2].map((anchor, idx) =>
      annotationFromRow({
        id: `sep-cache-${idx}`,
        values: {
          page: "p",
          exact: anchor.exact,
          prefix: anchor.prefix,
          suffix: anchor.suffix,
          html: "",
          color: "#87ceeb",
          comment: "",
          createdAt: "2027-01-01T00:00:00.000Z",
          updatedAt: "2027-01-01T00:00:00.000Z",
        },
      }),
    );

    const result = highlightAnnotations(reloaded, env.root, { logFailures: false });
    assert.equal(result.matched.length, 2);
    assert.equal(getCachedTextIndex(env.root), initial, "Batch highlightAnnotations keeps cache warm");
    assertIndexesIdentical(initial, createTextIndex(env.root), "SEP after batch highlightAnnotations");

    // Remove and re-wrap one highlight in-place
    removeHighlight(env.root, "sep-cache-0");
    assert.equal(getCachedTextIndex(env.root), initial, "SEP removeHighlight keeps cache warm");
    assertIndexesIdentical(initial, createTextIndex(env.root), "SEP after removeHighlight");
  } finally {
    env.cleanup();
  }
});
