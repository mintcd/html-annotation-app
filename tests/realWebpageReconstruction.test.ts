import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import * as cheerio from 'cheerio';
import { JSDOM } from 'jsdom';
import {
  findTextAnchorMatch,
  normalizeAnchorText,
} from '../src/core/annotation/model/index.ts';
import { annotationFromRow } from '../src/core/domain/records.ts';
import {
  applyAnnotationHighlights,
  createTextAnchor,
  createTextIndex,
  findBestContentNode,
  removeHighlights,
} from '../src/browser/index.ts';

const FIXTURE_PATH = resolve('tests/fixtures/sep-computational-complexity.html.gz');
const FIXTURE_URL = 'https://plato.stanford.edu/entries/computational-complexity/';

const RAW_SEP_HTML = gunzipSync(readFileSync(FIXTURE_PATH)).toString('utf8');
const $SEP = cheerio.load(RAW_SEP_HTML);

const SEP_HEAD_STYLES = $SEP('head style')
  .toArray()
  .map((el) => $SEP.html(el))
  .join('\n');

const SEP_MAIN_PS = $SEP('#main-text p').toArray();
const SEP_H1 = $SEP.html($SEP('#aueditable > h1').first());
const SEP_PUBINFO = $SEP.html($SEP('#pubinfo'));
const SEP_PREAMBLE = $SEP.html($SEP('#preamble'));
const SEP_TOC = $SEP.html($SEP('#toc'));

// Real paragraphs selected from the live post-MathJax SEP entry:
// - p13 ends directly with `<sup>[5]</sup>` right before p14 (`\sqrt{x}` paragraph)
// - p50 ends directly with `<sup>[9]</sup>` right before p51 (real typo "groundwork for has come to be known")
// - p62 has 30 inline MathJax formulae; p125 has 31 inline MathJax formulae
const SEP_P13 = $SEP.html(SEP_MAIN_PS[13]);
const SEP_P14 = $SEP.html(SEP_MAIN_PS[14]);
const SEP_P50 = $SEP.html(SEP_MAIN_PS[50]);
const SEP_P51 = $SEP.html(SEP_MAIN_PS[51]);
const SEP_P62 = $SEP.html(SEP_MAIN_PS[62]);
const SEP_P125 = $SEP.html(SEP_MAIN_PS[125]);

const SEP_MATH_HEADING = $SEP.html(
  $SEP('#main-text h2, #main-text h3, #main-text h4')
    .toArray()
    .find((el) => $SEP(el).find('.MathJax').length > 0)!,
);

const SEP_DISPLAY_MATH_LIST = $SEP.html(
  $SEP('#main-text li:has(.MathJax_Display)').first().parent(),
);

const SEP_LOGIC_TABLES = $SEP('#main-text table')
  .toArray()
  .slice(0, 3)
  .map((el) => $SEP.html(el))
  .join('\n');

const SEP_BIB_CC = $SEP('#bibliography li')
  .toArray()
  .filter((el) => $SEP(el).text().includes('Computational Complexity'))
  .slice(0, 4)
  .map((el) => $SEP.html(el))
  .join('\n');

function wrapSepDocument(bodyInnerHtml: string, includeHeadStyles = true): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Computational Complexity Theory (Stanford Encyclopedia of Philosophy)</title>
  ${includeHeadStyles ? SEP_HEAD_STYLES : ''}
</head>
<body>
  <div id="container">
    <div id="content">
      <div id="article">
        <div id="article-content">
          <div id="aueditable">${bodyInnerHtml}</div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

// Note: `${SEP_H1}${SEP_PUBINFO}` intentionally preserves the exact zero-whitespace
// boundary from the live SEP HTML (`</h1><div id="pubinfo">`).
const BASE_SLICE_HTML = wrapSepDocument(
  `${SEP_H1}${SEP_PUBINFO}${SEP_PREAMBLE}${SEP_TOC}<div id="main-text">${SEP_P13}\n${SEP_P14}\n${SEP_P50}\n${SEP_P51}\n${SEP_MATH_HEADING}</div><div id="bibliography"><h2>Bibliography</h2><ul>${SEP_BIB_CC}</ul></div>`,
);

