/**
 * Full-page real-Chromium adversarial test suite against the complete 4.5 MB,
 * 1,856-formula Stanford Encyclopedia of Philosophy entry:
 *   https://plato.stanford.edu/entries/computational-complexity/
 *
 * Runs offline against the frozen post-MathJax fixture in
 * `tests/fixtures/sep-computational-complexity.html.gz` using real Blink
 * `Range`, `TreeWalker`, `getComputedStyle`, and `getBoundingClientRect`.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { after, before, describe, test } from 'node:test';
import * as esbuild from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { AnnotationHighlightResult, TextIndex } from '../../src/browser/index.ts';
import type { AnnotationValues, EntityRowLike } from '../../src/core/domain/records.ts';

type InPageAnnoApi = {
  findBestContentNode: (root: HTMLElement, threshold?: number, minTotal?: number) => HTMLElement;
  createTextIndex: (root: HTMLElement) => TextIndex;
  createTextAnchor: (root: HTMLElement, range: Range, index?: TextIndex) => TextAnchor | null;
  applyAnnotationHighlights: (
    annotations: readonly Annotation[],
    root: HTMLElement,
    options?: { logFailures?: boolean },
  ) => AnnotationHighlightResult;
  highlightBoundingRect: (id: string, doc: Document) => DOMRect;
  annotationFromRow: (row: EntityRowLike<AnnotationValues>) => Annotation;
};

type WindowWithAnno = Window & { __ANNO__: InPageAnnoApi };

const FIXTURE_PATH = resolve('tests/fixtures/sep-computational-complexity.html.gz');
const FULL_SEP_HTML = gunzipSync(readFileSync(FIXTURE_PATH)).toString('utf8');

function findCachedChromium(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright'),
    process.env.HOME && join(process.env.HOME, '.cache', 'ms-playwright'),
  ].filter((value): value is string => Boolean(value));

  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root).sort().reverse()) {
      if (!entry.startsWith('chromium')) continue;
      for (const rel of [
        join('chrome-win', 'chrome.exe'),
        join('chrome-win64', 'chrome.exe'),
        join('chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
        join('chrome-linux', 'chrome'),
        join('chrome-linux', 'headless_shell'),
      ]) {
        const candidate = join(root, entry, rel);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

async function launchBrowser(): Promise<Browser> {
  const args = ['--disable-logging'];
  const executablePath = findCachedChromium();
  if (executablePath) {
    return chromium.launch({ headless: true, executablePath, args });
  }
  for (const channel of ['msedge', 'chrome'] as const) {
    try {
      return await chromium.launch({ headless: true, channel, args });
    } catch {
      // Try next channel
    }
  }
  return chromium.launch({ headless: true, args });
}

async function buildBundle(): Promise<string> {
  const result = await esbuild.build({
    stdin: {
      contents: `
        export * from './src/browser/index.ts';
        export { findTextAnchorMatch, normalizeAnchorText } from './src/core/annotation/model/index.ts';
        export { annotationFromRow } from './src/core/domain/records.ts';
      `,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    globalName: '__ANNO__',
    write: false,
  });
  return result.outputFiles[0].text;
}

describe('Real Chromium full-page SEP Computational Complexity reconstruction', () => {
  let browser: Browser;
  let bundleCode: string;

  before(async () => {
    bundleCode = await buildBundle();
    browser = await launchBrowser();
  });

  after(async () => {
    await browser?.close();
  });

  async function openFreshPage(): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.route('**/*', (route) => route.abort());
    await page.setContent(FULL_SEP_HTML, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: bundleCode });
    return page;
  }

  test('full 1,856-formula page: createTextIndex stays below 150ms retry debounce and createTextAnchor stays below 10ms', async () => {
    const page = await openFreshPage();
    try {
      const timings = await page.evaluate(() => {
        const api = (window as unknown as WindowWithAnno).__ANNO__;
        const root = api.findBestContentNode(document.body);

        // Warm one call then measure steady-state retry cost
        api.createTextIndex(root);
        const t0 = performance.now();
        const index = api.createTextIndex(root);
        const t1 = performance.now();

        const startChar = index.characters[index.characters.length - 80];
        const endChar = index.characters[index.characters.length - 10];
        const tailRange = document.createRange();
        tailRange.setStart(startChar.startNode, startChar.startOffset);
        tailRange.setEnd(endChar.endNode, endChar.endOffset);

        const t2 = performance.now();
        const anchor = api.createTextAnchor(root, tailRange, index);
        const t3 = performance.now();

        return {
          indexedChars: index.text.length,
          createTextIndexMs: Math.round(t1 - t0),
          createTextAnchorEndMs: Math.round(t3 - t2),
          hasAnchor: Boolean(anchor),
        };
      });

      assert.ok(timings.hasAnchor);
      assert.ok(timings.indexedChars > 150_000);
      assert.ok(
        timings.createTextIndexMs < 150,
        `createTextIndex took ${timings.createTextIndexMs}ms on full SEP page (>= 150ms retry debounce — risks starving MathJax typesetting!)`,
      );
      assert.ok(
        timings.createTextAnchorEndMs < 10,
        `createTextAnchor near end of page took ${timings.createTextAnchorEndMs}ms (O(N) linear scan; expected < 10ms)`,
      );
    } finally {
      await page.close();
    }
  });

  test('full page: document-start collision ("Computational Complexity") in #bibliography must not teleport to <h1>', async () => {
    const page = await openFreshPage();
    try {
      const outcome = await page.evaluate(() => {
        const api = (window as unknown as WindowWithAnno).__ANNO__;
        const root = api.findBestContentNode(document.body);
        const bib = document.getElementById('bibliography')!;
        const walker = document.createTreeWalker(bib, NodeFilter.SHOW_TEXT);
        let target: Text | null = null;
        for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
          if (n.nodeValue?.includes('Computational Complexity')) { target = n; break; }
        }
        const offset = target!.nodeValue!.indexOf('Computational Complexity');
        const range = document.createRange();
        range.setStart(target!, offset);
        range.setEnd(target!, offset + 'Computational Complexity'.length);

        const anchor = api.createTextAnchor(root, range)!;
        const reloaded = api.annotationFromRow({
          id: 'chrome-bib-cc',
          values: {
            page: 'p1', exact: anchor.exact, prefix: anchor.prefix, suffix: anchor.suffix,
            html: '', color: '#87ceeb', comment: '', createdAt: '', updatedAt: '',
          },
        });
        const res = api.applyAnnotationHighlights([reloaded], root, { logFailures: false });
        const span = root.querySelector('span.highlighted-text[data-highlight-id="chrome-bib-cc"]');
        return {
          matched: res.matched.length,
          inBibliography: Boolean(span && bib.contains(span)),
          actualParentTag: span?.parentElement?.tagName,
          actualParentSnippet: span?.parentElement?.textContent?.slice(0, 60),
        };
      });

      assert.equal(outcome.matched, 1);
      assert.equal(
        outcome.inBibliography,
        true,
        `Expected highlight inside #bibliography, but landed inside <${outcome.actualParentTag}> ("${outcome.actualParentSnippet}")`,
      );
    } finally {
      await page.close();
    }
  });

  test('full page: cross-paragraph highlight over trailing <sup>[5]</sup> highlights both paragraphs in real Blink', async () => {
    const page = await openFreshPage();
    try {
      const outcome = await page.evaluate(() => {
        const api = (window as unknown as WindowWithAnno).__ANNO__;
        const root = api.findBestContentNode(document.body);
        const ps = Array.from(document.querySelectorAll('#main-text p'));
        const p13 = ps[13];
        const p14 = ps[14];

        const findText = (el: Element, s: string) => {
          const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
            if (n.nodeValue?.includes(s)) return n;
          }
          return null;
        };

        const startNode = findText(p13, 'estimated age of the universe')!;
        const endNode = findText(p14, 'There are thus natural numbers')!;
        const range = document.createRange();
        range.setStart(startNode, startNode.nodeValue!.indexOf('estimated age'));
        range.setEnd(endNode, endNode.nodeValue!.indexOf('natural numbers') + 'natural numbers'.length);

        const anchor = api.createTextAnchor(root, range)!;
        const reloaded = api.annotationFromRow({
          id: 'chrome-sup-cross',
          values: {
            page: 'p1', exact: anchor.exact, prefix: anchor.prefix, suffix: anchor.suffix,
            html: '', color: '#87ceeb', comment: '', createdAt: '', updatedAt: '',
          },
        });
        api.applyAnnotationHighlights([reloaded], root, { logFailures: false });
        return {
          p13Spans: p13.querySelectorAll('span.highlighted-text[data-highlight-id="chrome-sup-cross"]').length,
          p14Spans: p14.querySelectorAll('span.highlighted-text[data-highlight-id="chrome-sup-cross"]').length,
        };
      });

      assert.ok(outcome.p13Spans > 0, 'First paragraph should be highlighted');
      assert.ok(outcome.p14Spans > 0, 'Second paragraph was dropped after trailing <sup>[5]</sup> in real Chromium!');
    } finally {
      await page.close();
    }
  });

  test('full page: formula-boundary highlight (ending on √x) produces visible non-zero layout rect and clean DOM', async () => {
    const page = await openFreshPage();
    try {
      const outcome = await page.evaluate(() => {
        const api = (window as unknown as WindowWithAnno).__ANNO__;
        const root = api.findBestContentNode(document.body);
        const sqrtMath = document.querySelector('#main-text .msqrt')!.closest('.MathJax')!;
        const p = sqrtMath.closest('p')!;

        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        let startNode: Text | null = null;
        for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
          if (n.nodeValue?.includes('divisibility by the numbers')) { startNode = n; break; }
        }
        const range = document.createRange();
        range.setStart(startNode!, startNode!.nodeValue!.indexOf('divisibility'));
        range.setEndAfter(sqrtMath);

        const anchor = api.createTextAnchor(root, range)!;
        const reloaded = api.annotationFromRow({
          id: 'chrome-sqrt-end',
          values: {
            page: 'p1', exact: anchor.exact, prefix: anchor.prefix, suffix: anchor.suffix,
            html: '', color: '#87ceeb', comment: '', createdAt: '', updatedAt: '',
          },
        });
        const res = api.applyAnnotationHighlights([reloaded], root, { logFailures: false });
        const spans = Array.from(
          root.querySelectorAll<HTMLSpanElement>('span.highlighted-text[data-highlight-id="chrome-sqrt-end"]'),
        );
        const rect = spans.length > 0 ? api.highlightBoundingRect('chrome-sqrt-end', document) : null;
        const spansInsideAriaHiddenNobr = spans.filter((s) => Boolean(s.closest('nobr[aria-hidden="true"]'))).length;
        const wrappedMathScripts = spans.filter((s) => Boolean(s.querySelector('script'))).length;
        const mathSpanRect = spans[spans.length - 1]?.getBoundingClientRect();

        return {
          matched: res.matched.length,
          exact: anchor.exact,
          spanCount: spans.length,
          spansInsideAriaHiddenNobr,
          wrappedMathScripts,
          rect: rect ? { width: rect.width, height: rect.height } : null,
          lastSpanRect: mathSpanRect ? { width: mathSpanRect.width, height: mathSpanRect.height } : null,
        };
      });

      assert.equal(outcome.matched, 1);
      assert.ok(outcome.rect && outcome.rect.width > 20 && outcome.rect.height > 8);
      assert.equal(
        outcome.spansInsideAriaHiddenNobr,
        0,
        `Highlight fragmented inside MathJax internal <nobr aria-hidden="true"> (${outcome.spansInsideAriaHiddenNobr} spans, exact=${JSON.stringify(outcome.exact)})`,
      );
      assert.equal(outcome.wrappedMathScripts, 0);
      assert.ok(
        !outcome.exact.includes('−−√'),
        `MathJax vinculum drew duplicate minus glyphs into canonical quote: ${JSON.stringify(outcome.exact)}`,
      );
    } finally {
      await page.close();
    }
  });

  test('full page: multi-row highlight across all formula-heavy table cells preserves valid table layout', async () => {
    const page = await openFreshPage();
    try {
      const outcome = await page.evaluate(() => {
        const api = (window as unknown as WindowWithAnno).__ANNO__;
        const root = api.findBestContentNode(document.body);
        const table = document.querySelector('#main-text table')!;
        const rows = table.querySelectorAll('tr');
        const range = document.createRange();
        range.setStart(rows[1], 0);
        range.setEnd(rows[3], rows[3].childNodes.length);

        const anchor = api.createTextAnchor(root, range)!;
        const reloaded = api.annotationFromRow({
          id: 'chrome-table',
          values: {
            page: 'p1', exact: anchor.exact, prefix: anchor.prefix, suffix: anchor.suffix,
            html: '', color: '#87ceeb', comment: '', createdAt: '', updatedAt: '',
          },
        });
        const res = api.applyAnnotationHighlights([reloaded], root, { logFailures: false });
        return {
          matched: res.matched.length,
          invalidTableSpans: table.querySelectorAll(
            'table > span.highlighted-text, tbody > span.highlighted-text, tr > span.highlighted-text',
          ).length,
          wrappedScripts: table.querySelectorAll('span.highlighted-text script').length,
        };
      });

      assert.equal(outcome.matched, 1);
      assert.equal(
        outcome.invalidTableSpans,
        0,
        `Found ${outcome.invalidTableSpans} invalid <span> wrappers directly inside table/tbody/tr`,
      );
      assert.equal(
        outcome.wrappedScripts,
        0,
        `Wrapped ${outcome.wrappedScripts} <script type="math/tex"> elements inside highlight spans`,
      );
    } finally {
      await page.close();
    }
  });

  test('full page: 20 realistic annotations across the entire 184k-char entry (math, footnotes, tables, headings, repeated tokens) all survive reload in one batch', async () => {
    const page = await openFreshPage();
    try {
      const report = await page.evaluate(() => {
        const api = (window as unknown as WindowWithAnno).__ANNO__;
        const root = api.findBestContentNode(document.body);
        const index = api.createTextIndex(root);
        const text = index.text;

        const makeRange = (s: number, e: number) => {
          const r = document.createRange();
          r.setStart(index.characters[s].startNode, index.characters[s].startOffset);
          r.setEnd(index.characters[e - 1].endNode, index.characters[e - 1].endOffset);
          return r;
        };

        const targets: Array<{ id: string; start: number; end: number }> = [];
        const addNth = (id: string, q: string, n: number, padLeft = 0, padRight = 0) => {
          let pos = -1;
          for (let i = 0; i <= n; i++) {
            pos = text.indexOf(q, pos + 1);
            if (pos === -1) return;
          }
          targets.push({ id, start: Math.max(0, pos - padLeft), end: Math.min(text.length, pos + q.length + padRight) });
        };

        addNth('cc-bib-1', 'Computational Complexity', 2);
        addNth('cc-bib-2', 'Computational Complexity', 8);
        addNth('np-mid', 'NP', 25, 1, 1);
        addNth('p-mid', 'P', 40, 1, 1);
        addNth('tm-1', 'Turing machine', 5, 1, 0);
        addNth('tm-2', 'Turing machine', 20, 0, 1);
        addNth('poly-1', 'polynomial time', 10);
        addNth('poly-2', 'polynomial time', 35, 1, 1);
        addNth('heading-1', '3.4.1 NP and coNP', 1);
        addNth('heading-2', '4.1 On the significance of', 1);
        addNth('dense-3sat', 'Now define a mapping from instances of', 0, 0, 220);
        addNth('dense-tm', 'Recall that a deterministic Turing machine', 0, 0, 220);
        addNth('sqrt-span', 'divisibility by the numbers', 0, 0, 45);
        addNth('foot-cross-1', 'age of the universe in Planck times.[5]', 0, 0, 50);
        addNth('foot-cross-2', 'astronomically large even for small inputs.[8]', 0, 0, 50);
        addNth('table-span', 'Classical Logic SATISFIABILITY VALIDITY', 0, 0, 90);
        addNth('display-li', 'Hartmanis and Stearns 1965', 0, 85, 0);
        addNth('preamble', 'Computational complexity theory has developed', 0, 0, 90);
        addNth('near-end', 'Turing machines', 1);

        const overlapBase = text.indexOf('Cook-Levin');
        if (overlapBase > 0) {
          targets.push({ id: 'ov-1', start: overlapBase - 30, end: overlapBase + 70 });
          targets.push({ id: 'ov-2', start: overlapBase, end: overlapBase + 110 });
        }

        const expected = targets.map(({ id, start, end }) => {
          const r = makeRange(start, end);
          const anchor = api.createTextAnchor(root, r, index)!;
          const dehydrated = api.annotationFromRow({
            id,
            values: {
              page: 'p1', exact: anchor.exact, prefix: anchor.prefix, suffix: anchor.suffix,
              html: '', color: '#87ceeb', comment: '', createdAt: '', updatedAt: '',
            },
          });
          return { id, expectedStart: start, expectedEnd: end, dehydrated };
        });

        const res = api.applyAnnotationHighlights(
          expected.map((e) => e.dehydrated),
          root,
          { logFailures: false },
        );

        const problems: Array<{ id: string; issue: string }> = [];
        const failedIds = new Set(res.failed.map((f) => f.annotation.id));
        for (const f of res.failed) {
          problems.push({ id: f.annotation.id, issue: `FAILED: ${String(f.error)}` });
        }

        const freshIndex = api.createTextIndex(root);
        for (const item of expected) {
          if (failedIds.has(item.id)) continue;
          const spans = Array.from(
            root.querySelectorAll<HTMLSpanElement>(`span.highlighted-text[data-highlight-id="${item.id}"]`),
          );
          if (spans.length === 0) {
            problems.push({ id: item.id, issue: 'NO_SPANS_RENDERED' });
            continue;
          }
          const spanRange = document.createRange();
          spanRange.setStartBefore(spans[0]);
          spanRange.setEndAfter(spans[spans.length - 1]);
          const actualAnchor = api.createTextAnchor(root, spanRange, freshIndex);
          const startDrift = Math.abs((actualAnchor?.start ?? -1) - item.expectedStart);
          if (startDrift > 2) {
            problems.push({
              id: item.id,
              issue: `TELEPORTED: expected offset ${item.expectedStart}, landed at ${actualAnchor?.start}`,
            });
          } else if (actualAnchor && actualAnchor.exact.length + 4 < item.dehydrated.position.exact.trim().length) {
            problems.push({
              id: item.id,
              issue: `TRUNCATED: expected len ${item.dehydrated.position.exact.trim().length}, rendered len ${actualAnchor.exact.length}`,
            });
          }
        }

        return {
          total: expected.length,
          matched: res.matched.length,
          failed: res.failed.length,
          anchorRepairsCount: res.anchorRepairs.length,
          problems,
        };
      });

      assert.deepEqual(
        report.problems,
        [],
        `Batch of ${report.total} real SEP highlights had ${report.problems.length} breakage(s):\n${report.problems.map((p) => `  - ${p.id}: ${p.issue}`).join('\n')}`,
      );
    } finally {
      await page.close();
    }
  });

  test('full page: #preamble annotation survives when #bibliography is removed (findBestContentNode root drift)', async () => {
    const page = await openFreshPage();
    try {
      const outcome = await page.evaluate(() => {
        const api = (window as unknown as WindowWithAnno).__ANNO__;
        const initialRoot = api.findBestContentNode(document.body);
        const preambleP = document.querySelector('#preamble p')!;
        const range = document.createRange();
        range.selectNodeContents(preambleP);
        const anchor = api.createTextAnchor(initialRoot, range)!;
        const reloaded = api.annotationFromRow({
          id: 'chrome-preamble-drift',
          values: {
            page: 'p1', exact: anchor.exact, prefix: anchor.prefix, suffix: anchor.suffix,
            html: '', color: '#87ceeb', comment: '', createdAt: '', updatedAt: '',
          },
        });

        document.getElementById('bibliography')?.remove();
        const driftedRoot = api.findBestContentNode(document.body);
        const res = api.applyAnnotationHighlights([reloaded], driftedRoot, { logFailures: false });
        return {
          initialRootId: initialRoot.id,
          driftedRootId: driftedRoot.id,
          matched: res.matched.length,
          error: res.failed[0] ? String(res.failed[0].error) : null,
        };
      });

      assert.equal(
        outcome.matched,
        1,
        `#preamble annotation lost because root drifted from #${outcome.initialRootId} to #${outcome.driftedRootId} (${outcome.error})`,
      );
    } finally {
      await page.close();
    }
  });
});
