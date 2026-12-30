/**
 * Unit tests for the internal WinterCG composition layer (#1560): the
 * per-request scope contract, the middleware onion and its Hono-compatible
 * scope matching, the fn-form API mounts (params, precedence, any-method),
 * the 404 terminal, and the never-rejecting dispatch.
 */
import { expect, test, vi } from 'vitest';
import { documentStreamParts, wrapInDocument } from '@openelement/element/html';
import {
  boundRequestScope,
  createRequestScope,
  createWinterCgApp,
  documentResponse,
} from '../src/vite/internal/server-runtime/wintercg.ts';
import type { WinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';

const TEXT_PLAIN = 'text/plain; charset=UTF-8';

function getApp(): WinterCgApp {
  return createWinterCgApp();
}

test('the app binds one scope per dispatch, by request identity', async () => {
  const app = getApp();
  const first = new Request('https://app.test/');
  const second = new Request('https://app.test/');
  app.use('*', () => new Response('ok'));
  await app.fetch(first);
  await app.fetch(second);
  // Identity comparisons stay off expect()'s structural inspection: the
  // scope carries a throwing executionCtx getter, which a deep diff would
  // trip over.
  const scope = boundRequestScope(first);
  expect(Boolean(scope)).toEqual(true);
  expect(boundRequestScope(second) === scope).toEqual(false);
  expect(app.requestScope(first) === scope).toEqual(true);
});

test('HTML responses remain cloneable UTF-8 byte streams, including empty documents', async () => {
  const scope = createRequestScope(new Request('https://app.test/'));
  for (const text of ['', '<main>🚀 中文</main>']) {
    const response = scope.html(text);
    expect(response.headers.get('Content-Length')).toBeNull();
    const copy = response.clone();
    const reader = response.body!.getReader({ mode: 'byob' });
    const { value, done } = await reader.read(new Uint8Array(64));
    expect(value).toEqual(new TextEncoder().encode(text));
    expect(done).toBe(!text);
    expect(await copy.text()).toBe(text);
  }
});

test('GET encodes the rendered body separately from Unicode document markup', async () => {
  const options = { title: '标题 🚀', cspNonce: 'abc', entryPreloads: ['/app.js'] };
  const parts = documentStreamParts(options);
  const scope = createRequestScope(new Request('https://app.test/'));
  scope.header('Cache-Control', 'no-store');
  scope.header('X-Request-Id', 'abc');
  for (const html of ['<main>ASCII</main>', '', '\udc00🚀\ud800']) {
    const response = documentResponse(scope, html, parts);
    expect(response.headers.get('Content-Length')).toBeNull();
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=UTF-8');
    expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(response.headers.get('X-Request-Id')).toBe('abc');
    const copy = response.clone();
    const reader = response.body!.getReader();
    const encoder = new TextEncoder();
    for (const part of [parts.prefix, html, parts.suffix].filter(Boolean)) {
      expect((await reader.read()).value).toEqual(encoder.encode(part));
    }
    expect((await reader.read()).done).toBe(true);
    expect(await copy.arrayBuffer()).toEqual(encoder.encode(wrapInDocument(html, options)).buffer);
  }
  const bytes = new Uint8Array([65]) as unknown as string;
  expect(await scope.html(bytes).text()).toBe('A');
  expect(await documentResponse(scope, bytes, parts).text()).toBe(wrapInDocument(bytes, options));
  scope.header('Cache-Control', 'no-store');
  expect(() => documentResponse(scope, Symbol() as unknown as string, parts)).toThrow(TypeError);
  expect(scope.headers.get('Cache-Control')).toBe('no-store');
});

test('short documents send the head before encoding the body, even on errors', async () => {
  const parts = documentStreamParts({
    title: '测试',
    cspNonce: 'abc',
    scripts: [{ src: '/main.js' }],
  });
  const html = '<p>Body</p>';
  for (const status of [undefined, 404, 422, 500]) {
    const scope = createRequestScope(new Request('https://app.test/'));
    scope.header('Cache-Control', 'no-store');
    scope.header('Content-Security-Policy', "script-src 'nonce-abc'");
    const encode = vi.spyOn(TextEncoder.prototype, 'encode');
    try {
      const response = documentResponse(scope, html, parts, status);
      expect(response.status).toBe(status ?? 200);
      expect(response.headers.get('Cache-Control')).toBe(status ? 'no-store' : 'private, no-cache');
      expect(response.headers.get('Content-Security-Policy')).toBe("script-src 'nonce-abc'");
      const reader = response.body!.getReader();
      expect(encode).not.toHaveBeenCalled();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(parts.prefix);
      await reader.cancel();
      expect(encode.mock.calls).toEqual([[parts.prefix]]);
    } finally {
      encode.mockRestore();
    }
  }
});

test('large HTML encodes one bounded chunk per pull and stops on cancellation', async () => {
  const scope = createRequestScope(new Request('https://app.test/'));
  const limit = 128 * 1024;
  const html = '字'.repeat(limit - 1) + '🚀' + 'a'.repeat(limit) + '\ud800';
  const parts = { prefix: html + ' ', suffix: ' ' + html };
  const encode = vi.spyOn(TextEncoder.prototype, 'encode');
  try {
    const reader = documentResponse(scope, html, parts).body!.getReader({ mode: 'byob' });
    expect(encode).not.toHaveBeenCalled();
    const first = await reader.read(new Uint8Array(3 * limit));
    expect(first.value?.length).toBe(3 * (limit - 1));
    await reader.cancel();
    expect(encode).toHaveBeenCalledTimes(1);
  } finally {
    encode.mockRestore();
  }
  const reader = documentResponse(scope, html, parts).body!.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let decoded = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    expect(value.length).toBeLessThanOrEqual(3 * limit);
    decoded += decoder.decode(value);
  }
  expect(decoded).toBe((parts.prefix + html + parts.suffix).toWellFormed());
  expect(await scope.html(html).text()).toBe(html.toWellFormed());
});

