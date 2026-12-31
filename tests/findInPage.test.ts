import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  createFindInPageHighlighter,
  FIND_ACTIVE_HIGHLIGHT_NAME,
  FIND_FALLBACK_ACTIVE_ATTR,
  FIND_MATCH_HIGHLIGHT_NAME,
  FIND_STYLE_ID,
  findMatchesInDocument,
} from "../src/plugins/find-in-page/dom.ts";
import { findTextMatches, normalizeFindQuery } from "../src/plugins/find-in-page/search.ts";

test("findTextMatches supports matchCase, wholeWord, Unicode boundaries, and special characters", () => {
  const sample = "Cat, cat, concatenate, cat-like, bar_cat, CATS, café, cafés, C++ and MyC++.";

  // Default: case-insensitive substring match
  const insensitive = findTextMatches(sample, "cat", { matchCase: false, wholeWord: false });
  assert.deepEqual(
    insensitive.matches.map((m) => sample.slice(m.start, m.end)),
    ["Cat", "cat", "cat", "cat", "cat", "CAT"],
  );

  // Match case only
  const caseSensitive = findTextMatches(sample, "Cat", { matchCase: true, wholeWord: false });
  assert.deepEqual(
    caseSensitive.matches.map((m) => sample.slice(m.start, m.end)),
    ["Cat"],
  );

  // Whole word only (case-insensitive): matches "Cat", "cat", "cat" in "cat-like", excludes concatenate/bar_cat/CATS
  const wholeWord = findTextMatches(sample, "cat", { matchCase: false, wholeWord: true });
  assert.deepEqual(
    wholeWord.matches.map((m) => ({
      text: sample.slice(m.start, m.end),
      start: m.start,
    })),
    [
      { text: "Cat", start: 0 },
      { text: "cat", start: 5 },
      { text: "cat", start: 23 },
    ],
  );

  // Match case + Whole word
  const both = findTextMatches(sample, "cat", { matchCase: true, wholeWord: true });
  assert.deepEqual(
    both.matches.map((m) => m.start),
    [5, 23],
  );

  // Unicode whole-word boundaries: "café" matches "café" but not "cafés"
  const unicode = findTextMatches(sample, "café", { matchCase: false, wholeWord: true });
  assert.equal(unicode.matches.length, 1);
  assert.equal(sample.slice(unicode.matches[0].start, unicode.matches[0].end), "café");

  // Regex metacharacters & symbol endings: "C++" matches standalone "C++" but not "MyC++"
  const cpp = findTextMatches(sample, "C++", { matchCase: true, wholeWord: true });
  assert.equal(cpp.matches.length, 1);
  assert.equal(sample.slice(cpp.matches[0].start, cpp.matches[0].end), "C++");

  // Whitespace-only query yields no matches, while internal whitespace folds cleanly.
  assert.equal(normalizeFindQuery("   \t\n  "), "");
  assert.equal(findTextMatches(sample, "   ", { matchCase: false, wholeWord: false }).matches.length, 0);
  const folded = findTextMatches("hello world", "hello   \n world", { matchCase: false, wholeWord: true });
  assert.equal(folded.matches.length, 1);

  // Truncation cap prevents unbounded match sets.
  const capped = findTextMatches("a a a a a", "a", { matchCase: false, wholeWord: true }, 3);
  assert.equal(capped.matches.length, 3);
  assert.equal(capped.truncated, true);
});

test("findMatchesInDocument searches across inline markup and renders non-invasive highlights", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <article>
      <p>The <span class="highlighted-text" data-highlight-id="h1">axiom</span> holds.</p>
      <p>Another <em>Axiom</em> and axiomatic statement.</p>
      <p style="display: none">Hidden axiom should be ignored.</p>
    </article>
  </body></html>`);
  const doc = dom.window.document;

  const allMatches = findMatchesInDocument(doc, doc.body, "axiom", {
    matchCase: false,
    wholeWord: false,
  });
  assert.deepEqual(
    allMatches.matches.map((m) => m.range.toString()),
    ["axiom", "Axiom", "axiom"],
  );

  const wholeWordMatches = findMatchesInDocument(doc, doc.body, "axiom", {
    matchCase: false,
    wholeWord: true,
  });
  assert.deepEqual(
    wholeWordMatches.matches.map((m) => m.range.toString()),
    ["axiom", "Axiom"],
  );

  const exactMatches = findMatchesInDocument(doc, doc.body, "Axiom", {
    matchCase: true,
    wholeWord: true,
  });
  assert.deepEqual(
    exactMatches.matches.map((m) => m.range.toString()),
    ["Axiom"],
  );

  // Fallback highlighting without CSS Custom Highlight API
  const fallbackHighlighter = createFindInPageHighlighter(doc);
  fallbackHighlighter.render(wholeWordMatches.matches, 1);
  assert.ok(doc.getElementById(FIND_STYLE_ID));
  assert.equal(
    wholeWordMatches.matches[1].anchorElement?.getAttribute(FIND_FALLBACK_ACTIVE_ATTR),
    "true",
  );
  fallbackHighlighter.dispose();
  assert.equal(
    wholeWordMatches.matches[1].anchorElement?.hasAttribute(FIND_FALLBACK_ACTIVE_ATTR),
    false,
  );
  assert.equal(doc.getElementById(FIND_STYLE_ID), null);

  // Custom Highlight API path registers inactive + active highlight groups separately
  const registered = new Map<string, unknown[]>();
  class FakeHighlight {
    ranges: unknown[];
    constructor(...ranges: unknown[]) {
      this.ranges = ranges;
    }
  }
  const win = dom.window as unknown as Record<string, unknown>;
  win.CSS = {
    highlights: {
      set: (name: string, value: FakeHighlight) => registered.set(name, value.ranges),
      delete: (name: string) => registered.delete(name),
    },
  };
  win.Highlight = FakeHighlight;

  const customHighlighter = createFindInPageHighlighter(doc);
  customHighlighter.render(wholeWordMatches.matches, 0);
  assert.equal(registered.get(FIND_ACTIVE_HIGHLIGHT_NAME)?.length, 1);
  assert.equal(registered.get(FIND_MATCH_HIGHLIGHT_NAME)?.length, 1);
  customHighlighter.dispose();
  assert.equal(registered.has(FIND_ACTIVE_HIGHLIGHT_NAME), false);
  assert.equal(registered.has(FIND_MATCH_HIGHLIGHT_NAME), false);
});
