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

test('legacy Beta 2 paths return 404 and /reference/errors redirects 301 to /errors/', async ({
  request,
}) => {
  const source = readFileSync(
    fileURLToPath(new URL('../dist-public/_redirects', import.meta.url)),
    'utf8',
  );
  const rules = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/));
  expect(rules).toEqual([
    ['/reference/errors', '/errors/', '301'],
    ['/reference/errors/', '/errors/', '301'],
    ['/zh/reference/errors', '/zh/errors/', '301'],
    ['/zh/reference/errors/', '/zh/errors/', '301'],
  ]);
  for (const [from, to] of [
    ['/reference/errors', '/errors/'],
    ['/reference/errors/', '/errors/'],
    ['/zh/reference/errors', '/zh/errors/'],
    ['/zh/reference/errors/', '/zh/errors/'],
  ]) {
    const response = await request.get(from, { maxRedirects: 0 });
    expect(response.status(), from).toBe(301);
    expect(response.headers()['location'], from).toBe(to);
  }
  for (const legacy of [
    '/guides/migration/',
    '/reference/compiler/',
    '/reference/protocol',
    '/guide/core-concepts/',
    '/architecture/',
    '/getting-started',
  ]) {
    const response = await request.get(legacy, { maxRedirects: 0 });
    expect(response.status(), legacy).toBe(404);
  }
  const blog = await request.get('/blog/why-build-a-new-web-components-framework/', {
    maxRedirects: 0,
  });
  expect(blog.status()).toBe(200);
});
