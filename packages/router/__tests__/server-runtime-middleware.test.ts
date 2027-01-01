/**
 * Unit tests for the generated runtime's built-in middleware, which are the
 * thin wrappers over Hono's upstream `hono/request-id`, `hono/logger`,
 * `hono/cors` and `hono/secure-headers` mounted through `app.useHono`.
 * The observable behavior is pinned through the facade: the request-id
 * validation/regeneration and header, the logger's uncolored two-line format,
 * the CORS preflight short-circuit and Vary appends, and the security header
 * set with X-Powered-By removal.
 */
import { expect, test } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import {
  createCorsMiddleware,
  createLoggerMiddleware,
  createRequestIdMiddleware,
  createSecureHeadersMiddleware,
  type CorsOptions,
} from '../src/vite/internal/server-runtime/middleware.ts';
import { withMutableHeaders } from '../src/vite/internal/server-runtime/response-channel.ts';
import {
  boundRequestScope,
  createWinterCgApp,
} from '../src/vite/internal/server-runtime/wintercg.ts';
import type { WinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';

function appWith(middleware: (app: WinterCgApp) => void, terminal: () => Response): WinterCgApp {
  const app = createWinterCgApp();
  middleware(app);
  app.use('*', () => terminal());
  return app;
}

test('requestId honors a well-formed inbound id and regenerates anything else', async () => {
  const honored = appWith(
    (app) => void app.use('*', createRequestIdMiddleware()),
    () => new Response('ok'),
  );
  const kept = await honored.fetch(
    new Request('https://app.test/', { headers: { 'X-Request-Id': 'client-id_1' } }),
  );
  expect(kept.headers.get('X-Request-Id')).toEqual('client-id_1');

  const regenerated = appWith(
    (app) => void app.use('*', createRequestIdMiddleware()),
    () => new Response('ok'),
  );
  const fresh = await regenerated.fetch(
    new Request('https://app.test/', { headers: { 'X-Request-Id': 'bad id!/path' } }),
  );
  const freshId = fresh.headers.get('X-Request-Id')!;
  expect(freshId).toMatch(/^[\w\-=]{1,255}$/);
  expect(freshId).not.toEqual('bad id!/path');

  const absent = appWith(
    (app) => void app.use('*', createRequestIdMiddleware()),
    () => new Response('ok'),
  );
  const generated = await absent.fetch(new Request('https://app.test/'));
  expect(generated.headers.get('X-Request-Id')).toMatch(/^[\w\-=]{1,255}$/);
});

test('requestId exposes the id as the requestId scope variable', async () => {
  const app = createWinterCgApp();
  let seen: unknown;
  app.use('*', createRequestIdMiddleware());
  app.use('*', (request) => {
    seen = boundRequestScope(request)!.get('requestId');
    return new Response('ok');
  });
  await app.fetch(new Request('https://app.test/', { headers: { 'X-Request-Id': 'probe' } }));
  expect(seen).toEqual('probe');
});

test('logger emits the two-line request format with status and elapsed', async () => {
  const lines: string[] = [];
  const app = appWith(
    (a) => void a.use('*', createLoggerMiddleware({ print: (line) => lines.push(line) })),
    () => new Response('ok'),
  );
  await app.fetch(new Request('https://app.test/some/path?x=1'));
  expect(lines).toHaveLength(2);
  expect(lines[0]).toEqual('<-- GET /some/path');
  expect(lines[1]).toMatch(/^--> GET \/some\/path 200 (\d+ms|\d+s)$/);
  expect(lines.join('\n')).not.toContain('x=1');
});

test('cors reflects allowed origins and appends Vary on non-wildcard responses', async () => {
  const app = appWith(
    (a) =>
      void a.use(
        '*',
        createCorsMiddleware({
          origin: ['https://allowed.test'],
          allowMethods: ['GET', 'POST'],
          allowHeaders: ['Content-Type'],
          credentials: true,
          maxAge: 600,
        }),
      ),
    () => new Response('ok'),
  );
  const allowed = await app.fetch(
    new Request('https://app.test/', { headers: { origin: 'https://allowed.test' } }),
  );
  expect(allowed.headers.get('Access-Control-Allow-Origin')).toEqual('https://allowed.test');
  expect(allowed.headers.get('Access-Control-Allow-Credentials')).toEqual('true');
  expect(allowed.headers.get('Vary')).toEqual('Origin');

  const denied = await app.fetch(
    new Request('https://app.test/', { headers: { origin: 'https://other.test' } }),
  );
  expect(denied.headers.get('Access-Control-Allow-Origin')).toEqual(null);
});

test('cors answers an OPTIONS preflight with 204 and the full allow set', async () => {
  const app = appWith(
    (a) =>
      void a.use(
        '*',
        createCorsMiddleware({
          origin: 'https://allowed.test',
          allowMethods: ['GET', 'POST'],
          allowHeaders: ['Content-Type', 'Authorization'],
          credentials: true,
          maxAge: 600,
        }),
      ),
    () => {
      throw new Error('the preflight must short-circuit before the terminal');
    },
  );
  const preflight = await app.fetch(
    new Request('https://app.test/', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://allowed.test',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type, x-custom',
      },
    }),
  );
  expect(preflight.status).toEqual(204);
  expect(preflight.statusText).toEqual('No Content');
  expect(preflight.headers.get('Access-Control-Allow-Origin')).toEqual('https://allowed.test');
  expect(preflight.headers.get('Access-Control-Allow-Methods')).toEqual('GET,POST');
  expect(preflight.headers.get('Access-Control-Allow-Headers')).toEqual(
    'Content-Type,Authorization',
  );
  expect(preflight.headers.get('Access-Control-Max-Age')).toEqual('600');
  expect(preflight.headers.get('Access-Control-Allow-Credentials')).toEqual('true');
  expect(preflight.headers.get('Vary')).toContain('Origin');
  expect(preflight.headers.get('Vary')).toContain('Access-Control-Request-Headers');
  expect(preflight.headers.get('Content-Type')).toEqual(null);
});

