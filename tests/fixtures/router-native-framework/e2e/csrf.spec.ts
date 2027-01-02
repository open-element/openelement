/**
 * Clean-slate CSRF contract for mutating page actions.
 *
 * The shared Playwright config still exports OPEN_ELEMENT_DISABLE_CSRF=1 to
 * emulate legacy test harnesses, but the Clean-Slate engine does not implement
 * that bypass: writes must carry a trusted same-origin signal. These tests pin
 * both sides — origin-less/cross-origin/cross-site requests fail closed with
 * 403 problem+json and dispatch no action, while same-origin Origin, Referer
 * and Sec-Fetch-Site signals succeed.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { type APIRequestContext, expect, test } from '@playwright/test';

async function requestOrigin(request: APIRequestContext): Promise<string> {
  const response = await request.get('/');
  expect(response.ok()).toBe(true);
  return new URL(response.url()).origin;
}

async function actionCount(request: APIRequestContext): Promise<number> {
  const response = await request.get('/notes');
  expect(response.ok()).toBe(true);
  const value = response.headers()['x-action-count'];
  expect(value).toBeTruthy();
  return Number(value);
}

async function noteRowCount(request: APIRequestContext): Promise<number> {
  const response = await request.get('/notes');
  expect(response.ok()).toBe(true);
  const html = await response.text();
  return (html.match(/<li><a href="\/notes\/[^"]+">/g) ?? []).length;
}

test('a mutating request without a trusted origin signal is rejected', async ({ request }) => {
  const beforeAction = await actionCount(request);
  const beforeRows = await noteRowCount(request);
  const response = await request.post('/notes/new', {
    form: { intent: 'create', title: 'CSRF blocked', body: 'must not run' },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(403);
  expect(response.headers()['content-type']).toContain('application/problem+json');
  expect(await response.json()).toMatchObject({
    status: 403,
    title: 'Forbidden',
    detail: 'Cross-site request rejected',
  });
  expect(await actionCount(request)).toBe(beforeAction);
  expect(await noteRowCount(request)).toBe(beforeRows);
});

test('a cross-origin Origin header is rejected before any action dispatch', async ({ request }) => {
  const beforeAction = await actionCount(request);
  const beforeRows = await noteRowCount(request);
  const response = await request.post('/notes/new', {
    headers: { Origin: 'https://evil.example' },
    form: { intent: 'create', title: 'Cross origin blocked', body: 'must not run' },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(403);
  expect(response.headers()['content-type']).toContain('application/problem+json');
  expect(await response.text()).toContain('Cross-site request rejected');
  expect(await actionCount(request)).toBe(beforeAction);
  expect(await noteRowCount(request)).toBe(beforeRows);
});

test('a cross-site Sec-Fetch-Site signal is rejected', async ({ request }) => {
  const beforeAction = await actionCount(request);
  const response = await request.post('/notes/new', {
    headers: { 'Sec-Fetch-Site': 'cross-site' },
    form: { intent: 'create', title: 'Cross site blocked', body: 'must not run' },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(403);
  expect(await actionCount(request)).toBe(beforeAction);
});

test('same-origin Origin, Referer and Sec-Fetch-Site signals are accepted', async ({ request }) => {
  const origin = await requestOrigin(request);
  const cases: Array<{ headers: Record<string, string>; label: string }> = [
    { headers: { Origin: origin }, label: 'Origin' },
    { headers: { Referer: `${origin}/notes/new` }, label: 'Referer' },
    { headers: { 'Sec-Fetch-Site': 'same-origin' }, label: 'Sec-Fetch-Site' },
  ];
  for (const entry of cases) {
    const before = await actionCount(request);
    const response = await request.post('/notes/new', {
      headers: entry.headers,
      form: { intent: 'create', title: '', body: '' },
      maxRedirects: 0,
    });
    expect(response.status(), entry.label).toBe(422);
    expect(await response.text()).toContain('title must be at least 3 characters');
    expect(await actionCount(request), entry.label).toBe(before + 1);
  }
});

test('a cross-origin browser form submission is rejected by CSRF', async ({ browser, request }) => {
  const origin = await requestOrigin(request);
  const beforeAction = await actionCount(request);
  const beforeRows = await noteRowCount(request);
  const sink = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html><body><form method="post" action="${origin}/notes/new">` +
        '<input name="title" value="browser csrf"><input name="body" value="x">' +
        '<button id="csrf-submit" type="submit">Send</button></form></body></html>',
    );
  });
  await new Promise<void>((resolve) => sink.listen(0, '127.0.0.1', resolve));
  const sinkOrigin = `http://127.0.0.1:${(sink.address() as AddressInfo).port}`;
  try {
    const page = await browser.newPage();
    await page.goto(`${sinkOrigin}/csrf`);
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().startsWith(`${origin}/notes/new`),
      ),
      page.click('#csrf-submit'),
    ]);
    expect(response.status()).toBe(403);
    // Browsers restrict/error-page on 403 problem+json navigations (Firefox
    // shows its error document), so the browser row pins status + media type
    // and the action/row counters prove the server dispatch was refused.
    expect(response.headers()['content-type']).toContain('application/problem+json');
    await page.close();
  } finally {
    await new Promise<void>((resolve) => sink.close(() => resolve()));
  }
  expect(await actionCount(request)).toBe(beforeAction);
  expect(await noteRowCount(request)).toBe(beforeRows);
});
