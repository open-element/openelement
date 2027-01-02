/**
 * Request-time rendering, action protocol, enhanced/native forms, params,
 * validation recipes, middleware and island scheduling for the clean-slate
 * Beta 4 fixture.
 */
import { expect, test } from '@playwright/test';
import {
  BASE,
  islandClientPath,
  postForm,
  publicFileExists,
  rawHttpGet,
  readPublic,
  waitForTagsDefined,
} from './fixture-helpers.ts';

test.describe('request-time rendering', () => {
  test('dynamic routes render per request and hydrate islands', async ({ request, page }) => {
    expect(publicFileExists('live/index.html')).toBe(false);
    const first = await request.get('/live?x=first');
    const second = await request.get('/live?x=second');
    expect(first.status()).toBe(200);
    expect(second.status()).toBe(200);
    expect(first.headers()['cache-control']).toBe('private, no-cache');
    expect(second.headers()['cache-control']).toBe('private, no-cache');
    const firstHtml = await first.text();
    const secondHtml = await second.text();
    expect(firstHtml).toContain('x=first');
    expect(firstHtml).not.toContain('x=second');
    expect(secondHtml).toContain('x=second');
    expect(secondHtml).not.toContain('x=first');
    const firstNonce = /id="nonce">nonce=(\d+)</.exec(firstHtml)?.[1];
    const secondNonce = /id="nonce">nonce=(\d+)</.exec(secondHtml)?.[1];
    expect(firstNonce).toBeTruthy();
    expect(secondNonce).toBeTruthy();
    expect(Number(secondNonce)).toBeGreaterThan(Number(firstNonce));
    expect(firstHtml).toContain('<live-counter');

    await page.goto('/live?x=42');
    await expect(page.locator('#x-value')).toHaveText('x=42');
    await expect(page.locator('#nonce')).toHaveText(/^nonce=\d+$/);
    const counter = page.locator('live-counter');
    await expect(counter).toHaveAttribute('data-counter-ready', '1', { timeout: 10_000 });
    await counter.locator('#increment').click();
    await expect(counter.locator('#count')).toHaveText('1');
    await counter.locator('#increment').click();
    await expect(counter.locator('#count')).toHaveText('2');
  });

  test('the static home page is prerendered and ships zero scripts', async ({
    request,
    browser,
  }) => {
    expect(publicFileExists('index.html')).toBe(true);
    const response = await request.get('/');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
    expect(response.headers()['x-fixture-middleware']).toBeUndefined();
    const html = await response.text();
    expect(html).toBe(readPublic('index.html'));
    expect(html).toContain('request-time fixture home');
    expect(html).not.toContain('<script');

    const context = await browser.newContext();
    const page = await context.newPage();
    const scripts: string[] = [];
    page.on('request', (request_) => {
      if (request_.resourceType() === 'script') scripts.push(request_.url());
    });
    try {
      await page.goto('/', { waitUntil: 'load' });
      await expect(page.locator('#home-marker')).toHaveText('request-time fixture home');
      expect(scripts).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('async loaders settle before rendering awaited markers', async ({ request }) => {
    expect(publicFileExists('awaited/index.html')).toBe(false);
    const response = await request.get('/awaited');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-cache');
    const html = await response.text();
    expect(html).toContain('id="awaited-marker">awaited-settled-value</p>');
    expect(html).toContain('id="awaited-prop-marker">awaited-prop-settled-value</p>');
    expect(html).not.toContain('[object Promise]');
  });

  test('stream=true streams a dynamic document in order and hydrates', async ({ page }) => {
    expect(publicFileExists('stream/index.html')).toBe(false);
    const raw = await rawHttpGet('/stream');
    expect(raw.status).toBe(200);
    expect(raw.headers['transfer-encoding']).toBe('chunked');
    expect(raw.headers['content-length']).toBeUndefined();
    const full = raw.chunks.join('');
    expect(full.indexOf('<!doctype html>')).toBe(0);
    expect(full.indexOf('</head>')).toBeGreaterThan(-1);
    expect(full.indexOf('stream body chunk')).toBeGreaterThan(full.indexOf('</head>'));
    expect(full.indexOf('</body></html>')).toBeGreaterThan(full.indexOf('stream body chunk'));
    // Streaming must not be buffered into one giant response chunk by the
    // middleware that injects the CSP nonce.
    expect(raw.chunks.length).toBeGreaterThan(1);
    expect(raw.chunks[0]).toContain('</head>');
    expect(raw.chunks[0]).not.toContain('stream body chunk');

    await page.goto('/stream', { waitUntil: 'load' });
    await expect(page.locator('#stream-marker')).toHaveText('stream body chunk');
    const counter = page.locator('live-counter');
    await expect(counter).toHaveAttribute('data-counter-ready', '1', { timeout: 10_000 });
    await counter.locator('#increment').click();
    await expect(counter.locator('#count')).toHaveText('1');
  });
});

test.describe('action protocol', () => {
  test('native POST returns 422 HTML on failure and 303 PRG on success', async ({ request }) => {
    const failure = await postForm(request, '/form', { message: '   ' }, { maxRedirects: 0 });
    expect(failure.status()).toBe(422);
    expect(failure.headers()['cache-control']).toBe('no-store');
    expect(failure.headers()['content-type']).toContain('text/html');
    expect(await failure.text()).toContain('message is required');

    const success = await postForm(request, '/form', { message: 'hello' }, { maxRedirects: 0 });
    expect(success.status()).toBe(303);
    expect(success.headers()['location']).toBe('/form?echoed=hello');
    expect(success.headers()['cache-control']).toBe('no-store');
    expect(await success.text()).toBe('');
  });

  test('ping action covers raw Response, explicit redirect statuses, 422 and throw', async ({
    request,
  }) => {
    const raw = await postForm(request, '/ping', { intent: 'raw' }, { maxRedirects: 0 });
    expect(raw.status()).toBe(200);
    expect(raw.headers()['content-type']).toContain('text/html');
    expect(await raw.text()).toContain('<h1>raw</h1>');

    const moved307 = await postForm(request, '/ping', { intent: 'mv307' }, { maxRedirects: 0 });
    expect(moved307.status()).toBe(307);
    expect(moved307.headers()['location']).toBe('/ping?moved=1');

    const missing = await postForm(request, '/ping', {}, { maxRedirects: 0 });
    expect(missing.status()).toBe(422);
    expect(await missing.text()).toContain('intent missing');

    const ping = await postForm(request, '/ping', { intent: 'ping' }, { maxRedirects: 0 });
    expect(ping.status()).toBe(303);
    expect(ping.headers()['location']).toBe('/ping?moved=ping');

    const boom = await postForm(request, '/ping', { intent: 'boom' }, { maxRedirects: 0 });
    expect(boom.status()).toBe(500);
    const boomHtml = await boom.text();
    expect(boomHtml).toContain('<h1>500</h1>');
    expect(boomHtml).toContain('Internal Server Error');
    expect(boomHtml).not.toContain('boom-action');
  });

  test('error boundaries answer 500 without leaking thrown internals', async ({ request }) => {
    for (const response of [
      await request.get('/boom'),
      await postForm(request, '/boom', {}, { maxRedirects: 0 }),
    ]) {
      expect(response.status()).toBe(500);
      expect(response.headers()['cache-control']).toBe('no-store');
      const html = await response.text();
      expect(html).toContain('500 Internal Server Error');
      expect(html).toContain('boom boundary');
      expect(html).not.toContain('boom-loader');
      expect(html).not.toContain('boom-action');
    }
  });

  test('loader redirect and Response short-circuit work; styled 404 handles unmatched paths', async ({
    request,
  }) => {
    const redirect = await request.get('/unstable?kind=redirect', { maxRedirects: 0 });
    expect(redirect.status()).toBe(303);
    expect(redirect.headers()['location']).toBe('/live?x=from-loader');
    expect(redirect.headers()['cache-control']).toBe('no-store');

    const missing = await request.get('/unstable?kind=missing');
    expect(missing.status()).toBe(404);
    expect(missing.headers()['cache-control']).toBe('no-store');
    expect(await missing.text()).toContain('loader response short-circuit');

    const ok = await request.get('/unstable');
    expect(ok.status()).toBe(200);
    expect(await ok.text()).toContain('<p id="unstable-kind">ok</p>');

    for (const path of ['/does-not-exist', '/404']) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
      expect(response.headers()['cache-control']).toBe('no-store');
      const html = await response.text();
      expect(html).toContain('styled not found');
      expect(html).toContain('id="styled-404"');
    }
  });

  test('HTTP method guards and query strings are not named actions', async ({ request }) => {
    const postLive = await postForm(request, '/live', { x: '1' }, { maxRedirects: 0 });
    expect(postLive.status()).toBe(405);
    expect(postLive.headers()['allow']).toBe('GET, HEAD');

    const putForm = await request.put('/form', { headers: { origin: BASE }, data: 'x=1' });
    expect(putForm.status()).toBe(405);
    expect(putForm.headers()['allow']).toBe('GET, HEAD, POST');

    const badQuery = await postForm(
      request,
      '/form?/constructor',
      { message: 'x' },
      { maxRedirects: 0 },
    );
    expect(badQuery.status()).toBe(303);
    expect(badQuery.headers()['location']).toBe('/form?echoed=x');

    const emptyQuery = await postForm(
      request,
      '/form?/toString',
      { message: '' },
      { maxRedirects: 0 },
    );
    expect(emptyQuery.status()).toBe(422);
    expect(await emptyQuery.text()).toContain('message is required');
  });
});

test.describe('forms', () => {
  test('the full form loop works with JavaScript disabled', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto('/form');
      await page.fill('#message', 'no-js-works');
      await page.click('#submit');
      await page.waitForURL('**/form?echoed=no-js-works');
      await expect(page.locator('#echo')).toHaveText('echo=no-js-works');

      await page.goto('/form');
      await page.click('#submit');
      await expect(page.locator('#error')).toHaveText('message is required');
      expect(new URL(page.url()).pathname).toBe('/form');
    } finally {
      await context.close();
    }
  });

  test('enhanced form 422 morphs in place, preserves ignored nodes, focus and restores aria-busy', async ({
    page,
  }) => {
    await page.route('**/form', async (route) => {
      if (route.request().method() === 'POST') {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      await route.continue();
    });
    await page.goto('/form');
    await page.evaluate(() => {
      (window as unknown as { __alive?: string }).__alive = 'yes';
    });
    const counter = page.locator('live-counter');
    await expect(counter).toHaveAttribute('data-counter-ready', '1', { timeout: 10_000 });
    await counter.locator('#increment').click();
    await expect(counter.locator('#count')).toHaveText('1');

    await page.locator('#preserved-details summary').click();
    await expect(page.locator('#preserved-details')).toHaveAttribute('open', '');
    await page.fill('#preserved-input', 'kept-value');
    await page.evaluate(() => {
      (window as unknown as { __preserved?: Element }).__preserved =
        document.querySelector('#preserved-widget')!;
    });
    await page.locator('#message').focus();
    const responsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === '/form',
    );
    await page.keyboard.press('Enter');
    await expect(page.locator('form[aria-busy="true"]')).toBeVisible();
    const response = await responsePromise;
    expect(response.status()).toBe(422);
    expect(response.request().headers()['x-openelement-enhance']).toBe('1');
    expect(response.request().isNavigationRequest()).toBe(false);

    await expect(page.locator('#error')).toHaveText('message is required');
    await expect(page.locator('#error')).toHaveAttribute('role', 'alert');
    expect(new URL(page.url()).pathname).toBe('/form');
    expect(await page.evaluate(() => (window as unknown as { __alive?: string }).__alive)).toBe(
      'yes',
    );
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('message');
    await expect(page.locator('form[aria-busy="true"]')).toHaveCount(0);

    const preserved = await page.evaluate(() => {
      const widget = document.querySelector('#preserved-widget');
      const details = document.querySelector('#preserved-details') as HTMLDetailsElement | null;
      const input = document.querySelector('#preserved-input') as HTMLInputElement | null;
      return {
        sameNode: widget === (window as unknown as { __preserved?: Element }).__preserved,
        detailsOpen: details?.open ?? false,
        inputValue: input?.value ?? null,
      };
    });
    expect(preserved).toEqual({ sameNode: true, detailsOpen: true, inputValue: 'kept-value' });

    const freshCounter = page.locator('live-counter');
    await expect(freshCounter).toHaveAttribute('data-counter-ready', '1', { timeout: 10_000 });
    await freshCounter.locator('#increment').click();
    await expect(freshCounter.locator('#count')).toHaveText('1');
    await page.unroute('**/form');
  });

  test('enhanced PRG morph updates the URL, head, announcer, focus and scroll', async ({
    page,
  }) => {
    await page.goto('/form');
    await page.evaluate(() => {
      (window as unknown as { __alive?: string }).__alive = 'yes';
      document.body.style.minHeight = '3000px';
      window.scrollTo(0, 500);
    });
    await expect(page.locator('live-counter')).toHaveAttribute('data-counter-ready', '1', {
      timeout: 10_000,
    });
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(400);
    await page.fill('#message', 'enhanced-path');
    await page.locator('#message').focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/form?echoed=enhanced-path');
    await expect(page.locator('#echo')).toHaveText('echo=enhanced-path');
    await expect(page.locator('#error')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __alive?: string }).__alive)).toBe(
      'yes',
    );
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toMatch(/^(MAIN|H1)$/);
    await page.waitForFunction(
      () => {
        const announcer = document.getElementById('oe-route-announcer');
        return (
          announcer?.getAttribute('role') === 'status' &&
          announcer?.getAttribute('aria-live') === 'polite' &&
          (announcer.textContent ?? '').trim().length > 0
        );
      },
      undefined,
      { timeout: 3000 },
    );
  });

  test('fragment survives a same-page 422 morph', async ({ page }) => {
    await page.goto('/form#top');
    await page.locator('#message').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#error')).toHaveText('message is required');
    expect(new URL(page.url()).hash).toBe('#top');
  });

  test('delayed form submission can be cancelled locally without fetch', async ({ page }) => {
    await page.goto('/form');
    await page.locator('live-counter').waitFor({ state: 'attached' });
    const calls = await page.locator('form').evaluate((node) => {
      const original = window.fetch;
      let count = 0;
      window.fetch = (...args: Parameters<typeof fetch>) => {
        count += 1;
        return original(...args);
      };
      try {
        node.addEventListener('submit', (event) => event.preventDefault(), { once: true });
        (node as HTMLFormElement).requestSubmit();
        return count;
      } finally {
        window.fetch = original;
      }
    });
    expect(calls).toBe(0);
  });

  test('morph-ignore preserves native state on /regions and fresh islands still hydrate', async ({
    page,
  }) => {
    await page.goto('/regions');
    await page.evaluate(() => {
      (window as unknown as { __alive?: string }).__alive = 'yes';
    });
    await page.locator('#preserved-details summary').click();
    await expect(page.locator('#preserved-details')).toHaveAttribute('open', '');
    const counter = page.locator('live-counter');
    await expect(counter).toHaveAttribute('data-counter-ready', '1', { timeout: 10_000 });
    await counter.locator('#increment').click();
    await expect(counter.locator('#count')).toHaveText('1');

    await page.click('#submit');
    await expect(page.locator('#error')).toHaveText('message is required');
    await expect(page.locator('#banner')).toHaveText('echo=');
    await expect(page.locator('#preserved-details')).toHaveAttribute('open', '');
    expect(await page.locator('#preserved').getAttribute('data-oe-morph-ignore')).toBe('keep');
    expect(await page.evaluate(() => (window as unknown as { __alive?: string }).__alive)).toBe(
      'yes',
    );
    const freshCounter = page.locator('live-counter');
    await expect(freshCounter).toHaveAttribute('data-counter-ready', '1', { timeout: 10_000 });
    await freshCounter.locator('#increment').click();
    await expect(freshCounter.locator('#count')).toHaveText('1');
  });

  test('explicit form action and imported enhanced components work', async ({ page }) => {
    await page.goto('/shared');
    await page.evaluate(() => {
      (window as unknown as { __stillHere?: number }).__stillHere = 1;
    });
    const post = page.waitForResponse((response) => response.request().method() === 'POST');
    await page.click('#shared-submit');
    const response = await post;
    expect(response.status()).toBe(422);
    await expect(page.locator('#error')).toHaveText('message is required');
    expect(new URL(page.url()).pathname).toBe('/form');
    expect(
      await page.evaluate(() => (window as unknown as { __stillHere?: number }).__stillHere),
    ).toBe(1);
  });

  test('the enhanced submit includes the submitter name/value', async ({ page }) => {
    await page.goto('/ping');
    await page.evaluate(() => {
      (window as unknown as { __alive?: string }).__alive = 'yes';
    });
    const post = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === '/ping',
    );
    await page.click('#ping');
    const response = await post;
    expect(response.status()).toBe(303);
    expect(response.request().postData() ?? '').toContain('intent=ping');
    await page.waitForURL('**/ping?moved=ping');
    await expect(page.locator('#moved')).toHaveText('moved=ping');
    await expect(page.locator('#intent-error')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __alive?: string }).__alive)).toBe(
      'yes',
    );

    const toForm = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === '/form',
    );
    await page.click('#to-form');
    expect((await toForm).status()).toBe(422);
    await expect(page.locator('#error')).toHaveText('message is required');
    expect(new URL(page.url()).pathname).toBe('/form');
    expect(await page.evaluate(() => (window as unknown as { __alive?: string }).__alive)).toBe(
      'yes',
    );
  });

  test('enhanced list morph reorders rows and hydrates fresh islands', async ({ page }) => {
    await page.goto('/items');
    await waitForTagsDefined(page, ['live-counter']);
    await expect(page.locator('live-counter[data-counter-ready="1"]')).toHaveCount(2, {
      timeout: 10_000,
    });
    const rows = page.locator('ul > li');
    await expect(rows.locator('span.row-label')).toHaveText(['a', 'b']);
    await rows.nth(0).locator('#increment').click();
    await expect(rows.nth(0).locator('#count')).toHaveText('1');
    await expect(rows.nth(1).locator('#count')).toHaveText('0');

    await page.click('#prepend');
    await page.waitForURL(
      (url) => url.pathname === '/items' && url.searchParams.get('items') === 'new,a,b',
    );
    await expect(rows.locator('span.row-label')).toHaveText(['new', 'a', 'b']);
    await expect(page.locator('live-counter[data-counter-ready="1"]')).toHaveCount(3, {
      timeout: 10_000,
    });
    await rows.nth(0).locator('#increment').click();
    await expect(rows.nth(0).locator('#count')).toHaveText('1');

    await page.click('#reverse');
    await page.waitForURL(
      (url) => url.pathname === '/items' && url.searchParams.get('items') === 'b,a,new',
    );
    await expect(rows.locator('span.row-label')).toHaveText(['b', 'a', 'new']);
    await expect(page.locator('live-counter[data-counter-ready="1"]')).toHaveCount(3, {
      timeout: 10_000,
    });
    await rows.nth(2).locator('#increment').click();
    await expect(rows.nth(2).locator('#count')).toHaveText('1');
  });
});

