import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { launchBrowser } from './launchBrowser.ts';

test('Back restores each link click position inside the iframe and Forward replays the jumps', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const appUrl = 'https://annotator.test/example-com/book?edition=2';
  const frameUrl = 'https://annotator.test/frame/example-com/book?edition=2';
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url === appUrl) return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><iframe width="700" height="500" src="${frameUrl}"></iframe>`,
    });
    if (url === frameUrl) return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>
        <base href="https://example.com/book/?edition=2">
        <style>body { height: 5000px } a, h2 { position: absolute; margin: 0 }</style>
        <a style="top:900px" href="book.html?edition=2#chapter">Chapter</a>
        <a style="top:2000px" name="chapter">Chapter</a>
        <a style="top:2500px" href="#notes">Notes</a>
        <h2 style="top:4000px" id="notes">Notes</h2>`,
    });
    return route.abort();
  });
  await page.goto(appUrl);
  const frame = page.frame({ url: frameUrl })!;
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { startFrameHistory } from './src/browser/fragments.ts';
        import { startHrefClickInterceptor } from './src/plugins/href-click/dom.ts';
        const doc = document.querySelector('iframe').contentDocument;
        history.replaceState({ existing: 'kept' }, '');
        startFrameHistory(doc, window);
        startHrefClickInterceptor(doc, href => { throw Error(href); }, {
          sourcePageUrl: 'https://example.com/book?edition=2',
        });
      `,
    },
    bundle: true,
    write: false,
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  async function checkPosition(hash: string, top: number) {
    await frame.waitForFunction((y) => window.scrollY === y, top);
    assert.equal(page.url(), appUrl + hash);
    assert.equal(frame.url(), frameUrl);
  }

  await frame.evaluate(() => window.scrollTo(0, 713));
  await frame.getByRole('link', { name: 'Chapter' }).click();
  await checkPosition('#chapter', 2000);
  await frame.evaluate(() => window.scrollTo(0, 2317));
  await frame.getByRole('link', { name: 'Notes' }).click();
  await checkPosition('#notes', 4000);

  await page.goBack();
  await checkPosition('#chapter', 2317);
  await page.goBack();
  await checkPosition('', 713);
  assert.equal(await page.evaluate(() => history.state.existing), 'kept');
  await page.goForward();
  await checkPosition('#chapter', 2317);
  await page.goForward();
  await checkPosition('#notes', 4000);

  // The URL stays the same here, so no hashchange event will fire.
  await frame.evaluate(() => window.scrollTo(0, 2222));
  await frame.getByRole('link', { name: 'Notes' }).click();
  await checkPosition('#notes', 4000);
  await page.goBack();
  await checkPosition('#notes', 2222);
  await page.goForward();
  await checkPosition('#notes', 4000);
});
