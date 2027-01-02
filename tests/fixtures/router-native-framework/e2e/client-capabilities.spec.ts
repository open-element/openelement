import { expect, test, type Page } from '@playwright/test';
import { gotoEnhanceReady } from './enhance-ready.ts';
import {
  chunkKeyByName,
  closureUrls,
  entryByName,
  entryKeyByName,
  publicClientUrl,
  readClientManifest,
  readIslandManifest,
  staticClosure,
} from './manifests.ts';

const notDevVariant = process.env.OE_PACKED_VARIANT !== 'dev';

function requestedScripts(page: Page): string[] {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname);
  });
  return scripts;
}

test('a dynamic document with no client capability loads no JavaScript', async ({ page }) => {
  const scripts = requestedScripts(page);
  const staticResponse = await page.goto('/client-capabilities');
  expect(staticResponse?.status()).toBe(200);
  expect(await staticResponse!.text()).not.toMatch(/<script\b|rel=["']modulepreload["']/);
  await expect(page.getByRole('heading', { name: 'Client capabilities' })).toBeVisible();
  expect(scripts).toEqual([]);
});

test('an unrelated interactive document skips form and unrelated island code on load and after interaction', async ({
  page,
}) => {
  const manifest = await readClientManifest();
  const islandLoaderUrl = publicClientUrl(entryByName(manifest, 'oe-island-loader').file);
  const counterEntry = entryByName(manifest, 'note-counter');
  const counterClosure = closureUrls(manifest, ['note-counter']);
  const formEnhanceFile = entryByName(manifest, 'oe-form-enhance').file;
  const expected = new Set([islandLoaderUrl, ...counterClosure]);
  const scripts = requestedScripts(page);
  const counterResponse = await page.goto('/client-capabilities?mode=island');
  const html = await counterResponse!.text();
  expect(html).toContain(`src="${islandLoaderUrl}"`);
  expect(html).toContain(publicClientUrl(counterEntry.file));
  expect(html).not.toContain(formEnhanceFile);
  expect(html).not.toContain('data-oe-enhance');
  const counter = page.locator('note-counter');
  await page.waitForFunction(() => customElements.get('note-counter') !== undefined);
  await expect(counter.locator('#count')).toHaveText('0');
  await counter.locator('#increment').click();
  await expect(counter.locator('#count')).toHaveText('1');
  await page.waitForLoadState('networkidle');
  for (const url of expected) expect(scripts).toContain(url);
  if (notDevVariant) {
    for (const path of scripts) expect(expected.has(path), path).toBe(true);
  }
});

test('a form-only document requests enhancement and morphs its 422 response', async ({ page }) => {
  const manifest = await readClientManifest();
  const enhanceUrl = publicClientUrl(entryByName(manifest, 'oe-form-enhance').file);
  const enhanceClosure = closureUrls(manifest, ['oe-form-enhance']);
  const islandLoaderFile = entryByName(manifest, 'oe-island-loader').file;
  const scripts = requestedScripts(page);
  const response = await gotoEnhanceReady(page, '/client-capabilities?mode=form');
  const html = await response!.text();
  expect(html).toContain('data-oe-enhance=""');
  expect(html).toContain(`src="${enhanceUrl}"`);
  expect(html).not.toContain(islandLoaderFile);
  await page.evaluate(() => {
    (window as unknown as { __noReload?: string }).__noReload = 'alive';
  });
  const [submission] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === 'POST'),
    page.getByRole('button', { name: 'Submit' }).click(),
  ]);
  expect(submission.request().resourceType()).toBe('fetch');
  expect(submission.request().headers()['x-openelement-enhance']).toBe('1');
  expect(submission.status()).toBe(422);
  const status = page.locator('#capability-status');
  await expect(status).toHaveText('Submitted through enhancement');
  await expect(status).toHaveAttribute('role', 'status');
  expect(await page.evaluate(() => (window as unknown as { __noReload?: string }).__noReload)).toBe(
    'alive',
  );
  expect(new URL(page.url()).searchParams.get('mode')).toBe('form');
  await page.waitForLoadState('networkidle');
  for (const url of enhanceClosure) expect(scripts).toContain(url);
  expect(scripts.filter((path) => path === enhanceUrl)).toHaveLength(1);
  if (notDevVariant) {
    for (const path of scripts) expect(enhanceClosure.has(path), path).toBe(true);
  }
});