test('cors rejects wildcard origins with credentials at construction', () => {
  const cases: CorsOptions[] = [
    { credentials: true },
    { origin: '*', credentials: true },
    { origin: ['https://allowed.test', '*'], credentials: true },
  ];
  for (const options of cases) {
    let thrown: unknown;
    try {
      createCorsMiddleware(options);
    } catch (error) {
      thrown = error;
    }
    expect(thrown, JSON.stringify(options)).toBeInstanceOf(OpenElementError);
    expect((thrown as OpenElementError).code, JSON.stringify(options)).toEqual(
      'OE_CORS_CREDENTIALS_WILDCARD',
    );
  }
  expect(() => createCorsMiddleware({ origin: '*', credentials: false })).not.toThrow();
});

test('cors delegates OPTIONS without Access-Control-Request-Method to the normal path', async () => {
  let calls = 0;
  const app = appWith(
    (a) =>
      void a.use(
        '*',
        createCorsMiddleware({
          origin: ['https://allowed.test'],
          allowMethods: ['GET', 'POST'],
          credentials: true,
          maxAge: 600,
        }),
      ),
    () => {
      calls += 1;
      return new Response('downstream-options');
    },
  );
  const response = await app.fetch(
    new Request('https://app.test/', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://allowed.test',
        'Access-Control-Request-Headers': 'x-custom',
      },
    }),
  );
  expect(calls).toEqual(1);
  expect(response.status).toEqual(200);
  await expect(response.text()).resolves.toEqual('downstream-options');
  expect(response.headers.get('Access-Control-Allow-Origin')).toEqual('https://allowed.test');
  expect(response.headers.get('Access-Control-Allow-Credentials')).toEqual('true');
  expect(response.headers.get('Access-Control-Allow-Methods')).toEqual(null);
  expect(response.headers.get('Access-Control-Allow-Headers')).toEqual(null);
  expect(response.headers.get('Access-Control-Max-Age')).toEqual(null);
  expect(response.headers.get('Vary')).toEqual('Origin');
});

test('cors rejects a disallowed preflight with 403 and does not echo request headers', async () => {
  let calls = 0;
  const app = appWith(
    (a) =>
      void a.use(
        '*',
        createCorsMiddleware({
          origin: ['https://allowed.test'],
          allowMethods: ['GET', 'POST'],
          allowHeaders: ['Content-Type'],
          credentials: true,
          maxAge: 600,
          exposeHeaders: ['X-Total'],
        }),
      ),
    () => {
      calls += 1;
      return new Response('ok');
    },
  );
  for (const origin of ['https://denied.test', null]) {
    const headers: Record<string, string> = {
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'x-custom, authorization',
    };
    if (origin !== null) headers.origin = origin;
    const preflight = await app.fetch(
      new Request('https://app.test/', { method: 'OPTIONS', headers }),
    );
    expect(preflight.status, String(origin)).toEqual(403);
    await expect(preflight.text()).resolves.toEqual('Forbidden');
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toEqual(null);
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toEqual(null);
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toEqual(null);
    expect(preflight.headers.get('Access-Control-Allow-Credentials')).toEqual(null);
    expect(preflight.headers.get('Access-Control-Max-Age')).toEqual(null);
    expect(preflight.headers.get('Access-Control-Expose-Headers')).toEqual(null);
    const vary = preflight.headers.get('Vary') ?? '';
    expect(vary).toContain('Origin');
    expect(vary).toContain('Access-Control-Request-Method');
    expect(vary).toContain('Access-Control-Request-Headers');
  }
  expect(calls).toEqual(0);
});