test('HEAD only encodes HTML if middleware reads it before disposal', async () => {
  const app = getApp();
  const html = '<main>中文 🚀</main>';
  let observed = '';
  app.use('/inspect', async (_request, next) => {
    const response = await next();
    observed = await response.clone().text();
    return response;
  });
  const parts = documentStreamParts({ title: '读取' });
  app.notFound((_request, scope) => documentResponse(scope, html, parts));
  const encode = vi.spyOn(TextEncoder.prototype, 'encode');
  try {
    expect((await app.request('/skip', { method: 'HEAD' })).body).toBeNull();
    for (const part of [parts.prefix, html, parts.suffix])
      expect(encode).not.toHaveBeenCalledWith(part);
    expect((await app.request('/inspect', { method: 'HEAD' })).body).toBeNull();
    expect(observed).toBe(parts.prefix + html + parts.suffix);
    for (const part of [parts.prefix, html, parts.suffix])
      expect(encode).toHaveBeenCalledWith(part);
  } finally {
    encode.mockRestore();
  }
});

test('the scope folds channel headers into every constructed response', async () => {
  const request = new Request('https://app.test/');
  const scope = createRequestScope(request);
  scope.header('Cache-Control', 'no-store');
  const html = '<p>汉字 🚀 \ud800</p>';
  const page = scope.html(html, 404);
  expect(await page.arrayBuffer()).toEqual(
    new TextEncoder().encode('<p>汉字 🚀 \ufffd</p>').buffer,
  );
  expect(page.status).toEqual(404);
  expect(page.headers.get('Content-Type')).toEqual('text/html; charset=UTF-8');
  expect(page.headers.get('Cache-Control')).toEqual('no-store');
  expect(
    scope.html('', 200, { 'Content-Type': 'application/xhtml+xml' }).headers.get('Content-Type'),
  ).toBe('application/xhtml+xml');
  expect(() => scope.html('', 204)).toThrow(TypeError);
  const redirect = scope.redirect('/next', 303);
  expect(redirect.headers.get('Location')).toEqual('/next');
  expect(redirect.headers.get('Cache-Control')).toEqual('no-store');
  const json = scope.json({ ok: true }, 200, { 'Content-Type': 'application/problem+json' });
  expect(json.headers.get('Content-Type')).toEqual('application/problem+json');
  const body = scope.body('raw', 201);
  expect(body.status).toEqual(201);
  expect(body.headers.get('Cache-Control')).toEqual('no-store');
});

