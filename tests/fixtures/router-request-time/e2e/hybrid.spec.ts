/**
 * Hybrid route (static GET + request-time POST) and enhanced/native form
 * behavior on the request-time fixture.
 */
import { expect, test } from '@playwright/test';
import { BASE, postForm, publicFileExists, readPublic } from './fixture-helpers.ts';

test.describe('hybrid page: static GET + request-time POST', () => {
  test('the hybrid GET is prerendered to a static artifact and dynamic /form is not', async ({
    request,
  }) => {
    expect(publicFileExists('guestbook/index.html')).toBe(true);
    const artifact = readPublic('guestbook/index.html');
    expect(artifact).toContain('hybrid guestbook');
    expect(artifact).toContain('data-oe-enhance');
    expect(publicFileExists('form/index.html')).toBe(false);
    expect(publicFileExists('form.html')).toBe(false);

    const response = await request.get('/guestbook');
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe(artifact);
    expect(response.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
    expect(response.headers()['x-fixture-middleware']).toBeUndefined();
    expect(response.headers()['content-security-policy']).toBeUndefined();

    // Query strings on a static artifact are not personalized at runtime.
    const withQuery = await request.get('/guestbook?posted=static-check');
    expect(withQuery.status()).toBe(200);
    expect(await withQuery.text()).toBe(artifact);

    const dynamic = await request.get('/form');
    expect(dynamic.status()).toBe(200);
    expect(dynamic.headers()['cache-control']).toBe('private, no-cache');
    expect(dynamic.headers()['content-security-policy']).toContain("default-src 'self'");
    expect(await dynamic.text()).toContain('data-oe-enhance');
  });

  test('POST to the hybrid path validates 422 and redirects 303 with no-store', async ({
    request,
  }) => {
    const invalid = await postForm(request, '/guestbook', { note: '  ' }, { maxRedirects: 0 });
    expect(invalid.status()).toBe(422);
    expect(invalid.headers()['cache-control']).toBe('no-store');
    expect(invalid.headers()['content-type']).toContain('text/html');
    const invalidHtml = await invalid.text();
    expect(invalidHtml).toContain('note is required');
    expect(invalidHtml).toContain('role="alert"');

    const valid = await postForm(
      request,
      '/guestbook',
      { note: 'hello-hybrid' },
      { maxRedirects: 0 },
    );
    expect(valid.status()).toBe(303);
    expect(valid.headers()['location']).toBe('/guestbook?posted=hello-hybrid');
    expect(valid.headers()['cache-control']).toBe('no-store');
    expect(await valid.text()).toBe('');

    // The PRG target is the static artifact, so it does not personalize.
    const echo = await request.get('/guestbook?posted=hello-hybrid');
    expect(echo.status()).toBe(200);
    expect(echo.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
    const echoHtml = await echo.text();
    expect(echoHtml).toContain('hybrid guestbook');
    expect(echoHtml).not.toContain('echo=hello-hybrid');
  });

  test('the enhanced Form on the hybrid page morphs in place and updates the URL', async ({
    page,
  }) => {
    await page.goto('/guestbook');
    await page.evaluate(() => {
      (window as unknown as { __alive?: string }).__alive = 'yes';
    });
    await page.click('#submit');
    await expect(page.locator('#error')).toHaveText('note is required');
    expect(new URL(page.url()).pathname).toBe('/guestbook');
    expect(await page.evaluate(() => (window as unknown as { __alive?: string }).__alive)).toBe(
      'yes',
    );

    await page.fill('#note', 'enhanced-hybrid');
    await page.click('#submit');
    await page.waitForURL('**/guestbook?posted=enhanced-hybrid');
    // The final GET is served from the static artifact; the echo stays at its
    // build-time value while the enhanced client still updates the URL.
    await expect(page.locator('#echo')).toHaveText('echo=');
    await expect(page.locator('#error')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __alive?: string }).__alive)).toBe(
      'yes',
    );
  });

  test('the full form loop works with JavaScript disabled', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto('/guestbook');
      await page.fill('#note', 'no-js-hybrid');
      await page.click('#submit');
      await page.waitForURL('**/guestbook?posted=no-js-hybrid');
      await expect(page.locator('#guestbook-marker')).toHaveText('hybrid guestbook');
      await expect(page.locator('#echo')).toHaveText('echo=');

      await page.goto('/guestbook');
      await page.click('#submit');
      await expect(page.locator('#error')).toHaveText('note is required');
      expect(new URL(page.url()).pathname).toBe('/guestbook');
    } finally {
      await context.close();
    }
  });

  test('enhanced header still receives clean-slate HTML (no JSON ActionResult union)', async ({
    request,
  }) => {
    const failure = await postForm(
      request,
      '/form',
      { message: '' },
      { headers: { 'x-openelement-enhance': '1' }, maxRedirects: 0 },
    );
    expect(failure.status()).toBe(422);
    expect(failure.headers()['content-type']).toContain('text/html');
    expect(failure.headers()['cache-control']).toBe('no-store');
    const failureHtml = await failure.text();
    expect(failureHtml).toContain('message is required');
    expect(failureHtml).toContain('data-oe-enhance');
    expect(failureHtml).not.toContain('"type":"failure"');

    const success = await postForm(
      request,
      '/form',
      { message: 'hello' },
      { headers: { 'x-openelement-enhance': '1' }, maxRedirects: 0 },
    );
    expect(success.status()).toBe(303);
    expect(success.headers()['location']).toBe('/form?echoed=hello');
    expect(success.headers()['cache-control']).toBe('no-store');
    expect(await success.text()).toBe('');
  });

  test('CSRF rejects cross-origin and origin-less POSTs, accepts same-origin', async ({
    request,
  }) => {
    for (const options of [
      { origin: 'https://evil.example', maxRedirects: 0 },
      { origin: null, maxRedirects: 0 },
    ] as const) {
      const rejected = await postForm(request, '/guestbook', { note: 'csrf-check' }, options);
      expect(rejected.status()).toBe(403);
      expect(rejected.headers()['content-type']).toContain('application/problem+json');
      expect(rejected.headers()['location']).toBeUndefined();
      const body = (await rejected.json()) as { title?: string; detail?: string };
      expect(body.title).toBe('Forbidden');
      expect(body.detail).toBe('Cross-site request rejected');
    }

    const accepted = await postForm(
      request,
      '/guestbook',
      { note: 'csrf-check' },
      { origin: BASE, maxRedirects: 0 },
    );
    expect(accepted.status()).toBe(303);
    expect(accepted.headers()['location']).toBe('/guestbook?posted=csrf-check');
  });
});