test.describe('validation recipes', () => {
  test('zod recipe: 422 with escaped echo, then PRG success', async ({ request }) => {
    const failure = await postForm(
      request,
      '/register',
      { email: 'not-an-email' },
      { maxRedirects: 0 },
    );
    expect(failure.status()).toBe(422);
    expect(failure.headers()['cache-control']).toBe('no-store');
    expect(await failure.text()).toContain('a valid email is required');

    const xss = await postForm(
      request,
      '/register',
      { email: '"><img src=x onerror=alert(1)>' },
      { maxRedirects: 0 },
    );
    expect(xss.status()).toBe(422);
    const xssHtml = await xss.text();
    expect(xssHtml).not.toContain('<img src=x');
    expect(xssHtml).toContain('&lt;img');

    const success = await postForm(
      request,
      '/register',
      { email: 'ada@example.com' },
      { maxRedirects: 0 },
    );
    expect(success.status()).toBe(303);
    expect(success.headers()['location']).toBe('/register?welcome=ada%40example.com');

    const welcome = await request.get('/register?welcome=ada%40example.com');
    expect(await welcome.text()).toContain('welcome=ada@example.com');
  });

  test('valibot recipe: 422 with the library message, then PRG success', async ({ request }) => {
    const failure = await postForm(request, '/subscribe', { email: 'nope' }, { maxRedirects: 0 });
    expect(failure.status()).toBe(422);
    expect(failure.headers()['cache-control']).toBe('no-store');
    expect(await failure.text()).toContain('a valid email is required');

    const success = await postForm(
      request,
      '/subscribe',
      { email: 'grace@example.com' },
      { maxRedirects: 0 },
    );
    expect(success.status()).toBe(303);
    expect(success.headers()['location']).toBe('/subscribe?welcome=grace%40example.com');

    const welcome = await request.get('/subscribe?welcome=grace%40example.com');
    expect(await welcome.text()).toContain('welcome=grace@example.com');
  });
});