type DomEnv = {
  dom: JSDOM;
  window: JSDOM['window'];
  document: Document;
  root: HTMLElement;
  cleanup: () => void;
};

function mountHtml(html: string = BASE_SLICE_HTML): DomEnv {
  const dom = new JSDOM(html, { url: FIXTURE_URL });
  const { window } = dom;

  // jsdom throws inside getComputedStyle() on MathML namespace elements because
  // it does not attach `.style` to MathMLElement. Keep full real CSS resolution
  // for all HTML elements while avoiding jsdom's MathML crash.
  const originalGetComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
    if (
      el
      && el.namespaceURI
      && el.namespaceURI !== 'http://www.w3.org/1999/xhtml'
      && !('style' in el)
    ) {
      return { display: 'inline', visibility: 'visible' } as CSSStyleDeclaration;
    }
    return originalGetComputedStyle(el, pseudo);
  }) as typeof window.getComputedStyle;

  const previousGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    NodeFilter: globalThis.NodeFilter,
    Range: globalThis.Range,
    getComputedStyle: globalThis.getComputedStyle,
  };

  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    NodeFilter: window.NodeFilter,
    Range: window.Range,
    getComputedStyle: window.getComputedStyle.bind(window),
  });

  const root = findBestContentNode(window.document.body);
  return {
    dom,
    window,
    document: window.document,
    root,
    cleanup: () => {
      Object.assign(globalThis, previousGlobals);
      dom.window.close();
    },
  };
}

/**
 * Simulate saving an annotation to IndexedDB/D1 and reloading it on a fresh
 * session (`annotationFromRow` discards runtime `start`/`end` and resets `start: 0`).
 */
function dehydrateForReload(id: string, anchor: TextAnchor, color = '#87ceeb'): Annotation {
  return annotationFromRow({
    id,
    values: {
      page: 'page-sep-cc',
      exact: anchor.exact,
      prefix: anchor.prefix,
      suffix: anchor.suffix,
      html: '',
      color,
      comment: '',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
  });
}

function rangeForSubstring(
  doc: Document,
  index: ReturnType<typeof createTextIndex>,
  startIdx: number,
  endIdx: number,
): Range {
  const first = index.characters[startIdx];
  const last = index.characters[endIdx - 1];
  assert.ok(first && last, `Range indices [${startIdx}, ${endIdx}) out of bounds`);
  const range = doc.createRange();
  range.setStart(first.startNode, first.startOffset);
  range.setEnd(last.endNode, last.endOffset);
  return range;
}

function findTextNodeContaining(root: Element, needle: string): Text {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.nodeValue?.includes(needle)) return node;
  }
  throw new Error(`Text node containing "${needle}" not found`);
}

function highlightedTextForId(root: HTMLElement, id: string): string {
  const spans = Array.from(
    root.querySelectorAll<HTMLSpanElement>(`span.highlighted-text[data-highlight-id="${id}"]`),
  );
  const seen = new Set<Text>();
  const parts: string[] = [];
  for (const span of spans) {
    const walker = root.ownerDocument.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (node.parentElement?.closest('script, style, .MathJax_Preview, .MJX_Assistive_MathML')) {
        continue;
      }
      if (!seen.has(node)) {
        seen.add(node);
        parts.push(node.nodeValue ?? '');
      }
    }
  }
  return normalizeAnchorText(parts.join(''));
}

// ============================================================================
// 1. Anchor Capture & Reload Reconstruction Bugs
// ============================================================================

test('SEP real page: reloaded quote matching offset 0 must not teleport to <h1>', () => {
  const env = mountHtml();
  try {
    const bib = env.document.getElementById('bibliography');
    assert.ok(bib);
    const targetNode = findTextNodeContaining(bib, 'Computational Complexity');
    const offset = targetNode.nodeValue!.indexOf('Computational Complexity');
    const range = env.document.createRange();
    range.setStart(targetNode, offset);
    range.setEnd(targetNode, offset + 'Computational Complexity'.length);

    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);
    assert.equal(anchor.exact, 'Computational Complexity');
    assert.ok(anchor.prefix.length > 0, 'bibliography occurrence has non-empty prefix');

    const reloaded = dehydrateForReload('ann-bib-cc', anchor);
    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });

    assert.equal(result.matched.length, 1);
    const spans = env.root.querySelectorAll('span.highlighted-text[data-highlight-id="ann-bib-cc"]');
    assert.ok(spans.length > 0);
    assert.ok(
      bib.contains(spans[0]),
      `Expected highlight inside #bibliography, but it teleported into <${spans[0].parentElement?.tagName}> ("${spans[0].parentElement?.textContent?.slice(0, 60)}")`,
    );
  } finally {
    env.cleanup();
  }
});

