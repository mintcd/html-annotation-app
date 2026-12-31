import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  computeHeadingPath,
  extractDocumentHeadings,
  extractHeadingText,
  findActiveHeadingIndex,
  startTableOfContentsTracker,
  type TocSnapshot,
} from "../src/plugins/table-of-contents/dom.ts";

test("extracts visible headings in document order and strips permalink/edit clutter", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <main>
      <h1 id="intro">Introduction <a class="headerlink" href="#intro">#</a></h1>
      <h2 id="bg">Background <span class="mw-editsection">[edit]</span></h2>
      <h3 style="display: none">Hidden heading</h3>
      <h3 hidden>Attribute hidden</h3>
      <div aria-hidden="true"><h2>Aria hidden</h2></div>
      <h3>C# Basics <a href="#csharp">¶</a></h3>
      <h2 id="intro">Duplicate Id Section</h2>
      <h4>   </h4>
    </main>
  </body></html>`);
  const doc = dom.window.document;

  const { headings, elementsById } = extractDocumentHeadings(doc, doc.body);

  assert.deepEqual(
    headings.map((h) => ({ id: h.id, level: h.level, text: h.text })),
    [
      { id: "intro", level: 1, text: "Introduction" },
      { id: "bg", level: 2, text: "Background" },
      { id: "toc-heading-2", level: 3, text: "C# Basics" },
      { id: "toc-heading-3", level: 2, text: "Duplicate Id Section" },
    ],
  );
  assert.equal(elementsById.size, 4);
  assert.equal(
    extractHeadingText(doc.querySelector("h1")!),
    "Introduction",
  );
});

test("computes nested heading paths including skipped levels", () => {
  const headings = [
    { id: "h1", level: 1, text: "Guide", index: 0 },
    { id: "h2a", level: 2, text: "Setup", index: 1 },
    { id: "h4a", level: 4, text: "Environment", index: 2 },
    { id: "h3a", level: 3, text: "Config", index: 3 },
    { id: "h2b", level: 2, text: "Architecture", index: 4 },
    { id: "h3b", level: 3, text: "Storage", index: 5 },
  ];

  assert.deepEqual(
    computeHeadingPath(headings, 2).map((h) => h.text),
    ["Guide", "Setup", "Environment"],
  );
  assert.deepEqual(
    computeHeadingPath(headings, 3).map((h) => h.text),
    ["Guide", "Setup", "Config"],
  );
  assert.deepEqual(
    computeHeadingPath(headings, 5).map((h) => h.text),
    ["Guide", "Architecture", "Storage"],
  );
  assert.deepEqual(computeHeadingPath([], 0), []);
});

test("picks the active on-screen heading index from viewport top offsets", () => {
  assert.equal(findActiveHeadingIndex([], 96), -1);
  // Before the first heading reaches the top threshold, default to index 0.
  assert.equal(findActiveHeadingIndex([180, 420, 760], 96), 0);
  // Pick the last heading that reached or crossed the threshold.
  assert.equal(findActiveHeadingIndex([-240, 40, 320, 680], 96), 1);
  assert.equal(findActiveHeadingIndex([-600, -200, 96, 250], 96), 2);
  assert.equal(findActiveHeadingIndex([-900, -400, -120, 12], 96), 3);
});

test("tracks active heading path and supports jumping to headings", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <h1 id="top">Book</h1>
    <h2 id="ch1">Chapter 1</h2>
    <h3 id="sec1">Section 1.1</h3>
    <h2 id="ch2">Chapter 2</h2>
  </body></html>`);
  const doc = dom.window.document;

  const mockTops = new Map<string, number>([
    ["top", -300],
    ["ch1", -120],
    ["sec1", 40],
    ["ch2", 520],
  ]);

  for (const el of doc.querySelectorAll("h1, h2, h3")) {
    const id = el.id;
    el.getBoundingClientRect = () =>
      ({
        top: mockTops.get(id) ?? 0,
        left: 0,
        right: 100,
        bottom: (mockTops.get(id) ?? 0) + 24,
        width: 100,
        height: 24,
        x: 0,
        y: mockTops.get(id) ?? 0,
        toJSON: () => ({}),
      }) as DOMRect;
    el.scrollIntoView = () => undefined;
  }

  let latest: TocSnapshot | null = null;
  const tracker = startTableOfContentsTracker(doc, doc.body, (snapshot) => {
    latest = snapshot;
  });

  try {
    assert.ok(latest);
    const initial = latest as TocSnapshot;
    assert.equal(initial.activeHeadingId, "sec1");
    assert.deepEqual(
      initial.headingPath.map((h) => h.text),
      ["Book", "Chapter 1", "Section 1.1"],
    );

    tracker.scrollToHeading("ch2");
    const afterJump = latest as TocSnapshot;
    assert.equal(afterJump.activeHeadingId, "ch2");
    assert.deepEqual(
      afterJump.headingPath.map((h) => h.text),
      ["Book", "Chapter 2"],
    );
  } finally {
    tracker.dispose();
  }
});
