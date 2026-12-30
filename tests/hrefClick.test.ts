import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { transformFetchedFrameHtml, transformStoredFrameHtml } from '../src/core/frame/transformHtml.ts';
import { startHrefClickInterceptor } from '../src/plugins/href-click/dom.ts';
import { resolveHref } from '../src/plugins/href-click/resolve.ts';
import { toAnnotatorPath } from '../src/core/utils/url.ts';

const appOrigin = 'https://annotation.mintcd.dev';
const sourcePageUrl = 'https://example.com/articles/current';

function setupFrame(html: string, source: 'fetched' | 'stored' = 'fetched') {
  const site = 'webhome-phy-duke-edu';
  const siteOrigin = 'https://webhome.phy.duke.edu';
  const path = '/~rgb/Philosophy/Axioms/axioms';
  const pageUrl = siteOrigin + path;
  const appUrl = `${appOrigin}/${site}${path}`;
  const app = new JSDOM('', { url: appUrl });
  const frameHtml = source === 'stored'
    ? transformStoredFrameHtml({ html, targetUrl: pageUrl })
    : transformFetchedFrameHtml({ html, site, siteOrigin, appOrigin, finalUrl: `${pageUrl}/` });
  const frame = new JSDOM(frameHtml, { url: `${appOrigin}/frame/${site}${path}` });
  const doc = frame.window.document;
  const prompts: string[] = [];
  const scrolled: Element[] = [];
  frame.window.Element.prototype.scrollIntoView = function () { scrolled.push(this); };
  const stop = startHrefClickInterceptor(doc, (href) => prompts.push(href), {
    sourcePageUrl: pageUrl,
    appWindow: app.window,
  });

  function click(selector: string, init?: MouseEventInit) {
    const event = new frame.window.MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    doc.querySelector(selector)!.dispatchEvent(event);
    return event.defaultPrevented;
  }

  return { appUrl, pageUrl, location: app.window.location, doc, click, prompts, scrolled, stop };
}

test('scrolls the Duke contents link to its named heading without opening a different page', () => {
  const section = 'SECTION00300000000000000000';
  const { click, doc, appUrl, location, prompts, scrolled } = setupFrame(`
    <a name="tex2html120" href="axioms.html#${section}"><span>Chapter</span></a>
    <h1><a name="${section}">Chapter</a></h1>
  `);

  assert.equal(click('a span'), true);
  assert.deepEqual(prompts, []);
  assert.deepEqual(scrolled, [doc.querySelector('h1 a')]);
  assert.equal(location.href, `${appUrl}#${section}`);
});

test('scrolls an HTML filename link resolved against a slashless saved page', () => {
  const { click, doc, appUrl, location, prompts, scrolled } = setupFrame(`
    <a href="axioms.html#chapter">Chapter</a>
    <h2 id="chapter">Chapter</h2>
  `, 'stored');

  assert.equal(click('a'), true);
  assert.deepEqual(scrolled, [doc.querySelector('h2')]);
  assert.equal(location.href, `${appUrl}#chapter`);
  assert.deepEqual(prompts, []);
});

test('scrolls ordinary fragments and leaves modified clicks to the browser', () => {
  const { click, doc, location, prompts, scrolled, stop } = setupFrame(`
    <a href="#section%202" target="_blank">Section</a><h2 id="section 2">Section</h2>
  `);
  assert.equal(click('a', { ctrlKey: true }), false);
  assert.equal(click('a', { button: 1 }), false);
  assert.equal(location.hash, '');
  assert.equal(click('a'), true);
  assert.equal(location.hash, '#section%202');
  stop();
  assert.equal(click('a'), false);
  assert.deepEqual(scrolled, [doc.querySelector('h2')]);
  assert.deepEqual(prompts, []);
});

test('prompts for missing alias targets and other documents even when heading IDs overlap', () => {
  const { click, appUrl, pageUrl, location, prompts, scrolled } = setupFrame(`
    <a id="missing" href="axioms.html#missing-heading">Missing</a>
    <a id="other" href="chapter.html#intro">Other page</a>
    <a id="edition" href="axioms.html?edition=2#intro">Different query</a>
    <a id="outside" href="https://other.example/~rgb/Philosophy/Axioms/axioms/axioms.html#intro">Outside</a>
    <h2 id="intro">Introduction</h2>
  `);

  for (const id of ['missing', 'other', 'edition', 'outside']) assert.equal(click('#' + id), true);
  assert.deepEqual(prompts, [
    `${pageUrl}/axioms.html#missing-heading`,
    `${pageUrl}/chapter.html#intro`,
    `${pageUrl}/axioms.html?edition=2#intro`,
    'https://other.example/~rgb/Philosophy/Axioms/axioms/axioms.html#intro',
  ]);
  assert.deepEqual(scrolled, []);
  assert.equal(location.href, appUrl);
});