test('SEP real page: selection with leading/trailing spaces on repeated phrase survives reload', () => {
  const html = wrapSepDocument(
    `${SEP_H1}${SEP_PUBINFO}<div id="main-text">${SEP_P14}\n${SEP_P62}\n${SEP_P51}</div>`,
  );
  const env = mountHtml(html);
  try {
    const index = createTextIndex(env.root);
    const needle = 'natural numbers';
    const first = index.text.indexOf(needle);
    assert.ok(first > 0);
    // Duplicate paragraph 14's repeated phrase or pick repeated "Turing machine" across p62 + p51.
    const repeated = 'Turing machine';
    const positions: number[] = [];
    for (let p = index.text.indexOf(repeated); p !== -1; p = index.text.indexOf(repeated, p + 1)) {
      positions.push(p);
    }
    assert.ok(positions.length >= 2, 'Expected repeated "Turing machine"');

    // Simulate double-click / slight drag overshoot capturing surrounding spaces: " Turing machine "
    const target = positions[1];
    const range = rangeForSubstring(env.document, index, target - 1, target + repeated.length + 1);
    const anchor = createTextAnchor(env.root, range, index);
    assert.ok(anchor);

    const reloaded = dehydrateForReload('ann-ws-tm', anchor);
    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });

    assert.equal(
      result.failed.length,
      0,
      `Whitespace-padded selection (${JSON.stringify(anchor.exact)}) failed to reconstruct: ${result.failed[0]?.error}`,
    );
    assert.equal(result.matched.length, 1);
  } finally {
    env.cleanup();
  }
});

test('SEP real page: truly tied identical repeated occurrences must be rejected after reload (start: 0)', () => {
  const html = wrapSepDocument(`<div id="main-text">${SEP_LOGIC_TABLES}</div>`);
  const env = mountHtml(html);
  try {
    const index = createTextIndex(env.root);
    const needle = 'VALIDITY';
    const positions: number[] = [];
    for (let pos = index.text.indexOf(needle); pos !== -1; pos = index.text.indexOf(needle, pos + 1)) {
      positions.push(pos);
    }
    assert.ok(positions.length >= 2, 'Expected multiple VALIDITY table headers in SEP tables');

    const tiedAnchor = dehydrateForReload('ann-tied', {
      version: 1,
      start: 0,
      end: needle.length,
      exact: needle,
      prefix: 'Logic SATISFIABILITY ',
      suffix: ' MODEL CHECKING',
    }).position;

    const match = findTextAnchorMatch(index.text, needle, tiedAnchor);
    assert.equal(
      match,
      null,
      `Expected null on exact context tie after reload (start=0), but silently picked offset ${match}`,
    );
  } finally {
    env.cleanup();
  }
});

test('SEP real page: clean reload without page changes should not emit spurious anchorRepairs', () => {
  const env = mountHtml();
  try {
    const mainText = env.document.getElementById('main-text')!;
    const targetNode = findTextNodeContaining(mainText, 'Cobham');
    const range = env.document.createRange();
    range.setStart(targetNode, 0);
    range.setEnd(targetNode, Math.min(40, targetNode.nodeValue!.length));

    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);
    const reloaded = dehydrateForReload('ann-clean-reload', anchor);
    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });

    assert.equal(result.matched.length, 1);
    assert.equal(
      result.anchorRepairs.length,
      0,
      `Unchanged exact/prefix/suffix emitted ${result.anchorRepairs.length} spurious anchorRepair(s) because runtime start reloaded as 0`,
    );
  } finally {
    env.cleanup();
  }
});

// ============================================================================
// 2. Block Boundaries, Context Drift & Minor Source Edits
// ============================================================================

