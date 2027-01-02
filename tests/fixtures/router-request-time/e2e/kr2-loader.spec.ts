/**
 * Clean-slate island loader: registration is decoupled from stylesheet
 * delivery. Every load-strategy island tag defines across repeated navigations
 * and while stylesheet responses are still in flight.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DIST_CLIENT, islandEntry, waitForTagsDefined } from './fixture-helpers.ts';
import {
  ATTEMPTS,
  GATE_TIMEOUT_MS,
  ISLAND_TAGS,
  defineEveryIsland,
  installRecorder,
} from './kr2-testlib.ts';

test('island entry chunks do not await style assets at module scope', () => {
  for (const tag of ISLAND_TAGS) {
    const entry = islandEntry(tag);
    const source = readFileSync(join(DIST_CLIENT, entry.file), 'utf8');
    expect(source, `${tag} (${entry.file})`).not.toMatch(/await\s+fetch\s*\(/);
  }
  expect(islandEntry('zag-combobox-light').css?.length).toBeGreaterThan(0);
});

test('repeated navigations always define every island tag', async ({ page }) => {
  const consoleLines: string[] = [];
  page.on('console', (message) => consoleLines.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => consoleLines.push(`pageerror: ${error.message}`));
  await installRecorder(page);

  const failures: string[] = [];
  let navigations = 0;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    navigations++;
    await page.goto('/combobox', { waitUntil: 'load' });
    let missing: string[] = [];
    try {
      await page.waitForFunction(
        (tags: string[]) => tags.every((tag) => customElements.get(tag) !== undefined),
        [...ISLAND_TAGS],
        { timeout: GATE_TIMEOUT_MS },
      );
    } catch {
      missing = await page.evaluate(
        (tags: string[]) => tags.filter((tag) => customElements.get(tag) === undefined),
        [...ISLAND_TAGS],
      );
    }
    if (missing.length === 0) continue;
    failures.push(
      `attempt ${attempt}: never defined ${missing.join(', ')}; console: ${
        consoleLines.slice(-5).join(' | ') || '(none)'
      }`,
    );
  }

  expect(navigations, 'every configured attempt must run').toBe(ATTEMPTS);
  expect(failures).toEqual([]);
});

test('a delayed stylesheet does not cost island definition', async ({ page }) => {
  let releaseStyles!: () => void;
  const styleGate = new Promise<void>((resolve) => {
    releaseStyles = resolve;
  });
  let cssRequests = 0;
  await page.route('**/*.css', async (route) => {
    cssRequests += 1;
    await styleGate;
    await route.continue();
  });
  try {
    const navigation = page.goto('/combobox', { waitUntil: 'commit' });
    await expect.poll(() => cssRequests).toBeGreaterThan(0);
    // Hold the stylesheet request long enough that any module-scope style
    // adapter would keep its island chunks waiting on the network.
    await page.waitForTimeout(800);
    releaseStyles();
    await navigation;
    await page.waitForLoadState('load');
    await waitForTagsDefined(page, ISLAND_TAGS, GATE_TIMEOUT_MS);
    await defineEveryIsland(page);
  } finally {
    releaseStyles();
    await page.unroute('**/*.css');
  }
});
