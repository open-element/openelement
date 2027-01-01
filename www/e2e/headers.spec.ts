import { expect, test } from '@playwright/test';

/**
 * The E2E server applies the shipped `_headers` file, so these tests exercise
 * the real CSP and cache policy in a browser rather than a permissive local
 * default. A CSP violation is a hard failure: the site ships no inline script
 * and no inline styles; DSD stylesheets are external same-origin links.
 */
test('the shipped CSP and security headers hold on every page without violations', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (globalThis as { __cspViolations?: string[] }).__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      (globalThis as { __cspViolations?: string[] }).__cspViolations?.push(
        event.violatedDirective + ' ' + event.blockedURI,
      );
    });
  });
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));

  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  const headers = response!.headers();
  expect(headers['content-security-policy']).toContain("default-src 'self'");
  expect(headers['content-security-policy']).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(headers['content-security-policy']).toContain("style-src 'self'");
  expect(headers['content-security-policy']).not.toContain("style-src 'self' 'unsafe-inline'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).not.toContain("script-src 'self' 'unsafe-inline'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['permissions-policy']).toContain('camera=()');
  expect(headers['strict-transport-security']).toContain('max-age=31536000');

  // Exercise the live island, the X-Ray tabs and the theme switch under CSP.
  await page.locator('oe-hero-island #hero-project').fill('docs-site');
  await page.locator('oe-hero-island button[value="http"]').click();
  await page.locator('oe-hero-island button[value="pnpm"]').click();
  await expect(page.locator('oe-hero-island output')).toHaveText(
    'pnpm create @openelement docs-site --template http',
  );
  await page.locator('label[for="xray-tab-dsd"]').click();
  await expect(page.locator('#xray-tab-dsd')).toBeChecked();
  await expect(page.locator('[data-xray-panel="dsd"]')).toBeVisible();
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  await expect
    .poll(
      () =>
        page.evaluate(() => (globalThis as { __cspViolations?: string[] }).__cspViolations ?? []),
      { timeout: 5_000 },
    )
    .toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('Pagefind search works under the shipped CSP and cache rules are per asset class', async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    (globalThis as { __cspViolations?: string[] }).__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      (globalThis as { __cspViolations?: string[] }).__cspViolations?.push(
        event.violatedDirective + ' ' + event.blockedURI,
      );
    });
  });
  await page.goto('/core/components/');
  await page.getByRole('button', { name: 'Search docs' }).click();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() =>
      page.evaluate(() => (globalThis as { __cspViolations?: string[] }).__cspViolations ?? []),
    )
    .toEqual([]);

  const home = await request.get('/');
  expect(home.headers()['cache-control'] ?? '').not.toContain('immutable');
  const homeHtml = await home.text();
  const cssSrc = /<link rel="stylesheet" href="(\/assets\/site\.[^"]+\.css)" \/>/.exec(
    homeHtml,
  )?.[1];
  expect(cssSrc).toBeTruthy();
  const css = await request.get(cssSrc!);
  expect(css.status()).toBe(200);
  expect(css.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  expect((await request.get('/site.css')).status()).toBe(404);
  const heroCssSrc = /<link rel="stylesheet" href="(\/assets\/oe-hero-island\.[^"]+\.css)">/.exec(
    homeHtml,
  )?.[1];
  expect(heroCssSrc).toBeTruthy();
  const heroCss = await request.get(heroCssSrc!);
  expect(heroCss.status()).toBe(200);
  expect(heroCss.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  expect((await request.get('/assets/oe-hero-island.css')).status()).toBe(404);
  const searchSrc = /<script[^>]+src="(\/assets\/search\.[^"]+\.js)"/.exec(homeHtml)?.[1];
  expect(searchSrc).toBeTruthy();
  const script = await request.get(searchSrc!);
  expect(script.status()).toBe(200);
  expect(script.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  const preferenceSrc = /<script[^>]+src="(\/assets\/preference\.[^"]+\.js)"/.exec(homeHtml)?.[1];
  expect(preferenceSrc).toBeTruthy();
  const preference = await request.get(preferenceSrc!);
  expect(preference.status()).toBe(200);
  expect(preference.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  expect((await preference.text()).length).toBeLessThan(600);
  const legacy = await request.get('/search.js');
  expect(legacy.status()).toBe(404);
  const pagefind = await request.get('/pagefind/pagefind.js');
  expect(pagefind.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
  const clientSrc = /<script type="module" src="([^"]+)"/.exec(homeHtml)?.[1];
  expect(clientSrc).toMatch(/^\/client\/islands\/client-[^/]+\.js$/);
  const client = await request.get(clientSrc!);
  expect(client.status()).toBe(200);
  expect(client.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
});
