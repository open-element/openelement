import { expect, test } from '@playwright/test';
import { BASE, postForm } from './fixture-helpers.ts';

test('the browser carries the action cookie through PRG, isolated from a fresh context', async ({
  browser,
}) => {
  const signedIn = await browser.newContext({ javaScriptEnabled: false });
  const anonymous = await browser.newContext({ javaScriptEnabled: false });

  try {
    const page = await signedIn.newPage();
    await page.goto('/set-header');
    await expect(page.locator('#identity')).toHaveText('anonymous');
    const posted = page.waitForResponse((response) => response.request().method() === 'POST');
    await page.getByRole('button', { name: 'go' }).click();
    const redirect = await posted;
    expect(redirect.status()).toBe(303);
    expect(await redirect.headerValue('cache-control')).toBe('no-store');
    await expect(page).toHaveURL(/\/set-header\?done=1$/);
    await expect(page.locator('#identity')).toHaveText('session');
    expect(await signedIn.cookies(page.url())).toEqual([
      expect.objectContaining({
        name: 'oe_session',
        value: 'stub-ok',
        httpOnly: true,
        path: '/',
        sameSite: 'Lax',
      }),
    ]);

    const other = await anonymous.newPage();
    const response = await other.goto(page.url());
    expect(await response?.headerValue('cache-control')).toBe('private, no-cache');
    await expect(other.locator('#identity')).toHaveText('anonymous');
    await expect(page.locator('#identity')).toHaveText('session');
  } finally {
    await Promise.all([signedIn.close(), anonymous.close()]);
  }
});

test('identity loader resolves bearer, session and anonymous without leaking the token', async ({
  request,
}) => {
  const token = 'proof-secret-token-123';
  const bearer = await request.get('/set-header?done=1', {
    headers: { 'x-proof-env-token': token, authorization: `Bearer ${token}` },
  });
  expect(bearer.status()).toBe(200);
  expect(bearer.headers()['cache-control']).toBe('private, no-cache');
  expect(bearer.headers()['set-cookie']).toBeUndefined();
  const bearerHtml = await bearer.text();
  expect(bearerHtml).toContain('<p id="identity">bearer</p>');
  expect(bearerHtml).toContain('<p id="done">done=1</p>');
  expect(bearerHtml).not.toContain(token);

  const wrongAuth = await request.get('/set-header?done=1', {
    headers: {
      'x-proof-env-token': token,
      authorization: 'Bearer wrong-token',
      cookie: 'oe_session=stub-ok',
    },
  });
  expect(await wrongAuth.text()).toContain('<p id="identity">session</p>');

  const wrongAuthAnonymous = await request.get('/set-header?done=1', {
    headers: { 'x-proof-env-token': token, authorization: 'Bearer wrong-token' },
  });
  expect(await wrongAuthAnonymous.text()).toContain('<p id="identity">anonymous</p>');

  const missingTokenBinding = await request.get('/set-header?done=1', {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(await missingTokenBinding.text()).toContain('<p id="identity">anonymous</p>');

  const session = await request.get('/set-header?done=1', {
    headers: { cookie: 'oe_session=stub-ok' },
  });
  expect(await session.text()).toContain('<p id="identity">session</p>');

  const anonymous = await request.get('/set-header?done=1');
  expect(await anonymous.text()).toContain('<p id="identity">anonymous</p>');
  expect(anonymous.headers()['set-cookie']).toBeUndefined();

  // HEAD answers the same status/headers without a body.
  const head = await request.head('/set-header?done=1', {
    headers: { cookie: 'oe_session=stub-ok' },
  });
  expect(head.status()).toBe(200);
  expect(head.headers()['content-type']).toContain('text/html');
  expect(head.headers()['cache-control']).toBe('private, no-cache');
  expect(await head.text()).toBe('');
});

test('the action raw Response sets the cookie with exact attributes and 303 redirect', async ({
  request,
}) => {
  const response = await postForm(request, '/set-header', { mode: 'go' }, { maxRedirects: 0 });
  expect(response.status()).toBe(303);
  expect(response.headers()['location']).toBe('/set-header?done=1');
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(response.headers()['set-cookie']).toBe(
    'oe_session=stub-ok; HttpOnly; Path=/; SameSite=Lax',
  );
  expect(await response.text()).toBe('');

  const failure = await postForm(request, '/set-header', { mode: 'fail' }, { maxRedirects: 0 });
  expect(failure.status()).toBe(422);
  expect(failure.headers()['cache-control']).toBe('no-store');
  const html = await failure.text();
  expect(html).toContain('set-header failed');
  expect(html).not.toContain('set-cookie');

  // CSRF still rejects a cross-origin write before the action runs.
  const rejected = await postForm(
    request,
    '/set-header',
    { mode: 'go' },
    { origin: 'https://evil.example', maxRedirects: 0 },
  );
  expect(rejected.status()).toBe(403);
  expect(rejected.headers()['set-cookie']).toBeUndefined();
  expect(rejected.headers()['content-type']).toContain('application/problem+json');
  expect(new URL(rejected.url()).origin).toBe(BASE);
});
