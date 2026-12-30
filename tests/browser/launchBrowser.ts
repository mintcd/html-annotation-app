import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright-core';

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

export async function launchBrowser(): Promise<Browser> {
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