test('a form remains a native POST if the enhancement import fails', async ({ page }) => {
  const manifest = await readClientManifest();
  const enhanceUrl = publicClientUrl(entryByName(manifest, 'oe-form-enhance').file);
  await page.route(`**${enhanceUrl}`, (route) => route.abort());
  await page.goto('/client-capabilities?mode=form');
  const [submission] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.request().resourceType() === 'document' &&
        response.url().includes('/client-capabilities'),
    ),
    page.getByRole('button', { name: 'Submit' }).click(),
  ]);
  expect(submission.request().resourceType()).toBe('document');
  expect(submission.request().headers()['x-openelement-enhance']).toBeUndefined();
  expect(submission.status()).toBe(422);
  await expect(page.locator('#capability-status')).toHaveText('Submitted through enhancement');
});

test('an island reveals a form, but enhancement is not loaded unless a server form uses it', async ({
  page,
}) => {
  const manifest = await readClientManifest();
  const enhanceClosure = closureUrls(manifest, ['oe-form-enhance']);
  const lateClosure = closureUrls(manifest, ['late-form']);
  const scripts = requestedScripts(page);
  const response = await page.goto('/client-capabilities?mode=late-form');
  const html = await response!.text();
  expect(html).not.toContain('data-oe-enhance');
  expect(html).not.toContain(entryByName(manifest, 'oe-form-enhance').file);
  const reveal = page.getByRole('button', { name: 'Reveal form' });
  await expect(reveal).toBeVisible();
  await page.waitForFunction(() => customElements.get('late-form') !== undefined);
  await page.waitForLoadState('networkidle');
  for (const url of lateClosure) expect(scripts).toContain(url);
  for (const url of enhanceClosure) expect(scripts).not.toContain(url);
  expect(await page.locator('late-form').evaluate((host) => host.shadowRoot?.mode)).toBe('open');

  await page.evaluate(() => {
    (window as unknown as { __beforeLate?: string }).__beforeLate = 'alive';
  });
  await reveal.click();
  await expect(page.locator('#late-submit')).toBeVisible();
  expect(scripts.filter((path) => enhanceClosure.has(path))).toEqual([]);

  const [submission] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.request().resourceType() === 'document',
    ),
    page.locator('#late-submit').click(),
  ]);
  expect(submission.request().headers()['x-openelement-enhance']).toBeUndefined();
  expect(submission.status()).toBe(422);
  await expect(page).toHaveURL(/\/client-capabilities\?mode=late-form$/);
  await expect(page.locator('#capability-status')).toHaveText('Submitted through enhancement');
  expect(
    await page.evaluate(() => (window as unknown as { __beforeLate?: string }).__beforeLate),
  ).toBeUndefined();
});

test('Counter omits optional context and keyed-list code used by separate islands', async ({
  page,
}) => {
  const manifest = await readClientManifest();
  const contextKey = chunkKeyByName(manifest, 'capability-context');
  const controlKey = chunkKeyByName(manifest, 'control');
  const contextUrl = publicClientUrl(manifest[contextKey]!.file);
  const controlUrl = publicClientUrl(manifest[controlKey]!.file);
  const counterClosure = staticClosure(manifest, ['note-counter']);
  const providerClosure = staticClosure(manifest, ['capability-provider']);
  expect(manifest[contextKey]!.file).not.toBe(manifest[controlKey]!.file);
  expect(counterClosure.keys.has(contextKey)).toBe(false);
  expect(counterClosure.keys.has(controlKey)).toBe(false);
  expect(providerClosure.keys.has(contextKey)).toBe(true);
  expect(providerClosure.keys.has(controlKey)).toBe(true);

  const scripts = requestedScripts(page);
  await page.goto('/client-capabilities?mode=island');
  await page.waitForFunction(() => customElements.get('note-counter') !== undefined);
  await page.locator('note-counter #increment').click();
  await expect(page.locator('note-counter #count')).toHaveText('1');
  await page.waitForLoadState('networkidle');
  expect(scripts).not.toContain(contextUrl);
  expect(scripts).not.toContain(controlUrl);

  scripts.length = 0;
  const response = await page.goto('/optional-capabilities');
  expect(response?.status()).toBe(200);
  await expect(page.locator('capability-reader output')).toHaveText('Copper');
  const list = page.locator('capability-provider li');
  await expect(list).toHaveText(['First item', 'Second item']);
  await list.first().evaluate((item) => item.setAttribute('data-before-reorder', ''));
  await page.getByRole('button', { name: 'Reverse list' }).click();
  await expect(list).toHaveText(['Second item', 'First item']);
  await expect(list.last()).toHaveAttribute('data-before-reorder', '');
  await page.waitForLoadState('networkidle');
  expect(scripts).toContain(contextUrl);
  expect(scripts).toContain(controlUrl);
});