test('SEP real page: adjacent block boundaries (<h1> + #pubinfo) must not glue words together', () => {
  const env = mountHtml();
  try {
    const index = createTextIndex(env.root);
    assert.ok(
      !index.text.includes('TheoryFirst'),
      `Block boundary glued <h1> and #pubinfo into "${index.text.slice(0, 60)}"`,
    );
  } finally {
    env.cleanup();
  }
});

test('SEP real page: minifying/reformatting inter-paragraph HTML whitespace must not break reconstruction', () => {
  const env = mountHtml();
  try {
    const mainText = env.document.getElementById('main-text')!;
    const [p13, p14] = Array.from(mainText.querySelectorAll('p'));
    assert.ok(p13 && p14);

    const endTextA = findTextNodeContaining(p13, 'estimated age of the universe');
    const startTextB = findTextNodeContaining(p14, 'There are thus natural numbers');
    const range = env.document.createRange();
    range.setStart(endTextA, endTextA.nodeValue!.indexOf('estimated age'));
    range.setEnd(startTextB, startTextB.nodeValue!.indexOf('There are thus') + 'There are thus'.length);

    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);
    const reloaded = dehydrateForReload('ann-block-ws', anchor);

    // Strip raw inter-element whitespace node between </p> and <p> (visually identical HTML).
    let sibling = p13.nextSibling;
    while (sibling && sibling !== p14) {
      const next = sibling.nextSibling;
      if (sibling.nodeType === Node.TEXT_NODE && !sibling.nodeValue?.trim()) {
        sibling.parentNode?.removeChild(sibling);
      }
      sibling = next;
    }

    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });
    assert.equal(
      result.matched.length,
      1,
      `Cross-paragraph anchor broke after stripping insignificant inter-tag whitespace: ${result.failed[0]?.error}`,
    );
  } finally {
    env.cleanup();
  }
});

test('SEP real page: 1-character edit immediately adjacent to a repeated phrase should still relocate', () => {
  const html = wrapSepDocument(
    `${SEP_H1}${SEP_PUBINFO}<div id="main-text">${SEP_P14}\n${SEP_P51}\n${SEP_P62}</div>`,
  );
  const env = mountHtml(html);
  try {
    const index = createTextIndex(env.root);
    const needle = 'Turing machine';
    const occurrences: number[] = [];
    for (let pos = index.text.indexOf(needle); pos !== -1; pos = index.text.indexOf(needle, pos + 1)) {
      occurrences.push(pos);
    }
    assert.ok(occurrences.length >= 2, 'Expected repeated "Turing machine"');

    const targetStart = occurrences[1];
    const range = rangeForSubstring(env.document, index, targetStart, targetStart + needle.length);
    const anchor = createTextAnchor(env.root, range, index);
    assert.ok(anchor);
    const reloaded = dehydrateForReload('ann-adj-edit', anchor);

    // Change 1 char right before and right after the phrase (leaving ~46/48 chars matching on each side).
    const beforeChar = index.characters[targetStart - 2];
    const afterChar = index.characters[targetStart + needle.length + 1];
    assert.ok(beforeChar && afterChar);
    const mutateChar = (ch: typeof beforeChar, replacement: string) => {
      const value = ch.startNode.nodeValue!;
      ch.startNode.nodeValue = value.slice(0, ch.startOffset) + replacement + value.slice(ch.endOffset);
    };
    // Mutate in reverse offset order if both chars belong to the same text node.
    mutateChar(afterChar, '!');
    mutateChar(beforeChar, ';');

    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });
    assert.equal(
      result.matched.length,
      1,
      `1-char adjacent punctuation tweak broke repeated-phrase recovery despite ~95% matching context: ${result.failed[0]?.error}`,
    );

    const span = env.root.querySelector('span.highlighted-text[data-highlight-id="ann-adj-edit"]');
    assert.ok(span);
    const updatedIndex = createTextIndex(env.root);
    const spanRange = env.document.createRange();
    spanRange.selectNode(span);
    const landed = createTextAnchor(env.root, spanRange, updatedIndex);
    assert.ok(
      landed && Math.abs(landed.start - targetStart) <= 2,
      `1-char adjacent edit caused silent mis-anchoring! Expected offset ~${targetStart} ("non-deterministic Turing machine"), but jumped to offset ${landed?.start} ("${updatedIndex.text.slice(Math.max(0, (landed?.start ?? 0) - 25), (landed?.end ?? 0) + 15)}")`,
    );
  } finally {
    env.cleanup();
  }
});

