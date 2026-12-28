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