test.describe('param routes', () => {
  test('GET /item/:id renders params.id per request', async ({ request }) => {
    const first = await request.get('/item/42');
    expect(first.status()).toBe(200);
    expect(first.headers()['cache-control']).toBe('private, no-cache');
    expect(await first.text()).toContain('id=42');

    const second = await request.get('/item/7');
    const secondHtml = await second.text();
    expect(secondHtml).toContain('id=7');
    expect(secondHtml).not.toContain('id=42');

    const unmatched = await request.get('/item');
    expect(unmatched.status()).toBe(404);
  });

  test('POST /item/:id validates 422 and redirects 303 to the same item', async ({ request }) => {
    const invalid = await postForm(request, '/item/42', { note: '  ' }, { maxRedirects: 0 });
    expect(invalid.status()).toBe(422);
    const invalidHtml = await invalid.text();
    expect(invalidHtml).toContain('note is required');
    expect(invalidHtml).toContain('id=42');

    const valid = await postForm(request, '/item/42', { note: 'hello-item' }, { maxRedirects: 0 });
    expect(valid.status()).toBe(303);
    expect(valid.headers()['location']).toBe('/item/42?noted=hello-item');
  });
});

test.describe('middleware chain', () => {
  test('outer/inner layers wrap the response and the third-party cookie parser runs', async ({
    request,
  }) => {
    const response = await request.get('/live?x=mw', {
      headers: { cookie: 'fixture-proof=abc123' },
    });
    expect(response.status()).toBe(200);
    const layers = (response.headers()['x-fixture-middleware'] ?? '')
      .split(',')
      .map((s) => s.trim());
    expect(layers).toEqual(expect.arrayContaining(['outer', 'inner']));
    expect(response.headers()['x-fixture-cookie-proof']).toBe('abc123');
    expect(response.headers()['content-security-policy']).toContain("default-src 'self'");
  });

  test('inner short-circuit bypasses downstream middleware and throwing middleware is contained', async ({
    request,
  }) => {
    const short = await request.get('/live?mw-short');
    expect(short.status()).toBe(418);
    expect(await short.text()).toBe('fixture short-circuit');
    const shortLayers = (short.headers()['x-fixture-middleware'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    expect(shortLayers).toEqual(['outer']);
    expect(short.headers()['content-security-policy']).toBeUndefined();

    const boom = await request.get('/live?mw-boom');
    expect(boom.status()).toBe(500);
    const html = await boom.text();
    expect(html).toContain('Internal Server Error');
    expect(html).not.toContain('fixture middleware boom');
  });
});

test('client:visible island inside a tall page loads only on intersection', async ({ page }) => {
  const chunkPath = islandClientPath('visible-probe');
  const chunkRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === chunkPath) chunkRequests.push(request.url());
  });
  await page.goto('/visible-probe', { waitUntil: 'load' });
  const probe = page.locator('visible-probe');
  await expect(probe).toBeAttached();
  const before = await page.evaluate(() => {
    const host = document.querySelector('visible-probe');
    const rect = host?.getBoundingClientRect();
    return {
      top: rect?.top ?? 0,
      viewportHeight: window.innerHeight,
      hydrated: host?.getAttribute('data-hydrated') ?? null,
      defined: customElements.get('visible-probe') !== undefined,
    };
  });
  expect(before.top).toBeGreaterThan(before.viewportHeight);
  expect(before.hydrated).toBeNull();
  expect(before.defined).toBe(false);
  expect(chunkRequests).toEqual([]);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(probe).toHaveAttribute('data-hydrated', '1', { timeout: 10_000 });
  await expect(probe.locator('#visible-probe-marker')).toHaveText('probe');
  expect(chunkRequests).toHaveLength(1);
  expect(pageErrors).toEqual([]);
});
