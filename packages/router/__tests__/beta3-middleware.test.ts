import { describe, expect, test, vi } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import {
  composeMiddleware,
  cors,
  csp,
  logger,
  requestId,
  securityHeaders,
  type FetchMiddleware,
  type RequestLog,
} from '../src/middleware.ts';

const TEST_URL = 'https://example.test/api/items?token=supersecret';

function req(headers: Record<string, string> = {}, method = 'GET', url = TEST_URL): Request {
  return new Request(url, { method, headers });
}

function expectOpaque(response: Response): void {
  expect(response.status).toBe(0);
  expect(response.type).toBe('error');
}

describe('composeMiddleware onion semantics', () => {
  test('runs in array order in variadic, array-only and array+handler forms', async () => {
    const events: string[] = [];
    const make =
      (tag: string): FetchMiddleware =>
      async (_request, next) => {
        events.push(`${tag}:in`);
        const response = await next();
        events.push(`${tag}:out`);
        response.headers.set(`x-${tag}`, '1');
        return response;
      };
    const handler = (request: Request): Promise<Response> => {
      events.push(`handler:${new URL(request.url).pathname}`);
      return Promise.resolve(new Response('ok'));
    };

    const variadic = composeMiddleware(make('a'), make('b'));
    const r1 = await variadic(req(), () => handler(req()));
    expect(r1.headers.get('x-a')).toBe('1');
    expect(r1.headers.get('x-b')).toBe('1');

    events.length = 0;
    const arrayOnly = composeMiddleware([make('a'), make('b')]);
    await arrayOnly(req(), () => handler(req()));

    events.length = 0;
    const arrayWithHandler = composeMiddleware([make('a'), make('b')], handler);
    const r3 = await arrayWithHandler(req());
    expect(await r3.text()).toBe('ok');
    expect(events).toEqual(['a:in', 'b:in', 'handler:/api/items', 'b:out', 'a:out']);
  });

  test('short-circuit prevents downstream middleware, handler and external next from running', async () => {
    const downstream = vi.fn((_req: Request, next: () => Promise<Response>) =>
      Promise.resolve(next()),
    );
    const terminal = vi.fn(() => Promise.resolve(new Response('terminal')));
    const externalNext = vi.fn(() => Promise.resolve(new Response('external')));
    const early: FetchMiddleware = () =>
      Promise.resolve(new Response('short', { status: 418, headers: { 'X-Early': 'yes' } }));
    const upstream: FetchMiddleware = async (_request, next) => {
      const res = await next();
      res.headers.set('x-upstream', 'saw-short');
      return res;
    };

    const composed = composeMiddleware([upstream, early, downstream], terminal);
    const res = await composed(req());
    expect(res.status).toBe(418);
    expect(res.headers.get('x-upstream')).toBe('saw-short');
    expect(downstream).not.toHaveBeenCalled();
    expect(terminal).not.toHaveBeenCalled();

    const arrayOnly = composeMiddleware([early, downstream]);
    await arrayOnly(req(), externalNext);
    expect(externalNext).not.toHaveBeenCalled();
    expect(downstream).not.toHaveBeenCalled();
  });

  test('calling next() twice rejects with coded OpenElementError (sequential and concurrent)', async () => {
    const handlerCalls = vi.fn(() => Promise.resolve(new Response('once')));
    const sequential = composeMiddleware(
      [
        async (_request, next) => {
          await next();
          return next();
        },
      ],
      handlerCalls,
    );
    await expect(sequential(req())).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof OpenElementError && error.code === 'OE_MIDDLEWARE_NEXT_TWICE',
    );
    expect(handlerCalls).toHaveBeenCalledTimes(1);

    handlerCalls.mockClear();
    const concurrent = composeMiddleware(
      [
        async (_request, next) => {
          const [a] = await Promise.all([next(), next()]);
          return a;
        },
      ],
      handlerCalls,
    );
    await expect(concurrent(req())).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof OpenElementError && error.code === 'OE_MIDDLEWARE_NEXT_TWICE',
    );
  });

  test('exceptions from middleware and terminal handler propagate unchanged (never swallowed into 200)', async () => {
    const boom = new Error('middleware-boom');
    const innerFailure = composeMiddleware(
      [
        () => {
          throw boom;
        },
      ],
      () => Promise.resolve(new Response('unreachable')),
    );
    await expect(innerFailure(req())).rejects.toBe(boom);

    const terminalError = { custom: 'sentinel-thrown-value' };
    const terminalFailure = composeMiddleware([(_request, next) => Promise.resolve(next())], () => {
      throw terminalError;
    });
    await expect(terminalFailure(req())).rejects.toBe(terminalError);

    await expect(composeMiddleware([])(req())).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof OpenElementError && error.code === 'OE_MIDDLEWARE_MISSING_NEXT',
    );
  });

  test('header mutation rules across downstream and short-circuit paths: mutable, immutable redirect, opaque', async () => {
    const stack = composeMiddleware(
      [
        requestId(),
        securityHeaders(),
        csp("default-src 'self'"),
        cors({ origins: ['https://app.test'] }),
      ],
      () =>
        Promise.resolve(
          new Response('body-ok', { status: 202, headers: { 'X-Downstream': 'kept' } }),
        ),
    );
    const res = await stack(req({ origin: 'https://app.test' }));
    expect(res.status).toBe(202);
    expect(res.headers.get('x-downstream')).toBe('kept');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.test');
    expect(res.headers.get('x-request-id')).toBeTruthy();
    expect(await res.text()).toBe('body-ok');

    // Downstream returns an immutable-header Response.redirect(): wrappers rebuild safely.
    const redirectStack = composeMiddleware([
      requestId(),
      securityHeaders(),
      csp("default-src 'self'"),
      cors({ origins: ['https://app.test'] }),
      () => Promise.resolve(Response.redirect('https://example.test/elsewhere', 307)),
    ]);
    const redirectRes = await redirectStack(req({ origin: 'https://app.test' }));
    expect(redirectRes.status).toBe(307);
    expect(redirectRes.headers.get('location')).toBe('https://example.test/elsewhere');
    expect(redirectRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(redirectRes.headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(redirectRes.headers.get('access-control-allow-origin')).toBe('https://app.test');
    expect(redirectRes.headers.get('x-request-id')).toBeTruthy();

    // Short-circuit immutable Response.redirect() with an outer upstream header middleware.
    const shortStack = composeMiddleware([
      requestId(),
      securityHeaders(),
      () => Promise.resolve(Response.redirect('https://example.test/login', 302)),
    ]);
    const shortRes = await shortStack(req());
    expect(shortRes.status).toBe(302);
    expect(shortRes.headers.get('location')).toBe('https://example.test/login');
    expect(shortRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(shortRes.headers.get('x-request-id')).toBeTruthy();

    // Opaque status-0 Response.error() passes through untouched by every header middleware.
    const opaque = Response.error();
    const opaqueStack = composeMiddleware([
      requestId(),
      securityHeaders(),
      csp("default-src 'self'"),
      cors({ origins: ['https://app.test'] }),
      logger({ write: () => {} }),
      () => Promise.resolve(opaque),
    ]);
    const opaqueRes = await opaqueStack(req({ origin: 'https://app.test' }));
    expect(opaqueRes).toBe(opaque);
    expectOpaque(opaqueRes);
  });
});

describe('cors middleware', () => {
  test('credentials:true with wildcard origin fails at configuration time with coded OpenElementError', () => {
    expect(() => cors({ origins: ['*'], credentials: true })).toThrowError(OpenElementError);
    try {
      cors({ origins: ['https://ok.test', '*'], credentials: true });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(OpenElementError);
      expect((error as OpenElementError).code).toBe('OE_CORS_CREDENTIALS_WILDCARD');
    }
  });

  test('echoes explicit allowed origin, merges Vary without duplicates, sets credentials and headers', async () => {
    const mw = cors({
      origins: ['https://app.test'],
      methods: ['GET', 'POST'],
      headers: ['Content-Type', 'X-Token'],
      credentials: true,
      maxAge: 600,
    });
    const next = vi.fn(() =>
      Promise.resolve(new Response('ok', { headers: { Vary: 'Accept-Encoding, Origin' } })),
    );
    const res = await mw(req({ origin: 'https://app.test' }), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.test');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    const vary = res.headers.get('vary') ?? '';
    expect(
      vary
        .toLowerCase()
        .split(',')
        .map((t) => t.trim())
        .sort(),
    ).toEqual(['accept-encoding', 'origin']);

    const disallowed = await mw(req({ origin: 'https://evil.test' }), next);
    expect(disallowed.headers.has('access-control-allow-origin')).toBe(false);
  });

  test('wildcard non-credentialed CORS emits * without credentials header', async () => {
    const mw = cors({ origins: ['*'] });
    const res = await mw(req({ origin: 'https://any.test' }), () =>
      Promise.resolve(new Response('ok')),
    );
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.has('access-control-allow-credentials')).toBe(false);
  });

  test('preflight OPTIONS short-circuits with allow methods/headers/max-age; disallowed preflight gets 403; non-preflight OPTIONS delegates', async () => {
    const mw = cors({
      origins: ['https://app.test'],
      methods: ['GET', 'PUT'],
      headers: ['X-Custom'],
      credentials: true,
      maxAge: 300,
    });
    const next = vi.fn(() => Promise.resolve(new Response('downstream-options', { status: 200 })));
    const preflight = await mw(
      req({ origin: 'https://app.test', 'access-control-request-method': 'PUT' }, 'OPTIONS'),
      next,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://app.test');
    expect(preflight.headers.get('access-control-allow-methods')).toBe('GET, PUT');
    expect(preflight.headers.get('access-control-allow-headers')).toBe('X-Custom');
    expect(preflight.headers.get('access-control-max-age')).toBe('300');
    expect(preflight.headers.get('access-control-allow-credentials')).toBe('true');
    const vary = (preflight.headers.get('vary') ?? '').toLowerCase();
    expect(vary).toContain('origin');
    expect(vary).toContain('access-control-request-method');
    expect(next).not.toHaveBeenCalled();

    const badPreflight = await mw(
      req({ origin: 'https://evil.test', 'access-control-request-method': 'PUT' }, 'OPTIONS'),
      next,
    );
    expect(badPreflight.status).toBe(403);
    expect(next).not.toHaveBeenCalled();

    const plainOptions = await mw(req({ origin: 'https://app.test' }, 'OPTIONS'), next);
    expect(plainOptions.status).toBe(200);
    expect(await plainOptions.text()).toBe('downstream-options');
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe('csp middleware', () => {
  test('accepts directive string or object, serializes directives cleanly', async () => {
    const fromString = await csp("default-src 'self'")(req(), () =>
      Promise.resolve(new Response('ok')),
    );
    expect(fromString.headers.get('content-security-policy')).toBe("default-src 'self'");

    const fromObject = await csp({
      policy: {
        'default-src': ["'self'"],
        'img-src': ["'self'", 'data:'],
        'upgrade-insecure-requests': '',
      },
    })(req(), () => Promise.resolve(new Response('ok')));
    expect(fromObject.headers.get('content-security-policy')).toBe(
      "default-src 'self'; img-src 'self' data:; upgrade-insecure-requests",
    );
  });

  test('injects validated nonce into script-src (or creates script-src) and rejects malformed nonces', async () => {
    const withScript = await csp("default-src 'self'; script-src 'self'", {
      nonce: 'abc123_-+/=',
    })(req(), () => Promise.resolve(new Response('ok')));
    expect(withScript.headers.get('content-security-policy')).toBe(
      "default-src 'self'; script-src 'self' 'nonce-abc123_-+/='",
    );

    const noScript = await csp(
      { 'default-src': ["'self'"] },
      { nonce: (request) => (new URL(request.url).pathname ? 'dynamicNonce1' : undefined) },
    )(req(), () => Promise.resolve(new Response('ok')));
    expect(noScript.headers.get('content-security-policy')).toBe(
      "default-src 'self'; script-src 'nonce-dynamicNonce1'",
    );

    for (const bad of ["evil'nonce", 'has space', 'semi;colon']) {
      await expect(
        csp("script-src 'self'", { nonce: bad })(req(), () => Promise.resolve(new Response('ok'))),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof OpenElementError && error.code === 'OE_CSP_INVALID_NONCE',
      );
    }
  });

  test('preserves existing downstream CSP by default; overwrite:true replaces; reportOnly targets its own header', async () => {
    const existing = "default-src 'none'";
    const preserve = await csp("default-src 'self'")(req(), () =>
      Promise.resolve(new Response('ok', { headers: { 'Content-Security-Policy': existing } })),
    );
    expect(preserve.headers.get('content-security-policy')).toBe(existing);

    const replaced = await csp("default-src 'self'", { overwrite: true })(req(), () =>
      Promise.resolve(new Response('ok', { headers: { 'Content-Security-Policy': existing } })),
    );
    expect(replaced.headers.get('content-security-policy')).toBe("default-src 'self'");

    const report = await csp("default-src 'self'", { reportOnly: true })(req(), () =>
      Promise.resolve(new Response('ok', { headers: { 'Content-Security-Policy': existing } })),
    );
    expect(report.headers.get('content-security-policy')).toBe(existing);
    expect(report.headers.get('content-security-policy-report-only')).toBe("default-src 'self'");

    // Short-circuit downstream CSP header is also respected when middleware sits outside short-circuit.
    const shortMw = composeMiddleware([
      csp("default-src 'self'"),
      () =>
        Promise.resolve(
          new Response('stop', { headers: { 'Content-Security-Policy': 'frame-ancestors none' } }),
        ),
    ]);
    expect((await shortMw(req())).headers.get('content-security-policy')).toBe(
      'frame-ancestors none',
    );
  });
});

describe('securityHeaders middleware', () => {
  test('sets sensible defaults, downstream headers win, overrides and false-disable rules hold', async () => {
    const defaults = await securityHeaders()(req(), () => Promise.resolve(new Response('ok')));
    expect(defaults.headers.get('x-content-type-options')).toBe('nosniff');
    expect(defaults.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(defaults.headers.get('x-frame-options')).toBe('DENY');

    const downstreamWins = await securityHeaders()(req(), () =>
      Promise.resolve(new Response('ok', { headers: { 'X-Frame-Options': 'SAMEORIGIN' } })),
    );
    expect(downstreamWins.headers.get('x-frame-options')).toBe('SAMEORIGIN');

    const customized = await securityHeaders({
      headers: {
        'X-Frame-Options': 'SAMEORIGIN',
        'X-Content-Type-Options': false,
        'Permissions-Policy': 'camera=()',
      },
    })(req(), () => Promise.resolve(new Response('ok')));
    expect(customized.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(customized.headers.has('x-content-type-options')).toBe(false);
    expect(customized.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(customized.headers.get('permissions-policy')).toBe('camera=()');
  });
});

describe('requestId middleware', () => {
  test('generates UUID via Web Crypto when inbound missing and reuses valid inbound id downstream/upstream', async () => {
    const mw = requestId();
    const firstRequest = req();
    const res1 = await mw(firstRequest, () => {
      expect(firstRequest.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/i);
      return Promise.resolve(new Response('ok'));
    });
    expect(res1.headers.get('x-request-id')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );

    const request = req({ 'x-request-id': 'trace-123.A_b-XYZ' });
    const res2 = await mw(request, () => {
      expect(request.headers.get('x-request-id')).toBe('trace-123.A_b-XYZ');
      return Promise.resolve(new Response('ok'));
    });
    expect(res2.headers.get('x-request-id')).toBe('trace-123.A_b-XYZ');
  });

  test('rejects unsafe or oversized inbound ids (header/log injection prevention) and never clobbers handler response header', async () => {
    const mw = requestId();
    for (const bad of [
      'has space',
      'line%0abreak',
      'quote"inject',
      'semi;colon',
      'crlf%0d%0aInjected',
      'a'.repeat(129),
      '',
    ]) {
      const res = await mw(req({ 'x-request-id': bad }), () => Promise.resolve(new Response('ok')));
      const id = res.headers.get('x-request-id');
      expect(id).not.toBe(bad);
      expect(id).toMatch(/^[0-9a-f-]{36}$/i);
    }

    const handlerSet = await mw(req({ 'x-request-id': 'valid-inbound' }), () =>
      Promise.resolve(new Response('ok', { headers: { 'X-Request-Id': 'handler-owned-id' } })),
    );
    expect(handlerSet.headers.get('x-request-id')).toBe('handler-owned-id');

    const custom = await requestId({ headerName: 'X-Correlation-Id' })(req(), () =>
      Promise.resolve(new Response('ok')),
    );
    expect(custom.headers.get('x-correlation-id')).toBeTruthy();
  });
});

describe('logger middleware', () => {
  test('measures duration with performance.now(), logs pathname only (never query/fragment/body) via injected sink', async () => {
    const entries: RequestLog[] = [];
    const mw = logger({ write: (entry) => entries.push(entry) });
    const res = await mw(req({ authorization: 'Bearer supersecret-token' }, 'POST'), () =>
      Promise.resolve(new Response('body-secret-payload', { status: 201 })),
    );
    expect(res.status).toBe(201);
    expect(entries).toHaveLength(1);
    expect(entries[0].method).toBe('POST');
    expect(entries[0].url).toBe('/api/items');
    expect(entries[0].status).toBe(201);
    expect(entries[0].durationMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(entries)).not.toContain('supersecret');
    expect(JSON.stringify(entries)).not.toContain('body-secret');
  });

  test('also accepts a bare write callback and a default console.log sink', async () => {
    const entries: RequestLog[] = [];
    await logger((entry) => entries.push(entry))(req(), () => Promise.resolve(new Response('ok')));
    expect(entries).toHaveLength(1);
    expect(entries[0].url).toBe('/api/items');

    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await logger()(req(), () => Promise.resolve(new Response('ok')));
      expect(spy).toHaveBeenCalledTimes(1);
      const line = String(spy.mock.calls[0]?.[0]);
      expect(line).toContain('GET /api/items 200');
      expect(line).not.toContain('supersecret');
    } finally {
      spy.mockRestore();
    }
  });

  test('logs failures and rethrows original error unchanged', async () => {
    const entries: RequestLog[] = [];
    const boom = new Error('logger-test-failure');
    const mw = logger((entry) => entries.push(entry));
    await expect(
      mw(req(), () => {
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe(500);
    expect(entries[0].url).toBe('/api/items');
  });
});