test('the scope exposes the request view and the execution context contract', () => {
  const request = new Request('https://app.test/p?a=1', {
    headers: { 'x-probe': 'yes' },
  });
  const scope = createRequestScope(request, { DEPLOY: '1' }, { waitUntil() {} });
  expect(scope.req.url).toEqual('https://app.test/p?a=1');
  expect(scope.req.path).toEqual('/p');
  expect(scope.req.header('x-probe')).toEqual('yes');
  expect(scope.req.param()).toEqual({});
  expect(scope.env).toEqual({ DEPLOY: '1' });
  expect(scope.executionCtx).toBeTruthy();
  scope.set('cspNonce', 'n1');
  expect(scope.get('cspNonce')).toEqual('n1');

  const bare = createRequestScope(new Request('https://app.test/'));
  expect(() => bare.executionCtx).toThrow(/execution context/);
});

test('middleware run in registration order, outside the route terminal', async () => {
  const app = getApp();
  const order: string[] = [];
  app.use('*', async (_request, next) => {
    order.push('one:in');
    const response = await next();
    order.push('one:out');
    return response;
  });
  app.use('*', async (_request, next) => {
    order.push('two:in');
    const response = await next();
    order.push('two:out');
    return response;
  });
  app.use('*', () => new Response('terminal'));
  const response = await app.fetch(new Request('https://app.test/'));
  expect(await response.text()).toEqual('terminal');
  expect(order).toEqual(['one:in', 'two:in', 'two:out', 'one:out']);
});

test('use-scoped middleware match Hono-style: /p/* covers /p and below, bare /p is exact', async () => {
  const app = getApp();
  const hits: string[] = [];
  app.use('/api/*', (_request, next) => {
    hits.push('star');
    return next();
  });
  app.use('/mid', (_request, next) => {
    hits.push('bare');
    return next();
  });
  app.use('*', () => new Response('ok'));
  for (const path of ['/api', '/api/x', '/mid', '/mid/deep']) {
    hits.length = 0;
    await app.fetch(new Request('https://app.test' + path));
    expect(hits, path).toEqual(
      path.startsWith('/api') ? ['star'] : path === '/mid' ? ['bare'] : [],
    );
  }
});

test('fn-form mounts answer every method with route params and precedence', async () => {
  const app = getApp();
  app.all('/api/hello', (_request, scope) => scope.json({ params: scope.req.param() }));
  app.all('/api/:id', (_request, scope) => scope.json({ id: scope.req.param().id }));
  // The fallback is the route layer (app.route) — the shape the generated
  // entry emits; use('*') middleware would wrap the mounts, not sit below.
  app.route(() => new Response('fallback'));

  const got = await app.fetch(new Request('https://app.test/api/hello'));
  expect(await got.json()).toEqual({ params: {} });

  const posted = await app.fetch(new Request('https://app.test/api/hello', { method: 'POST' }));
  expect(posted.status).toEqual(200);

  const parammed = await app.fetch(new Request('https://app.test/api/42'));
  expect(await parammed.json()).toEqual({ id: '42' });

  // Most specific wins: the static mount beats the param mount.
  expect(app.routes).toEqual([
    { method: 'ALL', path: '/api/hello' },
    { method: 'ALL', path: '/api/:id' },
  ]);

  const missed = await app.fetch(new Request('https://app.test/api/hello/extra'));
  expect(await missed.text()).toEqual('fallback');
});

