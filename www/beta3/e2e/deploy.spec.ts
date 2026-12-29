import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test('deployment error document and robots answer with the right status and content', async ({
  request,
}) => {
  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain('Sitemap: https://openelement.org/sitemap.xml');

  const missing = await request.get('/a-page-that-does-not-exist');
  expect(missing.status()).toBe(404);
  const body = await missing.text();
  expect(body).toContain('Page not found');
  expect(body).toContain('name="robots" content="noindex"');

  const direct = await request.get('/404.html');
  expect(direct.status()).toBe(404);
  expect(await direct.text()).toContain('Page not found');
});

test('published pages expose complete social metadata and canonical URLs', async ({ page }) => {
  await page.goto('/core/components/');
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    'Components — openElement',
  );
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
    'content',
    'https://openelement.org/core/components/',
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://openelement.org/core/components/',
  );
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
    'href',
    'https://openelement.org/core/components/',
  );
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    'https://openelement.org/brand/og-default.png',
  );
});

test('legacy public documentation URLs redirect permanently to live targets', async ({
  request,
}) => {
  const source = readFileSync(
    fileURLToPath(new URL('../../dist-public/_redirects', import.meta.url)),
    'utf8',
  );
  const rules = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/));
  expect(rules.length).toBeGreaterThanOrEqual(80);
  for (const [from, to, status] of rules) {
    expect(status, from).toBe('301');
    const redirect = await request.get(from!, { maxRedirects: 0 });
    expect(redirect.status(), from).toBe(301);
    expect(redirect.headers().location, from).toBe(to);
    const target = await request.get(to!, { maxRedirects: 0 });
    expect(target.status(), `${from} -> ${to}`).toBe(200);
  }
  for (const from of [
    '/reference/compiler/',
    '/reference/protocol',
    '/reference/ui/',
    '/reference/create/',
    '/zh/reference/compiler/',
    '/guide/core-concepts/',
    '/guide/routing-and-data/',
    '/guide/lit-and-interop/',
    '/guide/getting-started',
    '/zh/guide/styling/',
    '/architecture/',
    '/zh/architecture/dsd/',
    '/getting-started',
  ]) {
    expect(
      rules.some(([source]) => source === from),
      from,
    ).toBe(true);
  }
});
