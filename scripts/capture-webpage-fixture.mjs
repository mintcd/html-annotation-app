#!/usr/bin/env node
/**
 * Captures a live rendered webpage (after MathJax/KaTeX typesetting finishes)
 * into a gzipped HTML fixture under `tests/fixtures/` for deterministic,
 * offline real-webpage annotation reconstruction tests.
 *
 * Usage:
 *   node scripts/capture-webpage-fixture.mjs <url> <output.html.gz>
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";

function findCachedPlaywrightChromium() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "ms-playwright"),
    process.env.HOME && join(process.env.HOME, ".cache", "ms-playwright"),
  ].filter(Boolean);

  for (const root of roots) {
    if (!existsSync(root)) continue;
    const entries = readdirSync(root).sort().reverse();
    for (const entry of entries) {
      if (!entry.startsWith("chromium")) continue;
      const candidates = [
        join(root, entry, "chrome-win", "chrome.exe"),
        join(root, entry, "chrome-win64", "chrome.exe"),
        join(root, entry, "chrome-headless-shell-win64", "chrome-headless-shell.exe"),
        join(root, entry, "chrome-linux", "chrome"),
        join(root, entry, "chrome-linux", "headless_shell"),
      ];
      for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

async function launchChromium() {
  const args = ["--disable-logging"];
  const explicitPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (explicitPath) {
    return chromium.launch({ headless: true, executablePath: explicitPath, args });
  }

  const cachedPath = findCachedPlaywrightChromium();
  if (cachedPath) {
    return chromium.launch({ headless: true, executablePath: cachedPath, args });
  }

  for (const channel of ["msedge", "chrome"]) {
    try {
      return await chromium.launch({ headless: true, channel, args });
    } catch {
      // Try next channel
    }
  }

  return chromium.launch({ headless: true, args });
}

const [, , targetUrl = "https://plato.stanford.edu/entries/computational-complexity/", outputArg = "tests/fixtures/sep-computational-complexity.html.gz"] = process.argv;
const outputPath = resolve(outputArg);

const browser = await launchChromium();
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);

  await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 60_000 });

  // Wait for MathJax v2 or v3 typesetting to complete if present.
  await page.evaluate(async () => {
    const mj = window.MathJax;
    if (mj?.Hub?.Queue) {
      await new Promise((resolveDone) => {
        mj.Hub.Queue(resolveDone);
      });
    } else if (mj?.startup?.promise) {
      await mj.startup.promise;
    }
  });

  // Wait for any MathJax v2 status banner to hide.
  await page.waitForFunction(() => {
    const msg = document.getElementById("MathJax_Message");
    return !msg || msg.style.display === "none" || !msg.textContent?.trim();
  }, undefined, { timeout: 30_000 }).catch(() => undefined);

  const stats = await page.evaluate(() => ({
    title: document.title,
    bodyTextLength: (document.body?.textContent ?? "").trim().length,
    mathJaxFrames: document.querySelectorAll(".MathJax, mjx-container").length,
    mathJaxDisplay: document.querySelectorAll(".MathJax_Display").length,
    mathJaxPreviews: document.querySelectorAll(".MathJax_Preview").length,
    assistiveMathMl: document.querySelectorAll(".MJX_Assistive_MathML, mjx-assistive-mml").length,
    mathScripts: document.querySelectorAll('script[type^="math/"]').length,
    tables: document.querySelectorAll("table").length,
    paragraphs: document.querySelectorAll("p").length,
  }));

  const html = `<!DOCTYPE html>\n${await page.evaluate(() => document.documentElement.outerHTML)}`;
  const gz = gzipSync(Buffer.from(html, "utf8"), { level: 9 });

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, gz);

  console.log(JSON.stringify({
    url: targetUrl,
    outputPath,
    rawBytes: Buffer.byteLength(html, "utf8"),
    gzipBytes: gz.byteLength,
    stats,
  }, null, 2));
} finally {
  await browser.close();
}