test('middleware registered before the mounts wraps them; a short-circuit wins, a pass-through reaches them', async () => {
  const app = getApp();
  let shortCircuitRan = false;
  app.use('*', () => {
    shortCircuitRan = true;
    return new Response('short-circuited');
  });
  app.all('/api', () => new Response('api'));
  const short = await app.fetch(new Request('https://app.test/api'));
  expect(await short.text()).toEqual('short-circuited');
  expect(shortCircuitRan).toEqual(true);

  // A second app whose middleware passes through: the mount answers and the
  // middleware observed the request.
  const passing = getApp();
  let middlewareRan = false;
  passing.use('*', (_request, next) => {
    middlewareRan = true;
    return next();
  });
  passing.all('/api', () => new Response('api'));
  passing.route(() => new Response('route-layer'));
  const response = await passing.fetch(new Request('https://app.test/api'));
  expect(await response.text()).toEqual('api');
  expect(middlewareRan).toEqual(true);

  // A path no mount claims falls through the mounts to the route layer.
  const missed = await passing.fetch(new Request('https://app.test/other'));
  expect(await missed.text()).toEqual('route-layer');
});

test('Hono registration order: a mount registered before middleware answers first', async () => {
  // Hono owns composition: `.use` and `.all`/`.route` handlers run in
  // registration order. The generated entry registers every middleware before
  // the mounts; this pins the underlying Hono ordering directly.
  const app = getApp();
  let middlewareRan = false;
  app.all('/api', () => new Response('api'));
  app.use('*', (_request, next) => {
    middlewareRan = true;
    return next();
  });
  const response = await app.fetch(new Request('https://app.test/api'));
  expect(await response.text()).toEqual('api');
  expect(middlewareRan).toEqual(false);
});

test('an unmatched request falls to the notFound terminal; missing terminal answers 404 text', async () => {
  const bare = getApp();
  const missing = await bare.fetch(new Request('https://app.test/none'));
  expect(missing.status).toEqual(404);
  expect(missing.headers.get('Content-Type')).toEqual(TEXT_PLAIN);

  const app = getApp();
  app.notFound((_request, scope) => {
    scope.header('Cache-Control', 'no-store');
    return scope.html('<main>styled 404</main>', 404, { 'Content-Length': '23' });
  });
  const styled = await app.fetch(new Request('https://app.test/none'));
  expect(styled.status).toEqual(404);
  expect(styled.headers.get('Cache-Control')).toEqual('no-store');
  expect(await styled.text()).toContain('styled 404');
  const head = await app.request('/none', { method: 'HEAD' });
  expect(head.status).toBe(404);
  expect(styled.headers.get('Content-Length')).toBe('23');
  expect(head.headers.get('Content-Length')).toBe('23');
  expect(head.headers.get('Content-Type')).toBe(styled.headers.get('Content-Type'));
  expect(head.body).toBeNull();
});

test('a chain rejection answers plain-text 500 — the host never sees a rejected fetch', async () => {
  const app = getApp();
  app.use('*', () => {
    throw new Error('exploded');
  });
  const response = await app.fetch(new Request('https://app.test/'));
  expect(response.status).toEqual(500);
  expect(await response.text()).toEqual('Internal Server Error');
});

test('request() resolves relative paths and threads env', async () => {
  const app = getApp();
  let seenEnv: Record<string, unknown> | undefined;
  app.use('*', (request, next) => {
    seenEnv = boundRequestScope(request)!.env;
    return next();
  });
  app.all('/', () => new Response('ok'));
  const response = await app.request('/?probe=1', { method: 'GET' }, { A: '1' });
  expect(response.status).toEqual(200);
  expect(seenEnv).toEqual({ A: '1' });
});

test('an opaque answer passes the boundary channel merge unchanged (S3-01)', async () => {
  // An opaque/error Response (status 0) cannot be rebuilt — the Response
  // constructor rejects status 0 — so a non-empty channel used to turn the
  // pass-through into a contained 500. The header list of an opaque answer is
  // not observable: it must leave the boundary as the same object.
  const app = getApp();
  const opaque = Response.error();
  app.use('*', (request, next) => {
    boundRequestScope(request)!.header('X-Channel', 'from-middleware');
    return next();
  });
  app.use('*', () => opaque);
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await app.fetch(new Request('https://app.test/'));
    expect(response, 'the opaque answer is not rebuilt').toBe(opaque);
    expect(response.status).toEqual(0);
    expect(response.type).toEqual('error');
    expect(logged, 'no contained 500 was produced').not.toHaveBeenCalled();
  } finally {
    logged.mockRestore();
  }
});

