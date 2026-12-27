import { describe, expect, test, vi } from 'vitest';
import * as httpEntry from '../src/http.ts';
import { createRouteMiddleware, URLPatternRouter, type HttpHandler } from '../src/http.ts';
import {
  createHttpRouteMiddleware,
  disposeHeadResponse,
} from '../src/internal/router/http-middleware.ts';

describe('./http public surface and pure URLPatternRouter export', () => {
  test('exports URLPatternRouter as a value class and createRouteMiddleware', () => {
    expect(typeof httpEntry.URLPatternRouter).toBe('function');
    expect(httpEntry.URLPatternRouter.prototype.constructor).toBe(httpEntry.URLPatternRouter);
    expect(typeof httpEntry.createRouteMiddleware).toBe('function');

    const table = new URLPatternRouter([
      { id: 'new', path: '/products/new' },
      { id: 'item', path: '/products/:id' },
    ]);
    expect(table.match(new URL('https://example.test/products/new'))?.id).toBe('new');
    expect(table.match(new URL('https://example.test/products/42'))?.params).toEqual({ id: '42' });
  });
});

describe('HTTP route method semantics (RFC 9110)', () => {
  test('HEAD reuses GET and strips body while keeping status, statusText and headers', async () => {
    const getHandler = vi.fn(
      () =>
        new Response('hello body', {
          status: 203,
          statusText: 'Non-Authoritative Information',
          headers: {
            'Content-Type': 'text/plain',
            'X-Custom': 'kept',
            'Cache-Control': 'no-store',
          },
        }),
    );
    const mw = createRouteMiddleware([{ path: '/resource', handlers: { GET: getHandler } }]);
    const next = () => Promise.resolve(new Response('host'));

    const getRes = await mw(new Request('https://example.test/resource'), next);
    expect(await getRes.text()).toBe('hello body');

    const headRes = await mw(
      new Request('https://example.test/resource', { method: 'HEAD' }),
      next,
    );
    expect(headRes.status).toBe(203);
    expect(headRes.statusText).toBe('Non-Authoritative Information');
    expect(headRes.headers.get('x-custom')).toBe('kept');
    expect(headRes.headers.get('content-type')).toBe('text/plain');
    expect(headRes.headers.get('cache-control')).toBe('no-store');
    expect(headRes.body).toBeNull();
    expect(await headRes.text()).toBe('');
    expect(getHandler).toHaveBeenCalledTimes(2);
  });

  test('HEAD disposal cancels producer streams without awaiting slow cancellation', async () => {
    let cancelled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('chunk'));
      },
      cancel() {
        cancelled += 1;
        return new Promise<void>(() => {});
      },
    });
    const mw = createRouteMiddleware([
      {
        path: '/stream',
        handlers: { GET: () => new Response(stream, { headers: { 'X-Stream': '1' } }) },
      },
    ]);
    const head = await mw(new Request('https://example.test/stream', { method: 'HEAD' }), () =>
      Promise.resolve(new Response('host')),
    );
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    expect(head.headers.get('x-stream')).toBe('1');
    expect(cancelled).toBe(1);
  });

  test('disposeHeadResponse passes opaque status-0 Response.error() through unchanged', () => {
    const opaque = Response.error();
    expect(opaque.status).toBe(0);
    expect(disposeHeadResponse(opaque)).toBe(opaque);
    const mw = createRouteMiddleware([{ path: '/opaque', handlers: { GET: () => opaque } }]);
    return mw(new Request('https://example.test/opaque', { method: 'HEAD' }), () =>
      Promise.resolve(new Response('host')),
    ).then((res) => {
      expect(res).toBe(opaque);
    });
  });

  test('explicit HEAD handler wins over GET fallback; HEAD on POST-only answers 405 with body stripped', async () => {
    const getHandler = vi.fn(() => new Response('get'));
    const explicitHead = vi.fn(
      () => new Response('explicit-body', { status: 202, headers: { 'X-Explicit': 'yes' } }),
    );
    const mw = createRouteMiddleware([
      { path: '/both', handlers: { GET: getHandler, HEAD: explicitHead } },
      { path: '/write-only', handlers: { POST: () => new Response('posted') } },
    ]);
    const next = () => Promise.resolve(new Response('host'));

    const explicit = await mw(new Request('https://example.test/both', { method: 'HEAD' }), next);
    expect(explicit.status).toBe(202);
    expect(explicit.headers.get('x-explicit')).toBe('yes');
    expect(explicit.body).toBeNull();
    expect(explicitHead).toHaveBeenCalledTimes(1);
    expect(getHandler).not.toHaveBeenCalled();

    const miss = await mw(new Request('https://example.test/write-only', { method: 'HEAD' }), next);
    expect(miss.status).toBe(405);
    expect(miss.headers.get('allow')).toBe('POST');
    expect(miss.body).toBeNull();
  });

  test('HEAD on unmatched path delegates exact next() response untouched', async () => {
    const mw = createRouteMiddleware([
      { path: '/known', handlers: { GET: () => new Response('ok') } },
    ]);
    const host = new Response('host-body', { status: 404, headers: { 'X-Host': '1' } });
    const next = vi.fn(() => Promise.resolve(host));
    const response = await mw(
      new Request('https://example.test/unknown', { method: 'HEAD' }),
      next,
    );
    expect(response).toBe(host);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test('implicit OPTIONS answers 204 with Allow (including HEAD and OPTIONS) and never runs handlers', async () => {
    const get = vi.fn(() => new Response('g'));
    const post = vi.fn(() => new Response('p'));
    const mw = createRouteMiddleware([
      { path: '/gp', handlers: { get } },
      { path: '/p', handlers: { POST: post } },
    ]);
    const next = vi.fn(() => Promise.resolve(new Response('host')));

    const res = await mw(new Request('https://example.test/gp', { method: 'OPTIONS' }), next);
    expect(res.status).toBe(204);
    expect(res.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
    expect(res.body).toBeNull();
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();

    const postOnly = await mw(new Request('https://example.test/p', { method: 'OPTIONS' }), next);
    expect(postOnly.status).toBe(204);
    expect(postOnly.headers.get('allow')).toBe('POST, OPTIONS');
  });

  test('explicit OPTIONS handler takes priority over implicit OPTIONS', async () => {
    const explicit = vi.fn(
      () => new Response('custom-options', { status: 200, headers: { Allow: 'GET, OPTIONS' } }),
    );
    const mw = createRouteMiddleware([
      { path: '/custom', handlers: { GET: () => new Response('g'), OPTIONS: explicit } },
    ]);
    const response = await mw(
      new Request('https://example.test/custom', { method: 'OPTIONS' }),
      () => Promise.resolve(new Response('host')),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('custom-options');
    expect(explicit).toHaveBeenCalledTimes(1);
  });

  test('405 responses carry deterministic Allow (no implicit OPTIONS added) and support methodNotAllowed hook', async () => {
    const mw = createRouteMiddleware([
      { path: '/items', handlers: { POST: () => new Response('p'), GET: () => new Response('g') } },
    ]);
    const next = () => Promise.resolve(new Response('host'));
    const res = await mw(new Request('https://example.test/items', { method: 'PATCH' }), next);
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD, POST');
    expect(await res.text()).toBe('Method Not Allowed');

    const seen: Array<readonly string[]> = [];
    const custom = createRouteMiddleware(
      [{ path: '/items', handlers: { GET: () => new Response('g') } }],
      {
        methodNotAllowed: (request, allow) => {
          seen.push(allow);
          return new Response(`custom ${request.method}`, {
            status: 405,
            headers: {
              Allow: allow.join(', '),
              'Content-Type': 'text/plain',
              'X-Method-Policy': 'custom',
            },
          });
        },
      },
    );
    const custom405 = await custom(
      new Request('https://example.test/items', { method: 'DELETE' }),
      next,
    );
    expect(custom405.status).toBe(405);
    expect(await custom405.text()).toBe('custom DELETE');
    expect(seen).toEqual([['GET', 'HEAD']]);

    // Custom 405 on HEAD method-miss (POST-only route) is also body-disposed.
    const postOnlyCustom = createRouteMiddleware(
      [{ path: '/post-only', handlers: { POST: () => new Response('p') } }],
      {
        methodNotAllowed: (_request, allow) =>
          new Response('custom head miss', { status: 405, headers: { Allow: allow.join(', ') } }),
      },
    );
    const headMiss = await postOnlyCustom(
      new Request('https://example.test/post-only', { method: 'HEAD' }),
      next,
    );
    expect(headMiss.status).toBe(405);
    expect(headMiss.headers.get('allow')).toBe('POST');
    expect(headMiss.body).toBeNull();
  });

  test('unsupported non-safe method resolves 405 before CSRF so Allow is still advertised', async () => {
    const mw = createRouteMiddleware([
      { path: '/only-get', handlers: { GET: () => new Response('g') } },
    ]);
    const response = await mw(new Request('https://example.test/only-get', { method: 'PUT' }), () =>
      Promise.resolve(new Response('host')),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });

  test('explicit handlers run in chain onion order; last next() reaches host next()', async () => {
    const events: string[] = [];
    const chain: HttpHandler[] = [
      async (_req, _ctx, next) => {
        events.push('h1:in');
        const res = await next();
        events.push('h1:out');
        res.headers.set('x-chain', 'h1');
        return res;
      },
      async (_req, _ctx, next) => {
        events.push('h2:in');
        const res = await next();
        events.push('h2:out');
        return res;
      },
    ];
    const mw = createRouteMiddleware([{ path: '/chain', handlers: { GET: chain } }]);
    const res = await mw(new Request('https://example.test/chain?x=1'), () => {
      events.push('host');
      return Promise.resolve(new Response('host-body', { status: 201 }));
    });
    expect(res.status).toBe(201);
    expect(res.headers.get('x-chain')).toBe('h1');
    expect(await res.text()).toBe('host-body');
    expect(events).toEqual(['h1:in', 'h2:in', 'host', 'h2:out', 'h1:out']);

    // Short-circuit inside chain skips remaining chain handlers and host next.
    const hostNext = vi.fn(() => Promise.resolve(new Response('host')));
    const shortMw = createRouteMiddleware([
      {
        path: '/short',
        handlers: {
          GET: [() => new Response('short', { status: 202 }), () => new Response('never')],
        },
      },
    ]);
    const short = await shortMw(new Request('https://example.test/short'), hostNext);
    expect(short.status).toBe(202);
    expect(await short.text()).toBe('short');
    expect(hostNext).not.toHaveBeenCalled();
  });

  test('route record validation rejects duplicate/invalid/empty methods and handler errors propagate unchanged', async () => {
    const h: HttpHandler = () => new Response('ok');
    expect(() =>
      createRouteMiddleware([{ path: '/x', handlers: { get: h, GET: h } }]),
    ).toThrowError(TypeError);
    expect(() => createRouteMiddleware([{ path: '/x', handlers: {} }])).toThrowError(TypeError);
    expect(() =>
      createRouteMiddleware([{ path: '/x', handlers: { 'BAD METHOD': h } }]),
    ).toThrowError(TypeError);
    expect(() => createRouteMiddleware([{ path: '/x', handlers: { GET: [] } }])).toThrowError(
      TypeError,
    );

    const failure = new Error('handler-boom');
    const failing = createRouteMiddleware([
      {
        path: '/err',
        handlers: {
          GET: () => {
            throw failure;
          },
        },
      },
    ]);
    await expect(
      failing(new Request('https://example.test/err'), () => Promise.resolve(new Response('host'))),
    ).rejects.toBe(failure);

    const createInternal = createHttpRouteMiddleware([
      {
        id: 'internal',
        path: '/internal/:id',
        handlers: (_req, ctx) => new Response(ctx.params.id ?? ''),
      },
    ]);
    expect(createInternal.matchRouteId(new URL('https://example.test/internal/7'))).toBe(
      'internal',
    );
    expect(createInternal.matchRouteId(new URL('https://example.test/missing'))).toBeUndefined();
  });
});