test('SEP real page: minor 1-word editorial typo fix inside a long quote (resilience probe)', () => {
  const env = mountHtml();
  try {
    const mainText = env.document.getElementById('main-text')!;
    // Actual live SEP typo: "groundwork for has come to be known"
    const typoNode = findTextNodeContaining(mainText, 'groundwork for has come to be known');
    const typoP = typoNode.parentElement!.closest('p')!;
    const range = env.document.createRange();
    range.selectNodeContents(typoP);

    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor && anchor.exact.length > 80);
    const reloaded = dehydrateForReload('ann-typo-fix', anchor);

    // Simulate SEP editor fixing the missing word "what".
    typoNode.nodeValue = typoNode.nodeValue!.replace(
      'groundwork for has come to be known',
      'groundwork for what has come to be known',
    );

    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });
    assert.equal(
      result.matched.length,
      1,
      `Minor 1-word edit inside a ${anchor.exact.length}-char highlight caused total loss: ${result.failed[0]?.error}`,
    );
  } finally {
    env.cleanup();
  }
});

// ============================================================================
// 3. DOM Wrapping Integrity on Real SEP Markup (Footnotes, Tables, Math, Overlaps)
// ============================================================================

test('SEP real page: cross-paragraph highlight across trailing <sup>[5]</sup> must highlight BOTH paragraphs', () => {
  const env = mountHtml();
  try {
    const mainText = env.document.getElementById('main-text')!;
    const [p13, p14] = Array.from(mainText.querySelectorAll('p'));
    assert.equal(p13.lastChild?.nodeName, 'SUP', 'p13 must end directly with <sup>[5]</sup>');

    const startNode = findTextNodeContaining(p13, 'estimated age of the universe');
    const endNode = findTextNodeContaining(p14, 'There are thus natural numbers');
    const range = env.document.createRange();
    range.setStart(startNode, startNode.nodeValue!.indexOf('estimated age'));
    range.setEnd(endNode, endNode.nodeValue!.indexOf('natural numbers') + 'natural numbers'.length);

    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);
    const reloaded = dehydrateForReload('ann-sup-tail', anchor);
    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });

    assert.equal(result.matched.length, 1);
    const p13Spans = p13.querySelectorAll('span.highlighted-text[data-highlight-id="ann-sup-tail"]');
    const p14Spans = p14.querySelectorAll('span.highlighted-text[data-highlight-id="ann-sup-tail"]');
    assert.ok(p13Spans.length > 0, 'First paragraph should be highlighted');
    assert.ok(
      p14Spans.length > 0,
      'Second paragraph was silently dropped after trailing <sup>[5]</sup>!',
    );
  } finally {
    env.cleanup();
  }
});

test('SEP real page: multi-row highlight across formula-heavy table must keep valid table DOM and never wrap <script>', () => {
  const html = wrapSepDocument(`<div id="main-text">${SEP_LOGIC_TABLES}</div>`);
  const env = mountHtml(html);
  try {
    const table = env.document.querySelector('#main-text table');
    assert.ok(table);
    const rows = table.querySelectorAll('tr');
    assert.ok(rows.length >= 4);

    const startNode = findTextNodeContaining(rows[1], 'full propositional');
    const endNode = findTextNodeContaining(rows[3], 'Horn clauses');
    const range = env.document.createRange();
    range.setStart(startNode, 0);
    range.setEnd(endNode, endNode.nodeValue!.length);

    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);
    const reloaded = dehydrateForReload('ann-table', anchor);
    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });

    assert.equal(result.matched.length, 1);

    const invalidTableChildren = table.querySelectorAll(
      'table > span.highlighted-text, thead > span.highlighted-text, tbody > span.highlighted-text, tfoot > span.highlighted-text, tr > span.highlighted-text',
    );
    assert.equal(
      invalidTableChildren.length,
      0,
      `Found ${invalidTableChildren.length} invalid <span class="highlighted-text"> directly inside table/tbody/tr!`,
    );

    const wrappedScripts = table.querySelectorAll('span.highlighted-text script');
    assert.equal(
      wrappedScripts.length,
      0,
      `Found ${wrappedScripts.length} <script> elements wrapped inside highlight spans!`,
    );
  } finally {
    env.cleanup();
  }
});

