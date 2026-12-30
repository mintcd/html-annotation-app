import assert from "node:assert/strict";
import test from "node:test";
import * as cheerio from "cheerio";
import {
  buildFrameErrorHtml,
  isBlockedScriptHost,
  isJsonOnly,
  transformFetchedFrameHtml,
  transformStoredFrameHtml,
} from "../src/core/frame/transformHtml.ts";

test("transformStoredFrameHtml disables executable scripts, inline handlers, refresh meta, and nested srcdoc", () => {
  const output = transformStoredFrameHtml({
    targetUrl: "https://example.com/posts/demo",
    html: `<!doctype html><html><head>
      <meta http-equiv="refresh" content="0;url=https://evil.test">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'">
      <script src="https://example.com/app.js"></script>
      <script>alert(1)</script>
      <script type="application/ld+json">{"ok":true}</script>
    </head><body onclick="evil()">
      <iframe srcdoc="<script>x</script>"></iframe>
    </body></html>`,
  });

  const $ = cheerio.load(output);
  assert.equal($('meta[http-equiv="refresh"]').length, 0);
  assert.equal($('meta[http-equiv="Content-Security-Policy"]').length, 0);
  assert.equal($("body").attr("onclick"), undefined);
  assert.equal($("iframe").attr("sandbox"), "");
  assert.equal($("iframe").attr("srcdoc"), undefined);
  assert.equal($('script[type="application/x-annotation-disabled-script"]').length, 2);
  assert.equal($('script[type="application/ld+json"]').text(), '{"ok":true}');
  assert.equal($('base').attr('href'), 'https://example.com/posts/demo');
});

test("transformFetchedFrameHtml strips blocked third-party scripts, resource hints, and installs proxy base", () => {
  const output = transformFetchedFrameHtml({
    site: "example-com",
    siteOrigin: "https://example.com",
    finalUrl: "https://example.com/docs/intro",
    appOrigin: "https://annotator.test",
    html: `<!doctype html><html><head>
      <link rel="preload" href="/app.js" as="script">
      <script src="https://www.googletagmanager.com/gtag/js"></script>
      <script src="/app.js"></script>
    </head><body><a href="/next">Next</a></body></html>`,
  });

  const $ = cheerio.load(output);
  assert.equal($('link[rel="preload"]').length, 0);
  assert.equal($('script[src*="googletagmanager"]').length, 0);
  assert.equal($('script[src="https://annotator.test/proxy/example-com/app.js"]').length, 1);
  assert.equal($("base").attr("href"), "https://annotator.test/proxy/example-com/docs/intro");
  assert.equal($("a").attr("href"), "https://example.com/next");
});

test("identifies blocked script hosts, JSON-only payloads, and frame-error documents", () => {
  assert.equal(isBlockedScriptHost("https://cdn.onetrust.com/script.js"), true);
  assert.equal(isBlockedScriptHost("https://example.com/main.js"), false);
  assert.equal(isJsonOnly('{"a": 1}'), true);
  assert.equal(isJsonOnly("const x = 1;"), false);
  assert.match(buildFrameErrorHtml("Blocked"), /meta name="frame-error" content="Blocked"/);
});

test("keeps core HTML transforms plugin-free by default and applies explicit htmlTransforms hooks", () => {
  const baseHtml = "<!doctype html><html><head></head><body><p>Hello</p></body></html>";

  const withoutPlugins = transformStoredFrameHtml({
    targetUrl: "https://example.com/posts/demo",
    html: baseHtml,
  });
  assert.equal(cheerio.load(withoutPlugins)("style#annotation-dark-mode-styles").length, 0);

  const withPlugin = transformStoredFrameHtml({
    targetUrl: "https://example.com/posts/demo",
    html: baseHtml,
    htmlTransforms: [
      ($) => {
        $('<style id="custom-plugin-style">body{}</style>').appendTo("head");
      },
    ],
  });
  assert.equal(cheerio.load(withPlugin)("style#custom-plugin-style").length, 1);
});