test('cors keeps 204 preflight and reflects requested headers when allowHeaders is unset', async () => {
  const app = appWith(
    (a) =>
      void a.use(
        '*',
        createCorsMiddleware({
          origin: '*',
          allowMethods: ['GET', 'POST'],
          exposeHeaders: ['X-Total'],
          maxAge: 600,
        }),
      ),
    () => {
      throw new Error('the preflight must short-circuit before the terminal');
    },
  );
  const preflight = await app.fetch(
    new Request('https://app.test/', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://allowed.test',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'x-custom, content-type',
      },
    }),
  );
  expect(preflight.status).toEqual(204);
  expect(preflight.headers.get('Access-Control-Allow-Origin')).toEqual('*');
  expect(preflight.headers.get('Access-Control-Allow-Methods')).toEqual('GET,POST');
  expect(preflight.headers.get('Access-Control-Allow-Headers')).toEqual('x-custom, content-type');
  expect(preflight.headers.get('Access-Control-Expose-Headers')).toEqual('X-Total');
  expect(preflight.headers.get('Access-Control-Max-Age')).toEqual('600');
  expect(preflight.headers.get('Access-Control-Allow-Credentials')).toEqual(null);
  expect(preflight.headers.get('Vary')).toEqual('Access-Control-Request-Headers');
});

test('secureHeaders set the security set post-response and strip X-Powered-By', async () => {
  const app = appWith(
    (a) => void a.use('*', createSecureHeadersMiddleware()),
    () =>
      new Response('ok', {
        headers: { 'X-Powered-By': 'something', 'Content-Type': 'text/plain' },
      }),
  );
  const response = await app.fetch(new Request('https://app.test/'));
  expect(response.headers.get('X-Powered-By')).toEqual(null);
  expect(response.headers.get('X-Content-Type-Options')).toEqual('nosniff');
  expect(response.headers.get('X-Frame-Options')).toEqual('SAMEORIGIN');
  expect(response.headers.get('Referrer-Policy')).toEqual('no-referrer');
  expect(response.headers.get('Strict-Transport-Security')).toEqual(
    'max-age=15552000; includeSubDomains',
  );
  expect(response.headers.get('Cross-Origin-Resource-Policy')).toEqual('same-origin');
  expect(response.headers.get('Cross-Origin-Opener-Policy')).toEqual('same-origin');
  expect(response.headers.get('Origin-Agent-Cluster')).toEqual('?1');
  expect(response.headers.get('X-DNS-Prefetch-Control')).toEqual('off');
  expect(response.headers.get('X-Download-Options')).toEqual('noopen');
  expect(response.headers.get('X-Permitted-Cross-Domain-Policies')).toEqual('none');
  expect(response.headers.get('X-XSS-Protection')).toEqual('0');
  // The previous built-in's default: COEP off.
  expect(response.headers.get('Cross-Origin-Embedder-Policy')).toEqual(null);
});

test('cors/requestId headers land on the terminal response through the scope channel', async () => {
  const app = createWinterCgApp();
  app.use('*', createRequestIdMiddleware());
  app.use('*', createCorsMiddleware({ origin: 'https://allowed.test', credentials: true }));
  app.all('/', () => new Response('ok'));
  const response = await app.fetch(
    new Request('https://app.test/', { headers: { origin: 'https://allowed.test' } }),
  );
  // The terminal built its own new Response — the channel headers must ride
  // the scope's boundary merge (the prepared-headers behavior of the
  // replaced stack).
  expect(response.headers.get('X-Request-Id')).toMatch(/^[\w\-=]+$/);
  expect(response.headers.get('Access-Control-Allow-Origin')).toEqual('https://allowed.test');
});

test('withMutableHeaders edits a mutable answer in place, rebuilds an immutable one, passes an opaque one (V3-M1)', () => {
  const mutable = new Response('ok', { headers: { 'x-keep': '1' } });
  expect(withMutableHeaders(mutable, (headers) => headers.set('x-added', '1'))).toBe(mutable);
  expect(mutable.headers.get('x-added')).toEqual('1');
  expect(mutable.headers.get('x-keep')).toEqual('1');

  // Response.redirect() carries an immutable header guard: the mutation must
  // not throw, the answer is rebuilt as a mutable copy with the same status,
  // status text and headers.
  const redirect = Response.redirect('https://app.test/next', 307);
  const rebuilt = withMutableHeaders(redirect, (headers) => headers.set('x-added', '1'));
  expect(rebuilt).not.toBe(redirect);
  expect(rebuilt.status).toEqual(307);
  expect(rebuilt.headers.get('location')).toEqual('https://app.test/next');
  expect(rebuilt.headers.get('x-added')).toEqual('1');

  // An opaque answer (status 0) cannot be rebuilt: it passes as is.
  const opaque = Response.error();
  expect(withMutableHeaders(opaque, (headers) => headers.set('x-added', '1'))).toBe(opaque);
});

