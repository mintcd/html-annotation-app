import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { applyFrameDarkMode } from "../src/plugins/dark-mode/dom.ts";
import {
  DARK_MODE_CLASS,
  DARK_MODE_STYLE_ID,
  FRAME_DARK_MODE_CSS,
} from "../src/plugins/dark-mode/styles.ts";

test("applies dark-mode styles and classes on the client and cleans up on disable", () => {
  const dom = new JSDOM('<!doctype html><html><head><style id="source">body { color: red; }</style></head><body><p>Hello</p></body></html>');
  const doc = dom.window.document;

  const cleanup = applyFrameDarkMode(doc, doc.body);

  const styles = doc.head.querySelectorAll("style");
  assert.equal(styles.length, 2);
  assert.equal(styles[1]?.id, DARK_MODE_STYLE_ID);
  assert.equal(styles[1]?.textContent, FRAME_DARK_MODE_CSS);
  assert.equal(doc.documentElement.classList.contains(DARK_MODE_CLASS), true);
  assert.equal(doc.body.classList.contains(DARK_MODE_CLASS), true);

  cleanup();

  assert.equal(doc.getElementById(DARK_MODE_STYLE_ID), null);
  assert.equal(doc.documentElement.classList.contains(DARK_MODE_CLASS), false);
  assert.equal(doc.body.classList.contains(DARK_MODE_CLASS), false);
});

test("refreshes a stale cached dark-mode stylesheet instead of keeping outdated CSS", () => {
  const dom = new JSDOM(`<!doctype html><html><head><style id="${DARK_MODE_STYLE_ID}">stale</style></head><body></body></html>`);
  const doc = dom.window.document;

  const cleanup = applyFrameDarkMode(doc, doc.body);

  const injected = doc.querySelectorAll(`style#${DARK_MODE_STYLE_ID}`);
  assert.equal(injected.length, 1);
  assert.equal(injected[0]?.textContent, FRAME_DARK_MODE_CSS);

  cleanup();
  assert.equal(doc.getElementById(DARK_MODE_STYLE_ID)?.textContent, "stale");
});