test('SEP real page: dense 31-formula paragraph round-trips cleanly without wrapping <script type="math/tex">', () => {
  const html = wrapSepDocument(`<div id="main-text">${SEP_P125}</div>`);
  const env = mountHtml(html);
  try {
    const denseP = env.document.querySelector<HTMLElement>('#main-text p')!;
    assert.ok(denseP.querySelectorAll('.MathJax').length >= 30);

    const beforeText = createTextIndex(denseP).text;
    const range = env.document.createRange();
    range.selectNodeContents(denseP);

    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);
    assert.ok(!anchor.exact.includes('\\text{'), 'TeX script source must not leak into exact quote');

    const reloaded = dehydrateForReload('ann-dense-math', anchor);
    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });
    assert.equal(result.matched.length, 1);

    const wrappedScripts = denseP.querySelectorAll('span.highlighted-text script');
    assert.equal(
      wrappedScripts.length,
      0,
      `Wrapped ${wrappedScripts.length} <script type="math/tex"> nodes inside highlight spans!`,
    );

    removeHighlights(env.root, 'ann-dense-math');
    assert.equal(createTextIndex(denseP).text, beforeText, 'removeHighlights must preserve exact indexed text');
  } finally {
    env.cleanup();
  }
});

test('SEP real page: display equation inside <li> round-trips cleanly without wrapping <script>', () => {
  const html = wrapSepDocument(`<div id="main-text">${SEP_DISPLAY_MATH_LIST}</div>`);
  const env = mountHtml(html);
  try {
    const displayLi = env.document.querySelector('#main-text li:has(.MathJax_Display)');
    assert.ok(displayLi);

    const range = env.document.createRange();
    range.selectNodeContents(displayLi);
    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);
    const reloaded = dehydrateForReload('ann-display-li', anchor);
    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });

    assert.equal(result.matched.length, 1);
    const wrappedScripts = displayLi.querySelectorAll('span.highlighted-text script');
    assert.equal(
      wrappedScripts.length,
      0,
      `Wrapped ${wrappedScripts.length} <script> elements inside display-math <li> highlight`,
    );
  } finally {
    env.cleanup();
  }
});

test('SEP real page: duplicated formula heading resolves inside #main-text rather than #toc', () => {
  const env = mountHtml();
  try {
    const heading = env.document.querySelector('#main-text h2, #main-text h3, #main-text h4')!;
    const range = env.document.createRange();
    range.selectNodeContents(heading);
    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);

    const reloaded = dehydrateForReload('ann-math-heading', anchor);
    const result = applyAnnotationHighlights([reloaded], env.root, { logFailures: false });
    assert.equal(result.matched.length, 1);

    const span = env.root.querySelector('span.highlighted-text[data-highlight-id="ann-math-heading"]');
    assert.ok(span && heading.contains(span), 'Expected heading highlight inside #main-text, not #toc');
  } finally {
    env.cleanup();
  }
});