test('secureHeaders answer a redirect and a proxied fetch() response instead of a 500 (V3-M1)', async () => {
  const redirecting = appWith(
    (app) => void app.use('*', createSecureHeadersMiddleware()),
    () => Response.redirect('https://app.test/next'),
  );
  const redirect = await redirecting.fetch(new Request('https://app.test/'));
  expect(redirect.status, 'the redirect survives the security header set').toEqual(302);
  expect(redirect.headers.get('location')).toEqual('https://app.test/next');
  expect(redirect.headers.get('X-Content-Type-Options')).toEqual('nosniff');
  expect(redirect.headers.get('X-Frame-Options')).toEqual('SAMEORIGIN');

  // Undici's fetch() answers carry an immutable header guard and a real body
  // stream; the rebuild must keep the body (a data: URL needs no upstream).
  const proxying = appWith(
    (app) => void app.use('*', createSecureHeadersMiddleware()),
    () => fetch('data:text/plain,proxied'),
  );
  const proxied = await proxying.fetch(new Request('https://app.test/'));
  expect(proxied.status).toEqual(200);
  expect(proxied.headers.get('X-Content-Type-Options')).toEqual('nosniff');
  await expect(proxied.text()).resolves.toEqual('proxied');
});

test('the emitted CSP header application rebuilds an immutable answer (V3-M1)', async () => {
  const app = createWinterCgApp();
  // The generated entry emits exactly this shape for middleware.csp: the
  // policy is set after next(), through the shared mutable-header helper.
  app.use('*', async (_request, next) => {
    const response = await next();
    return withMutableHeaders(response, (headers) =>
      headers.set('Content-Security-Policy', "default-src 'self'"),
    );
  });
  app.use('*', () => Response.redirect('https://app.test/next'));
  const response = await app.fetch(new Request('https://app.test/'));
  expect(response.status).toEqual(302);
  expect(response.headers.get('Content-Security-Policy')).toEqual("default-src 'self'");
  expect(response.headers.get('Location')).toEqual('https://app.test/next');
});

test('CORS and the action channel preserve both Vary fields at dispatch', async () => {
  const app = createWinterCgApp();
  app.use('*', createCorsMiddleware({ origin: ['https://app.test'] }));
  app.use('*', (request) => {
    const scope = boundRequestScope(request)!;
    scope.header('Vary', 'X-OpenElement-Action');
    return Promise.resolve(scope.text('invalid', 422));
  });
  const response = await app.fetch(new Request('https://app.test/form', { method: 'POST' }));
  expect(response.headers.get('vary')).toBe('X-OpenElement-Action, Origin');
});

test('the generated built-in chain composes through Hono on one raw answer', async () => {
  // The generated entry registers requestId, logger, cors, securityHeaders
  // and the CSP middleware in this order through `app.useHono`/`app.use`.
  const app = createWinterCgApp();
  app.use('*', createRequestIdMiddleware());
  app.use('*', createCorsMiddleware({ origin: ['https://allowed.test'], credentials: true }));
  app.use('*', createSecureHeadersMiddleware());
  app.use('*', async (_request, next) => {
    const response = await next();
    return withMutableHeaders(response, (headers) =>
      headers.set('Content-Security-Policy', "default-src 'self'"),
    );
  });
  app.all('/x', () => new Response('ok', { headers: { 'X-Powered-By': 'leak' } }));
  const response = await app.fetch(
    new Request('https://app.test/x', {
      headers: { origin: 'https://allowed.test', 'X-Request-Id': 'in-id_1' },
    }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('X-Request-Id')).toBe('in-id_1');
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://allowed.test');
  expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true');
  expect(response.headers.get('Vary')).toBe('Origin');
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(response.headers.get('X-Powered-By')).toBeNull();
  expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'self'");

  const head = await app.fetch(
    new Request('https://app.test/x', {
      method: 'HEAD',
      headers: { origin: 'https://allowed.test' },
    }),
  );
  expect(head.status).toBe(200);
  expect(head.body).toBeNull();
  expect(head.headers.get('Access-Control-Allow-Origin')).toBe('https://allowed.test');
  expect(head.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(head.headers.get('X-Request-Id')).toMatch(/^[\w\-=]+$/);
});