test('resolves relative annotated-page links against the source page', () => {
  assert.equal(
    resolveHref('next', {
      appOrigin,
      sourcePageUrl,
      documentBaseUrl: `${appOrigin}/example-com/articles/`,
      documentUrl: `${appOrigin}/frame/example-com/articles/current`,
    }),
    'https://example.com/articles/next',
  );
});

test('prefers an external document base over the canonical source page key', () => {
  assert.equal(
    resolveHref('next', {
      appOrigin,
      sourcePageUrl: 'https://example.com/articles',
      documentBaseUrl: 'https://example.com/articles/',
      documentUrl: `${appOrigin}/frame/example-com/articles`,
    }),
    'https://example.com/articles/next',
  );
});

test('preserves a directory path when resolving an anchored relative link', () => {
  assert.equal(
    resolveHref('./#Fata', {
      appOrigin,
      sourcePageUrl: 'https://plato.stanford.edu/entries/time',
      sourceBaseUrl: 'https://plato.stanford.edu/entries/time/',
      documentBaseUrl: `${appOrigin}/plato-stanford-edu/entries/time/`,
      documentUrl: `${appOrigin}/frame/plato-stanford-edu/entries/time`,
    }),
    'https://plato.stanford.edu/entries/time/#Fata',
  );
});

test('keeps the complete page path when rewriting Stanford anchor links', () => {
  const sourceUrl = 'https://plato.stanford.edu/entries/computing-history/';
  for (const href of ['#analog', './#analog', `${sourceUrl}#analog`]) {
    const resolved = resolveHref(href, {
      appOrigin,
      sourcePageUrl: sourceUrl.replace(/\/$/, ''),
      sourceBaseUrl: sourceUrl,
      documentBaseUrl: `${appOrigin}/plato-stanford-edu/entries/computing-history/`,
    });

    assert.equal(resolved, `${sourceUrl}#analog`);
    assert.equal(
      toAnnotatorPath('plato-stanford-edu', resolved!),
      '/plato-stanford-edu/entries/computing-history/#analog',
    );
  }
});

test('preserves the page path and query for fragment-only links without source metadata', () => {
  assert.equal(
    resolveHref('#section%202', {
      appOrigin,
      sourcePageUrl: 'https://example.com/articles/current?version=2',
      documentBaseUrl: `${appOrigin}/example-com/articles/current?version=2`,
    }),
    'https://example.com/articles/current?version=2#section%202',
  );
});

test('resolves fragment-only links against an authored source base', () => {
  assert.equal(
    resolveHref('#section', {
      appOrigin,
      sourcePageUrl,
      sourceBaseUrl: 'https://example.com/other/?version=2',
    }),
    'https://example.com/other/?version=2#section',
  );
});

test('recovers source navigation when a script sets an absolute URL using the proxy base', () => {
  assert.equal(
    resolveHref(`${appOrigin}/proxy/example-com/articles/current?edition=2#section`, {
      appOrigin,
      sourcePageUrl,
      sourceBaseUrl: `${sourcePageUrl}?edition=2`,
      documentBaseUrl: `${appOrigin}/proxy/example-com/articles/current?edition=2`,
      documentUrl: `${appOrigin}/frame/example-com/articles/current`,
    }),
    'https://example.com/articles/current?edition=2#section',
  );
});

test('does not map proxy URLs for another site or an unrelated app document', () => {
  assert.equal(
    resolveHref(`${appOrigin}/proxy/another-com/page`, {
      appOrigin,
      sourcePageUrl,
      documentUrl: `${appOrigin}/frame/example-com/articles/current`,
    }),
    null,
  );
  assert.equal(
    resolveHref(`${appOrigin}/proxy/example-com/page`, {
      appOrigin,
      sourcePageUrl,
      documentUrl: `${appOrigin}/dashboard`,
    }),
    null,
  );
});

test('resolves an empty fragment to the top of the source document', () => {
  assert.equal(resolveHref('#', { appOrigin, sourcePageUrl }), `${sourcePageUrl}#`);
});

test('ignores app-internal, javascript, and non-web links', () => {
  assert.equal(
    resolveHref(`${appOrigin}/dashboard`, { appOrigin, sourcePageUrl }),
    null,
  );
  assert.equal(resolveHref('javascript:void(0)', { appOrigin, sourcePageUrl }), null);
  assert.equal(resolveHref('mailto:user@example.com', { appOrigin, sourcePageUrl }), null);
});
