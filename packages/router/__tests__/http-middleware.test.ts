import { expect, test } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import { Hono } from 'hono';
import { createRouteMiddleware, type HttpRoute } from '../src/http.ts';
import {
  cors,
  createCorsMiddleware,
  csp,
  csrf,
  isCsrfAllowed,
  securityHeaders,
} from '../src/middleware.ts';
import { fromHonoApp, toHonoHandler } from '../src/hono.ts';

test('createRouteMiddleware matches static, :param, and wildcard routes, and auto-HEAD/405', async () => {
  const calls: string[] = [];
  const routes: HttpRoute[] = [
    {
      path: '/products/:id',
      handlers: {
        GET: (request, params) => {
          calls.push(`get ${params.id}`);
          return new Response(params.id ?? '', {
            headers: { 'content-type': 'text/plain', 'x-route': 'param' },
          });
        },
        POST: (_request, params) => Response.json({ posted: params.id }),
      },
    },
    {
      path: '/products/new',
      handlers: {
        GET: () => new Response('new', { headers: { 'x-route': 'static' } }),
      },
    },
    {
      path: '/files/*',
      handlers: {
        GET: () => new Response('wildcard'),
      },
    },
    {
      path: '/only-get',
      handlers: {
        GET: () => new Response('get-body', { headers: { 'x-test': 'yes' } }),
      },
    },
  ];
  const middleware = createRouteMiddleware(routes);
  const next = (): Promise<Response> => Promise.resolve(new Response('next'));

  const param = await middleware(new Request('http://localhost/products/abc123'), next);
  expect(param.status).toBe(200);
  expect(await param.text()).toBe('abc123');
  expect(param.headers.get('x-route')).toBe('param');

  const staticRoute = await middleware(new Request('http://localhost/products/new'), next);
  expect(staticRoute.headers.get('x-route')).toBe('static');
  expect(await staticRoute.text()).toBe('new');

  const wildcard = await middleware(new Request('http://localhost/files/a/b.txt'), next);
  expect(await wildcard.text()).toBe('wildcard');

  const post = await middleware(
    new Request('http://localhost/products/xyz', { method: 'POST' }),
    next,
  );
  expect(await post.json()).toEqual({ posted: 'xyz' });

  const head = await middleware(new Request('http://localhost/only-get', { method: 'HEAD' }), next);
  expect(head.status).toBe(200);
  expect(head.headers.get('x-test')).toBe('yes');
  expect(await head.text()).toBe('');

  const notAllowed = await middleware(
    new Request('http://localhost/only-get', { method: 'POST' }),
    next,
  );
  expect(notAllowed.status).toBe(405);
  expect(notAllowed.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
  expect(await notAllowed.text()).toBe('Method Not Allowed');

  const options = await middleware(
    new Request('http://localhost/only-get', { method: 'OPTIONS' }),
    next,
  );
  expect(options.status).toBe(204);
  expect(options.headers.get('Allow')).toContain('GET');

  const miss = await middleware(new Request('http://localhost/missing'), next);
  expect(await miss.text()).toBe('next');
  expect(calls).toContain('get abc123');
});

test('createRouteMiddleware validates duplicate/empty handlers', () => {
  expect(() =>
    createRouteMiddleware([
      {
        path: '/',
        handlers: { GET: () => new Response('a'), get: () => new Response('b') } as never,
      },
    ]),
  ).toThrow(TypeError);
  expect(() => createRouteMiddleware([{ path: '/', handlers: {} }])).toThrow(TypeError);
});

test('CORS rejects wildcard + credentials, blocks untrusted preflight, and reflects trusted origins', async () => {
  let error: unknown;
  try {
    createCorsMiddleware({ origin: '*', credentials: true });
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(OpenElementError);
  expect((error as OpenElementError).code).toBe('OE_ROUTER_CORS_INVALID');

  expect(() => createCorsMiddleware({ origin: 'javascript:alert(1)' })).toThrow(OpenElementError);

  const middleware = createCorsMiddleware({
    origin: 'https://app.example',
    credentials: true,
    methods: ['GET', 'POST'],
    headers: ['content-type'],
    maxAge: 600,
  });
  const next = (): Promise<Response> => Promise.resolve(new Response('ok'));

  const untrustedPreflight = await middleware(
    new Request('http://localhost/api', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
      },
    }),
    next,
  );
  expect(untrustedPreflight.status).toBe(403);
  expect(untrustedPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();
  expect(untrustedPreflight.headers.get('Vary')).toContain('Origin');

  const trustedPreflight = await middleware(
    new Request('http://localhost/api', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://app.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    }),
    next,
  );
  expect(trustedPreflight.status).toBe(204);
  expect(trustedPreflight.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example');
  expect(trustedPreflight.headers.get('Access-Control-Allow-Credentials')).toBe('true');
  expect(trustedPreflight.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST');
  expect(trustedPreflight.headers.get('Access-Control-Allow-Headers')).toBe('content-type');
  expect(trustedPreflight.headers.get('Access-Control-Max-Age')).toBe('600');
  expect(trustedPreflight.headers.get('Vary')).toContain('Origin');

  const trustedGet = await middleware(
    new Request('http://localhost/api', { headers: { origin: 'https://app.example' } }),
    next,
  );
  expect(trustedGet.status).toBe(200);
  expect(trustedGet.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example');
  expect(trustedGet.headers.get('Vary')).toContain('Origin');
  expect(await trustedGet.text()).toBe('ok');

  const untrustedGet = await middleware(
    new Request('http://localhost/api', { headers: { origin: 'https://evil.example' } }),
    next,
  );
  expect(untrustedGet.headers.get('Access-Control-Allow-Origin')).toBeNull();

  const wildcard = cors({ origin: '*', methods: ['GET'] });
  const wildcardGet = await wildcard(
    new Request('http://localhost/api', { headers: { origin: 'https://any.example' } }),
    next,
  );
  expect(wildcardGet.headers.get('Access-Control-Allow-Origin')).toBe('*');
});

test('csrf allows same-origin writes and rejects cross-origin or missing metadata fails closed', async () => {
  const middleware = csrf();
  const next = (): Promise<Response> => Promise.resolve(new Response('allowed'));
  const url = 'http://localhost:3000/action';

  const sameOrigin = await middleware(
    new Request(url, { method: 'POST', headers: { origin: 'http://localhost:3000' } }),
    next,
  );
  expect(sameOrigin.status).toBe(200);
  expect(await sameOrigin.text()).toBe('allowed');

  const crossOrigin = await middleware(
    new Request(url, { method: 'POST', headers: { origin: 'https://evil.example' } }),
    next,
  );
  expect(crossOrigin.status).toBe(403);
  expect(crossOrigin.headers.get('Cache-Control')).toBe('no-store');

  const missingMetadata = await middleware(new Request(url, { method: 'POST' }), next);
  expect(missingMetadata.status).toBe(403);

  const fetchMetadataSame = await middleware(
    new Request(url, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } }),
    next,
  );
  expect(fetchMetadataSame.status).toBe(200);

  const fetchMetadataCross = await middleware(
    new Request(url, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }),
    next,
  );
  expect(fetchMetadataCross.status).toBe(403);

  const safeGet = await middleware(new Request(url, { method: 'GET' }), next);
  expect(safeGet.status).toBe(200);
  expect(isCsrfAllowed(new Request(url, { method: 'GET' }))).toBe(true);

  const partner = csrf({ allowedOrigins: ['https://partner.example'] });
  const partnerPost = await partner(
    new Request(url, { method: 'POST', headers: { origin: 'https://partner.example' } }),
    next,
  );
  expect(partnerPost.status).toBe(200);

  expect(() => csrf({ allowedOrigins: ['*'] })).toThrow(OpenElementError);
});

test('securityHeaders sets baseline headers without overwriting downstream values', async () => {
  const middleware = securityHeaders();
  const response = await middleware(new Request('http://localhost/'), () => new Response('ok'));
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  expect(response.headers.get('Permissions-Policy')).toContain('camera=()');

  const downstream = await middleware(
    new Request('http://localhost/'),
    () => new Response('ok', { headers: { 'X-Frame-Options': 'SAMEORIGIN' } }),
  );
  expect(downstream.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');

  const custom = securityHeaders({
    headers: { 'X-Frame-Options': false, 'Cross-Origin-Opener-Policy': 'same-origin' },
  });
  const customResponse = await custom(new Request('http://localhost/'), () => new Response('ok'));
  expect(customResponse.headers.get('X-Frame-Options')).toBeNull();
  expect(customResponse.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
});

test('csp serializes strict directives, strips unsafe-inline, and supports nonce/reportOnly', async () => {
  const middleware = csp({
    'default-src': ["'self'"],
    'script-src': ["'self'", "'unsafe-inline'"],
    objectSrc: ["'none'"],
  });
  const response = await middleware(new Request('http://localhost/'), () => new Response('ok'));
  const policy = response.headers.get('Content-Security-Policy');
  expect(policy).toBe("default-src 'self'; script-src 'self'; object-src 'none'");
  expect(policy).not.toContain('unsafe-inline');

  const nonce = csp({ 'default-src': ["'self'"] }, { nonce: 'abc123', reportOnly: true });
  const nonceResponse = await nonce(new Request('http://localhost/'), () => new Response('ok'));
  expect(nonceResponse.headers.get('Content-Security-Policy-Report-Only')).toBe(
    "default-src 'self'; script-src 'nonce-abc123'",
  );

  const stringPolicy = csp("default-src 'self'; script-src 'self' 'unsafe-inline'");
  const stringResponse = await stringPolicy(
    new Request('http://localhost/'),
    () => new Response('ok'),
  );
  expect(stringResponse.headers.get('Content-Security-Policy')).toBe(
    "default-src 'self'; script-src 'self'",
  );

  const downstream = await middleware(
    new Request('http://localhost/'),
    () => new Response('ok', { headers: { 'Content-Security-Policy': "default-src 'none'" } }),
  );
  expect(downstream.headers.get('Content-Security-Policy')).toBe("default-src 'none'");
});

test('hono adapter bridges WinterCG fetch handlers and Hono apps cleanly', async () => {
  const app = new Hono();
  app.get(
    '/hello',
    toHonoHandler((request) => {
      expect(new URL(request.url).pathname).toBe('/hello');
      return new Response('hi', { headers: { 'x-from': 'fetch' } });
    }),
  );
  const honoResponse = await app.request('http://localhost/hello');
  expect(honoResponse.status).toBe(200);
  expect(honoResponse.headers.get('x-from')).toBe('fetch');
  expect(await honoResponse.text()).toBe('hi');

  const fetchHandler = fromHonoApp(app);
  const fetched = await fetchHandler(new Request('http://localhost/hello'));
  expect(await fetched.text()).toBe('hi');

  const wrapped = fromHonoApp({
    fetch: (request: Request) => new Response(`wrapped:${new URL(request.url).pathname}`),
  });
  expect(await (await wrapped(new Request('http://localhost/x'))).text()).toBe('wrapped:/x');
});
