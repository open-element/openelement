import { describe, expect, test, vi } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import { isCsrfAllowed, csrfResponse } from '../src/internal/router/csrf.ts';
import type { CsrfOptions } from '../src/internal/router/csrf.ts';
import { createRouteMiddleware, type HttpHandler } from '../src/http.ts';
import { createHttpRouteMiddleware } from '../src/internal/router/http-middleware.ts';

const TEST_URL = 'https://example.test/form';

function req(headers: Record<string, string> = {}, method = 'POST', url = TEST_URL): Request {
  return new Request(url, { method, headers });
}

function decision(
  headers: Record<string, string>,
  options?: CsrfOptions,
  method = 'POST',
): boolean {
  return isCsrfAllowed(req(headers, method), options);
}

describe('CSRF pure policy decision table', () => {
  test('safe methods GET/HEAD/OPTIONS (case-normalized) are allowed without origin headers', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'get', 'head', 'options']) {
      expect(decision({}, undefined, method), method).toBe(true);
      expect(
        decision({ 'sec-fetch-site': 'cross-site' }, undefined, method),
        `${method} cross-site`,
      ).toBe(true);
    }
  });

  test('invalid allowedOrigins fails closed with coded OpenElementError on both unsafe and safe methods', () => {
    const badValues = [
      '*',
      'null',
      'https://example.test/path',
      'https://example.test?q=1',
      'https://example.test#frag',
      'https://user:pw@example.test',
      'http://user@example.test',
      'ftp://example.test',
      'file:///etc/passwd',
      'ws://example.test',
      'not a url',
      '',
    ];
    for (const value of badValues) {
      for (const method of ['POST', 'GET']) {
        let caught: unknown;
        try {
          isCsrfAllowed(req({}, method), { allowedOrigins: [value] });
        } catch (error) {
          caught = error;
        }
        expect(caught, `${method} allowedOrigins [${value}] should throw`).toBeInstanceOf(
          OpenElementError,
        );
        expect((caught as OpenElementError).code, value).toBe('OE_CSRF_INVALID_ALLOWED_ORIGIN');
      }
    }
  });

  test('Origin present: canonical http(s) origin must be in trusted', () => {
    const cases: Array<[string, boolean]> = [
      ['https://example.test', true],
      ['https://example.test:443', true],
      ['https://example.test/', true],
      ['http://example.test', false],
      ['https://example.test:8443', false],
      ['https://sub.example.test', false],
      ['https://evil.test', false],
      ['null', false],
      ['https://example.test/path', false],
      ['https://example.test?q=1', false],
      ['https://example.test#h', false],
      ['https://user:pass@example.test', false],
      ['ftp://example.test', false],
      ['file://', false],
      ['garbage', false],
      ['', false],
    ];
    for (const [origin, expected] of cases) {
      expect(decision({ origin }), `Origin=${origin}`).toBe(expected);
    }
  });

  test('Origin present ignores Sec-Fetch-Site: cross-site for explicit trusted/allowed origins only', () => {
    expect(decision({ origin: 'https://example.test', 'sec-fetch-site': 'cross-site' })).toBe(true);
    expect(decision({ origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' })).toBe(false);
    expect(
      decision(
        { origin: 'https://partner.test', 'sec-fetch-site': 'cross-site' },
        { allowedOrigins: ['https://partner.test'] },
      ),
    ).toBe(true);
    expect(
      decision(
        { origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' },
        { allowedOrigins: ['https://partner.test'] },
      ),
    ).toBe(false);
    expect(
      decision(
        { origin: 'https://partner.test:8443' },
        { allowedOrigins: ['https://partner.test'] },
      ),
    ).toBe(false);
  });

  test('forwarded headers (X-Forwarded-Host/Proto, Forwarded) are NEVER trusted for CSRF', () => {
    expect(
      decision({
        origin: 'https://evil.test',
        'x-forwarded-host': 'evil.test',
        'x-forwarded-proto': 'https',
      }),
    ).toBe(false);
    // Even when X-Forwarded-Host lies about being the target host, target stays request.url origin.
    expect(
      decision({
        origin: 'https://spoofed.test',
        'x-forwarded-host': 'example.test',
        forwarded: 'for=1.2.3.4;host=example.test;proto=https',
      }),
    ).toBe(false);
    // Host header cannot spoof the target origin either; trusted target comes from request.url.
    expect(
      decision({
        'x-forwarded-host': 'example.test',
        host: 'example.test',
        'sec-fetch-site': 'same-origin',
      }),
    ).toBe(true);
    expect(
      decision({ 'x-forwarded-host': 'evil.test', host: 'evil.test' }, undefined, 'POST'),
    ).toBe(false);
  });

  test('Origin absent: Fetch Metadata and Referer decision table', () => {
    const rows: Array<{
      label: string;
      headers: Record<string, string>;
      expected: boolean;
      options?: CsrfOptions;
    }> = [
      { label: 'cross-site only', headers: { 'sec-fetch-site': 'cross-site' }, expected: false },
      {
        label: 'cross-site wins over same-origin referer',
        headers: { 'sec-fetch-site': 'cross-site', referer: 'https://example.test/form' },
        expected: false,
      },
      {
        label: 'cross-site wins over evil referer',
        headers: { 'sec-fetch-site': 'cross-site', referer: 'https://evil.test/' },
        expected: false,
      },
      {
        label: 'same-origin referer, no sec-fetch-site',
        headers: { referer: 'https://example.test/form?x=1' },
        expected: true,
      },
      {
        label: 'same-origin referer, sec-fetch-site same-origin',
        headers: { referer: 'https://example.test/form', 'sec-fetch-site': 'same-origin' },
        expected: true,
      },
      {
        label: 'same-origin referer, sec-fetch-site none',
        headers: { referer: 'https://example.test/form', 'sec-fetch-site': 'none' },
        expected: true,
      },
      {
        label: 'same-origin referer, sec-fetch-site same-site rejected',
        headers: { referer: 'https://example.test/form', 'sec-fetch-site': 'same-site' },
        expected: false,
      },
      {
        label: 'evil referer with sec-fetch-site same-origin rejected',
        headers: { referer: 'https://evil.test/form', 'sec-fetch-site': 'same-origin' },
        expected: false,
      },
      {
        label: 'http referer to https target is cross-origin',
        headers: { referer: 'http://example.test/form' },
        expected: false,
      },
      {
        label: 'referer with credentials rejected',
        headers: { referer: 'https://user:pw@example.test/form' },
        expected: false,
      },
      {
        label: 'unparseable referer rejected',
        headers: { referer: 'not a url' },
        expected: false,
      },
      {
        label: 'non-http referer scheme rejected',
        headers: { referer: 'file:///tmp/form' },
        expected: false,
      },
      {
        label: 'allowedOrigins referer accepted',
        headers: { referer: 'https://partner.test/form' },
        expected: true,
        options: { allowedOrigins: ['https://partner.test'] },
      },
      {
        label: 'sec-fetch-site same-origin only',
        headers: { 'sec-fetch-site': 'same-origin' },
        expected: true,
      },
      {
        label: 'sec-fetch-site SAME-ORIGIN case-insensitive',
        headers: { 'sec-fetch-site': 'SAME-ORIGIN' },
        expected: true,
      },
      {
        label: 'sec-fetch-site same-site only',
        headers: { 'sec-fetch-site': 'same-site' },
        expected: false,
      },
      {
        label: 'sec-fetch-site none only (bookmark/curl) rejected',
        headers: { 'sec-fetch-site': 'none' },
        expected: false,
      },
      { label: 'all headers missing rejected (fail closed)', headers: {}, expected: false },
    ];
    for (const row of rows) {
      expect(decision(row.headers, row.options), row.label).toBe(row.expected);
    }
  });

  test('csrfResponse returns RFC 9457 problem details', async () => {
    const response = csrfResponse();
    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      detail: 'Cross-site request rejected',
    });
  });
});