test('HEAD answers that are opaque pass through as the same Response (V3-M2)', async () => {
  // disposeHeadResponse cannot rebuild an opaque response: `new Response(...,
  // { status: 0 })` throws RangeError, and the dispatch guard used to turn
  // that into a 500. Every HEAD owner must pass the opaque answer as is.
  const routeApp = getApp();
  const routeOpaque = Response.error();
  routeApp.route([{ id: 'r', path: '/', handlers: { GET: () => routeOpaque } }]);

  const mountApp = getApp();
  const mountOpaque = Response.error();
  mountApp.all('/', () => mountOpaque);

  const middlewareApp = getApp();
  const middlewareOpaque = Response.error();
  middlewareApp.use('*', (request) => {
    boundRequestScope(request)!.header('X-Channel', 'from-middleware');
    return middlewareOpaque;
  });

  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    for (const [name, app, opaque] of [
      ['route layer', routeApp, routeOpaque],
      ['all() mount', mountApp, mountOpaque],
      ['middleware answer', middlewareApp, middlewareOpaque],
    ] as const) {
      const response = await app.fetch(new Request('https://app.test/', { method: 'HEAD' }));
      expect(response, `${name} keeps the opaque answer object`).toBe(opaque);
      expect(response.status, name).toEqual(0);
      expect(response.type, name).toEqual('error');
      expect(response.body, name).toBeNull();
    }
    expect(logged, 'no RangeError 500 was contained').not.toHaveBeenCalled();
  } finally {
    logged.mockRestore();
  }
});

test('the contained 500 keeps the request-scope channel headers (V3-M5)', async () => {
  // The channel is per request (ADR-0129 §3): the contained 500 is still that
  // request's answer, so the headers the chain already wrote ride it — the
  // same merge every produced response gets.
  const app = getApp();
  app.use('*', (request, next) => {
    boundRequestScope(request)!.header('X-Request-Id', 'req-1');
    return next();
  });
  app.use('*', () => {
    throw new Error('exploded');
  });
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await app.fetch(new Request('https://app.test/'));
    expect(response.status).toEqual(500);
    expect(response.headers.get('X-Request-Id')).toEqual('req-1');
    expect(response.headers.get('Content-Type')).toEqual(TEXT_PLAIN);
    expect(await response.text()).toEqual('Internal Server Error');

    // A HEAD dispatch of the contained 500 keeps the channel headers and is
    // still bodyless: the boundary disposes the rebuilt 500, not the channel.
    const head = await app.fetch(new Request('https://app.test/', { method: 'HEAD' }));
    expect(head.status).toEqual(500);
    expect(head.headers.get('X-Request-Id')).toEqual('req-1');
    expect(head.body).toBeNull();
  } finally {
    logged.mockRestore();
  }
});

test('channel set-cookie accumulates over the response cookies (no replace)', async () => {
  const app = getApp();
  app.use('*', async (_request, next) => {
    const scope = boundRequestScope(_request as Request);
    scope.header('Set-Cookie', 'mw1=1; Path=/', { append: true });
    scope.header('Set-Cookie', 'mw2=2; Path=/', { append: true });
    return await next();
  });
  app.all(
    '/',
    () =>
      new Response('logged in', {
        headers: { 'Set-Cookie': 'session=logged-in; HttpOnly' },
      }),
  );
  const response = await app.request('/');
  // The regression: applyChannelHeaders deleted the accumulated set-cookie
  // once per channel cookie, so only the LAST middleware cookie survived and
  // the route's session cookie vanished. All three must ride the response.
  const cookies = response.headers.getSetCookie();
  expect(cookies).toEqual(['session=logged-in; HttpOnly', 'mw1=1; Path=/', 'mw2=2; Path=/']);
});