test('a connected reader adopts its late-upgraded provider without remounting', async ({
  page,
}) => {
  const manifest = await readClientManifest();
  const providerUrl = publicClientUrl(entryByName(manifest, 'capability-provider').file);
  let releaseProvider!: () => void;
  const providerReleased = new Promise<void>((resolve) => {
    releaseProvider = resolve;
  });
  await page.route(`**${providerUrl}`, async (route) => {
    await providerReleased;
    await route.continue();
  });
  const requested = page.waitForRequest(
    (request) => new URL(request.url()).pathname === providerUrl,
  );

  const providerHost = page.locator('capability-provider');
  const output = providerHost.locator('capability-reader:not(#relocated) output');
  const relocated = page.locator('#relocated');
  try {
    await page.goto('/optional-capabilities', { waitUntil: 'domcontentloaded' });
    await requested;
    await page.waitForFunction(() => customElements.get('capability-reader') !== undefined);
    await expect(output).toHaveText('No label');
    await output.evaluate((node) => node.setAttribute('data-before-provider', ''));
    await providerHost.evaluate((host) => {
      const reader = document.createElement('capability-reader');
      reader.id = 'relocated';
      host.append(reader);
    });
    await expect(relocated.locator('output')).toHaveText('No label');
    await relocated.evaluate((host) => document.querySelector('main')!.append(host));
  } finally {
    releaseProvider();
  }
  await expect(output).toHaveText('Copper');
  await expect(output).toHaveAttribute('data-before-provider', '');
  await expect(relocated.locator('output')).toHaveText('No label');
  // A connected move preserves mounted state; reconnecting the reader inside
  // the provider runs the WCCG context-request against the upgraded provider.
  await relocated.evaluate((host) => {
    host.remove();
    document.querySelector('capability-provider')!.append(host);
  });
  await expect(relocated.locator('output')).toHaveText('Copper');

  const list = page.locator('capability-provider li');
  await expect(list).toHaveText(['First item', 'Second item']);
  await list.first().evaluate((item) => item.setAttribute('data-before-reorder', ''));
  await page.getByRole('button', { name: 'Reverse list' }).click();
  await expect(list).toHaveText(['Second item', 'First item']);
  await expect(list.last()).toHaveAttribute('data-before-reorder', '');
});

test('an offscreen SSG island waits to fetch its runtime until it enters the viewport', async ({
  page,
}) => {
  const manifest = await readClientManifest();
  const islandRecord = await readIslandManifest('/deferred-capability');
  const island = islandRecord?.islands.find((entry) => entry.tagName === 'deferred-counter');
  expect(island?.strategy).toBe('visible');
  const deferredEntry = entryByName(manifest, 'deferred-counter');
  expect(island?.chunkUrl).toBe(publicClientUrl(deferredEntry.file));
  const loader = entryByName(manifest, 'oe-island-loader');
  const loaderUrl = publicClientUrl(loader.file);
  const eager = staticClosure(manifest, ['oe-island-loader']);
  const deferredClosure = staticClosure(manifest, ['deferred-counter']);
  expect(deferredClosure.keys.has(entryKeyByName(manifest, 'oe-island-loader'))).toBe(false);
  const deferredUrls = new Set(
    [...deferredClosure.files].filter((file) => !eager.files.has(file)).map(publicClientUrl),
  );
  expect(deferredUrls.size).toBeGreaterThan(0);

  const scripts = requestedScripts(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const response = await page.goto('/deferred-capability');
  expect(response?.status()).toBe(200);
  const html = await response!.text();
  expect(html).toContain(`src="${loaderUrl}"`);
  expect(html).toContain(island!.chunkUrl);
  expect(html).toContain('data-oe-activate="visible"');
  expect(html).not.toContain('rel="modulepreload"');
  expect(html).not.toContain(`<script src="${island!.chunkUrl}"`);
  const host = page.locator('deferred-counter');
  expect((await host.boundingBox())?.y).toBeGreaterThan(720);
  await page.waitForLoadState('networkidle');
  expect(scripts).toContain(loaderUrl);
  for (const url of deferredUrls) expect(scripts).not.toContain(url);

  await host.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => customElements.get('deferred-counter') !== undefined);
  const button = host.getByRole('button');
  await button.click();
  await expect(button).toHaveText('Deferred count: 1');
  for (const url of deferredUrls) expect(scripts).toContain(url);
});