describe('HTTP route middleware CSRF integration and policy precedence', () => {
  test('non-safe requests run CSRF after route match, before handler; rejections are problem+json', async () => {
    const handler = vi.fn(() => new Response('ran'));
    const target = 'https://example.test/api/write';
    const mw = createRouteMiddleware([{ path: '/api/write', handlers: { POST: handler } }]);
    const next = vi.fn(() => Promise.resolve(new Response('host')));

    const rejected = await mw(req({}, 'POST', target), next);
    expect(rejected.status).toBe(403);
    expect(rejected.headers.get('content-type')).toBe('application/problem+json');
    expect(rejected.headers.get('cache-control')).toBe('no-store');
    expect(await rejected.json()).toEqual({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      detail: 'Cross-site request rejected',
    });
    expect(handler).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();

    const crossSite = await mw(
      req({ origin: 'https://evil.test', 'x-forwarded-host': 'evil.test' }, 'POST', target),
      next,
    );
    expect(crossSite.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();

    const allowed = await mw(req({ origin: 'https://example.test' }, 'POST', target), next);
    expect(allowed.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);

    const fetchMetadataAllowed = await mw(
      req({ 'sec-fetch-site': 'same-origin' }, 'POST', target),
      next,
    );
    expect(fetchMetadataAllowed.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  test('unmatched URLs call next() untouched even for non-safe methods with hostile headers', async () => {
    const mw = createRouteMiddleware([
      { path: '/api/write', handlers: { POST: () => new Response('ok') } },
    ]);
    const hostResponse = new Response('host-owned', { status: 202 });
    const next = vi.fn(() => Promise.resolve(hostResponse));
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const response = await mw(
        req({ origin: 'https://evil.test' }, method, 'https://example.test/other'),
        next,
      );
      expect(response).toBe(hostResponse);
    }
    expect(next).toHaveBeenCalledTimes(5);
  });

  test('safe methods on matched routes bypass CSRF without origin headers', async () => {
    const mw = createRouteMiddleware([
      {
        path: '/api/read',
        handlers: {
          GET: () => new Response('read'),
          HEAD: () => new Response('head'),
          OPTIONS: () => new Response('options', { status: 200 }),
        },
      },
    ]);
    const next = () => Promise.resolve(new Response('host'));
    expect((await mw(req({}, 'GET'), next)).status).toBe(200);
    expect((await mw(req({}, 'HEAD'), next)).status).toBe(200);
    expect((await mw(req({}, 'OPTIONS'), next)).status).toBe(200);
  });

  test('precedence: record.csrf wins over csrfForRoute and global csrf', async () => {
    const handler: HttpHandler = () => new Response('ok');
    const hook = vi.fn(() => ({ allowedOrigins: ['https://hook.test'] }) as false | CsrfOptions);
    const mw = createRouteMiddleware(
      [
        {
          id: 'explicit-policy',
          path: '/record-policy',
          csrf: { allowedOrigins: ['https://record.test'] },
          handlers: { POST: handler },
        },
        {
          id: 'record-exempt',
          path: '/record-exempt',
          csrf: false,
          handlers: { POST: handler },
        },
        {
          id: 'hook-policy',
          path: '/hook-policy',
          handlers: { POST: handler },
        },
        {
          id: 'global-fallback',
          path: '/global-fallback',
          handlers: { POST: handler },
        },
      ],
      {
        csrf: false,
        csrfForRoute: (request, route) =>
          route.id === 'global-fallback' ? undefined : hook(request, route),
      },
    );

    // record.csrf replaces global csrf:false and beats csrfForRoute's hook policy.
    expect(
      (
        await mw(
          req({ origin: 'https://record.test' }, 'POST', 'https://example.test/record-policy'),
          vi.fn(),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await mw(
          req({ origin: 'https://hook.test' }, 'POST', 'https://example.test/record-policy'),
          vi.fn(),
        )
      ).status,
    ).toBe(403);
    // record.csrf:false exempts even though hook/global would reject.
    expect((await mw(req({}, 'POST', 'https://example.test/record-exempt'), vi.fn())).status).toBe(
      200,
    );

    // record without csrf uses csrfForRoute result (policy object or false exemption).
    expect(
      (
        await mw(
          req({ origin: 'https://hook.test' }, 'POST', 'https://example.test/hook-policy'),
          vi.fn(),
        )
      ).status,
    ).toBe(200);
    expect(hook).toHaveBeenCalledWith(
      expect.any(Request),
      expect.objectContaining({ id: 'hook-policy', path: '/hook-policy' }),
    );

    // csrfForRoute returning undefined falls back to options.csrf.
    const fallbackMw = createRouteMiddleware(
      [{ id: 'r', path: '/g', handlers: { POST: handler } }],
      { csrf: { allowedOrigins: ['https://global.test'] }, csrfForRoute: () => undefined },
    );
    expect(
      (
        await fallbackMw(
          req({ origin: 'https://global.test' }, 'POST', 'https://example.test/g'),
          vi.fn(),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await fallbackMw(
          req({ origin: 'https://hook.test' }, 'POST', 'https://example.test/g'),
          vi.fn(),
        )
      ).status,
    ).toBe(403);
  });

  test('csrfForRoute returning false exempts page actions so their own protocol runs', async () => {
    const handler: HttpHandler = () => new Response('page-action-own-403-or-303');
    const mw = createRouteMiddleware(
      [
        { id: 'page', path: '/form', handlers: { POST: handler } },
        { id: 'api', path: '/api/items', handlers: { POST: handler } },
      ],
      {
        csrfForRoute: (_request, route) => (route.path.startsWith('/api') ? {} : false),
      },
    );
    const next = () => Promise.resolve(new Response('next'));
    // Page action passes HTTP layer without headers (page action-runtime does its own protocol).
    expect((await mw(req({}, 'POST', 'https://example.test/form'), next)).status).toBe(200);
    // API route still enforces HTTP CSRF.
    expect((await mw(req({}, 'POST', 'https://example.test/api/items'), next)).status).toBe(403);
  });

  test('route-level invalid allowedOrigins rejects the request promise with OpenElementError', async () => {
    const mw = createRouteMiddleware([
      {
        path: '/bad',
        csrf: { allowedOrigins: ['*'] },
        handlers: { POST: () => new Response('ok') },
      },
    ]);
    await expect(
      mw(req({}, 'POST', 'https://example.test/bad'), () => Promise.resolve(new Response('next'))),
    ).rejects.toBeInstanceOf(OpenElementError);
    // Unmatched route never evaluates the broken policy.
    expect(
      (
        await mw(req({}, 'POST', 'https://example.test/elsewhere'), () =>
          Promise.resolve(new Response('host')),
        )
      ).status,
    ).toBe(200);
  });

  test('basePath option scopes route matching and CSRF', async () => {
    const mw = createRouteMiddleware(
      [{ path: '/items', handlers: { POST: () => new Response('created') } }],
      { basePath: '/app' },
    );
    const next = () => Promise.resolve(new Response('outside'));
    expect((await mw(req({}, 'POST', 'https://example.test/items'), next)).status).toBe(200);
    expect((await mw(req({}, 'POST', 'https://example.test/app/items'), next)).status).toBe(403);
    expect(
      (
        await mw(
          req({ origin: 'https://example.test' }, 'POST', 'https://example.test/app/items'),
          next,
        )
      ).status,
    ).toBe(200);
  });

  test('internal ServerRouteRecord function handlers also run CSRF policy', async () => {
    const mw = createHttpRouteMiddleware([{ path: '/fn', handlers: () => new Response('fn-ok') }]);
    const next = () => Promise.resolve(new Response('next'));
    expect((await mw(req({}, 'POST', 'https://example.test/fn'), next)).status).toBe(403);
    expect(
      (await mw(req({ origin: 'https://example.test' }, 'POST', 'https://example.test/fn'), next))
        .status,
    ).toBe(200);
  });
});