test('SEP real page: batch overlapping and nested highlights across paragraphs all cover full text and survive single removal', () => {
  const env = mountHtml();
  try {
    const index = createTextIndex(env.root);
    const p14Start = index.text.indexOf('There are thus natural numbers');
    assert.ok(p14Start >= 0);

    const specs = [
      { id: 'ov-a', start: p14Start, end: p14Start + 140 },
      { id: 'ov-b', start: p14Start + 50, end: p14Start + 210 },
      { id: 'ov-c', start: p14Start + 70, end: p14Start + 120 }, // nested inside A ∩ B
      { id: 'ov-d', start: p14Start, end: p14Start + 60 },       // shares start with A
    ];

    const anchors = specs.map(({ id, start, end }) => {
      const r = rangeForSubstring(env.document, index, start, end);
      const a = createTextAnchor(env.root, r, index);
      assert.ok(a, `Failed to capture ${id}`);
      return dehydrateForReload(id, a);
    });

    // Also add an annotation ending at the end of p14, plus one crossing from p14 into p50.
    const p14EndText = 'algorithms we wish.';
    const p14EndIdx = index.text.indexOf(p14EndText) + p14EndText.length;
    assert.ok(p14EndIdx > p14Start);

    const tailRange = rangeForSubstring(env.document, index, p14EndIdx - 45, p14EndIdx);
    const crossRange = rangeForSubstring(env.document, index, p14EndIdx - 60, p14EndIdx + 60);
    const tailAnn = dehydrateForReload('ov-tail', createTextAnchor(env.root, tailRange, index)!);
    const crossAnn = dehydrateForReload('ov-cross', createTextAnchor(env.root, crossRange, index)!);

    const all = [...anchors, tailAnn, crossAnn];
    const result = applyAnnotationHighlights(all, env.root, { logFailures: false });

    assert.equal(result.failed.length, 0, `Batch overlap had failures: ${result.failed.map((f) => f.error)}`);
    assert.equal(result.matched.length, all.length);

    for (const ann of all) {
      const actual = highlightedTextForId(env.root, ann.id);
      assert.equal(
        actual,
        normalizeAnchorText(ann.position.exact),
        `Highlight ${ann.id} rendered truncated/wrong text.\nExpected: ${JSON.stringify(normalizeAnchorText(ann.position.exact))}\nActual:   ${JSON.stringify(actual)}`,
      );
    }

    // Remove one overlapping highlight and verify remaining highlights stay intact.
    removeHighlights(env.root, 'ov-b');
    assert.equal(highlightedTextForId(env.root, 'ov-a'), normalizeAnchorText(anchors[0].position.exact));
    assert.equal(highlightedTextForId(env.root, 'ov-c'), normalizeAnchorText(anchors[2].position.exact));
  } finally {
    env.cleanup();
  }
});

// ============================================================================
// 4. Root Selection & Dynamic Layout Hazards
// ============================================================================

test('findBestContentNode must never select a <script> payload as content root on an SPA shell', () => {
  const spaHtml = `<!DOCTYPE html>
<html>
<body>
  <div id="root"><p>Loading article...</p></div>
  <script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ payload: 'x'.repeat(20_000) })}</script>
</body>
</html>`;
  const env = mountHtml(spaHtml);
  try {
    assert.notEqual(
      env.root.tagName.toLowerCase(),
      'script',
      'findBestContentNode descended into <script id="__NEXT_DATA__"> as the document root!',
    );
    const index = createTextIndex(env.root);
    assert.equal(index.text, 'Loading article...');
  } finally {
    env.cleanup();
  }
});

test('SEP real page: annotation in #preamble must survive if #bibliography is absent/collapsed (root drift)', () => {
  // Match real SEP size ratios: #main-text ~83% of #aueditable with bibliography, ~97% without it.
  const paddedMain = `<p>${'Complexity prose. '.repeat(2000)}</p>`;
  const paddedBib = `<p>${'Bibliography entry. '.repeat(400)}</p>`;
  const ratioHtml = wrapSepDocument(
    `${SEP_H1}${SEP_PUBINFO}${SEP_PREAMBLE}<div id="main-text">${paddedMain}</div><div id="bibliography">${paddedBib}</div>`,
    false,
  );
  const env = mountHtml(ratioHtml);
  try {
    const preamble = env.document.getElementById('preamble')!;
    const firstP = preamble.querySelector('p')!;
    const range = env.document.createRange();
    range.selectNodeContents(firstP);
    const anchor = createTextAnchor(env.root, range);
    assert.ok(anchor);
    const reloaded = dehydrateForReload('ann-preamble', anchor);

    // Removing #bibliography pushes #main-text over the 90% threshold of #aueditable.
    env.document.getElementById('bibliography')?.remove();
    const newRoot = findBestContentNode(env.document.body);
    const result = applyAnnotationHighlights([reloaded], newRoot, { logFailures: false });

    assert.equal(
      result.matched.length,
      1,
      `#preamble annotation became unmatchable because root drifted from #${env.root.id} to #${newRoot.id}`,
    );
  } finally {
    env.cleanup();
  }
});
