import { request as httpRequest } from 'node:http';
import { afterEach, expect, test } from 'vitest';
import { wrapInDocument } from '@openelement/element/html';
import { OpenElementError } from '@openelement/protocol/errors';
import { createOpenElementHandler } from '../src/runtime/server.ts';
import { toSafeRequestUrl } from '../src/http.ts';
import { createCorsMiddleware, isCsrfAllowed } from '../src/middleware.ts';
import { startStaticServer, type RunningServer } from '../src/cli/static-serve.ts';
import { renderDocument } from '../src/document.ts';
import {
  ActionFailure,
  fail,
  isActionFailure,
  isRedirectResponse,
  redirect,
} from '../src/authoring.ts';

let server: RunningServer | null = null;

afterEach(async () => {
  if (server) {
    await server.close();
    server = null;
  }
});

function rawPost(
  port: number,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path,
        headers: { ...headers, 'content-length': '0' },
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    request.on('error', reject);
    request.end();
  });
}

test('toSafeRequestUrl rejects relative raw URLs and keeps protocol-relative paths on the safe host', () => {
  expect(toSafeRequestUrl('relative/path', 'localhost', 'localhost')).toBeNull();
  expect(toSafeRequestUrl('/ok', 'bad/host', 'localhost')?.origin).toBe('http://localhost');
  expect(toSafeRequestUrl('/ok', 'example.com:8080', 'localhost')?.origin).toBe(
    'http://example.com:8080',
  );
  const spoof = toSafeRequestUrl('//attacker.example/api/action', 'example.com', 'localhost');
  expect(spoof).not.toBeNull();
  expect(spoof!.origin).toBe('http://example.com');
  expect(spoof!.pathname).toBe('//attacker.example/api/action');
});

test('protocol-relative POST paths cannot spoof the CSRF origin through the Node bridge', async () => {
  const seen: string[] = [];
  server = await startStaticServer({
    port: 0,
    fetchHandler: (request) => {
      seen.push(request.url);
      const allowed = isCsrfAllowed(request);
      return new Response(allowed ? 'allowed' : 'forbidden', { status: allowed ? 200 : 403 });
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  const spoofed = await rawPost(server.port, '//attacker.example/api/action', {
    host: `127.0.0.1:${server.port}`,
    origin: 'http://attacker.example',
    'content-type': 'application/x-www-form-urlencoded',
  });
  expect(spoofed.status).toBe(403);
  expect(spoofed.body).toBe('forbidden');
  expect(seen).toHaveLength(1);
  const parsed = new URL(seen[0]!);
  expect(parsed.origin).toBe(origin);
  expect(parsed.pathname).toBe('//attacker.example/api/action');

  const sameOrigin = await rawPost(server.port, '//attacker.example/api/action', {
    host: `127.0.0.1:${server.port}`,
    origin,
    'content-type': 'application/x-www-form-urlencoded',
  });
  expect(sameOrigin.status).toBe(200);
});

test('CORS adds Vary: Origin for absent and disallowed origins on non-wildcard policies', async () => {
  const middleware = createCorsMiddleware({ origin: 'https://app.example' });
  const next = (): Promise<Response> => Promise.resolve(new Response('ok'));
  const absent = await middleware(new Request('http://localhost/api', { headers: {} }), next);
  expect(absent.headers.get('Access-Control-Allow-Origin')).toBeNull();
  expect(absent.headers.get('Vary')).toBe('Origin');
  const disallowed = await middleware(
    new Request('http://localhost/api', { headers: { origin: 'https://evil.example' } }),
    next,
  );
  expect(disallowed.headers.get('Access-Control-Allow-Origin')).toBeNull();
  expect(disallowed.headers.get('Vary')).toBe('Origin');
  const wildcard = createCorsMiddleware({ origin: '*' });
  const wildcardAbsent = await wildcard(new Request('http://localhost/api', { headers: {} }), next);
  expect(wildcardAbsent.headers.get('Vary')).toBeNull();
});

test('Node HTTP bridge forwards multiple Set-Cookie headers as separate values', async () => {
  server = await startStaticServer({
    port: 0,
    fetchHandler: () =>
      new Response('ok', {
        headers: [
          ['set-cookie', 'a=1; Path=/'],
          ['set-cookie', 'b=2; Path=/'],
        ],
      }),
  });
  const response = await fetch(`${server.url}/cookies`);
  expect(response.status).toBe(200);
  expect(response.headers.getSetCookie?.()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
});

test('head fragments reject style breakouts, entity-encoded sinks and blocked meta policies', () => {
  const expectHeadError = (fragment: string): void => {
    let caught: unknown;
    try {
      renderDocument({
        routeHead: { dangerouslyHeadFragments: [fragment] },
        body: '<main />',
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OpenElementError);
    expect((caught as OpenElementError).code).toBe('UNSAFE_HEAD_INJECTION');
  };

  expectHeadError('<style>body{color:red}</style/x><script>alert(1)</script><style></style>');
  expectHeadError('<link rel="stylesheet" href="java&#115;cript:alert(1)">');
  expectHeadError('<meta http-equiv="&#114;efresh" content="0;url=/next">');
  expectHeadError('<meta http-equiv="set-cookie" content="a=1">');
  expectHeadError('<meta http-equiv="Content-Security-Policy" content="default-src *">');

  const safe = renderDocument({
    routeHead: {
      dangerouslyHeadFragments: [
        '<meta name="robots" content="noindex">',
        '<link rel="preload" href="/font.woff2" as="font">',
        '<style>.ok{color:red}</style>',
      ],
    },
    body: '<main />',
  });
  expect(safe).toContain('<meta name="robots" content="noindex">');
  expect(safe).toContain('<link rel="preload" href="/font.woff2" as="font">');
  expect(safe).toContain('<style>.ok{color:red}</style>');
});

test('document nonce is emitted on classic scripts, island loader and speculation rules', () => {
  const html = renderDocument({
    nonce: 'n0nce',
    scripts: [
      { src: '/module.js' },
      { src: '/classic.js', classic: true, defer: true },
      { classic: true, inline: 'console.log(1)' },
    ],
    islandLoader: { src: '/islands.js', registry: { 'my-counter': '/counter.js' } },
    speculationRules: true,
    body: '<main />',
  });
  const nonceTags = [...html.matchAll(/<script[^>]*\snonce="n0nce"/g)];
  expect(nonceTags.length).toBeGreaterThanOrEqual(5);
  expect(html).toContain('<script defer src="/classic.js" nonce="n0nce"></script>');
  expect(html).toContain('<script nonce="n0nce">console.log(1)</script>');
  expect(html).toContain('<script type="module" src="/islands.js" nonce="n0nce" data-oe-islands=');
  expect(html).toContain('<script type="speculationrules" nonce="n0nce">');
});

test('redirects and failures brand privately and reject unsafe redirect shapes', () => {
  for (const location of [
    '//evil.example/next',
    '/\\evil.example',
    'ftp://evil.example/x',
    'javascript:alert(1)',
  ]) {
    expect(() => redirect(location), location).toThrow(OpenElementError);
  }
  expect(redirect('/login').location).toBe('/login');
  expect(redirect('./next').location).toBe('./next');
  expect(redirect('?a=1').location).toBe('?a=1');
  expect(redirect('https://example.com/ok').location).toBe('https://example.com/ok');

  const redirectResponse = redirect('/next');
  expect(isRedirectResponse(redirectResponse)).toBe(true);
  expect(isRedirectResponse({ __oeRedirect: true, location: '/x', status: 303 })).toBe(false);
  expect(
    isRedirectResponse({
      [Symbol.for('oe.router.redirect')]: true,
      location: '/x',
      status: 200,
    }),
  ).toBe(false);

  const failure = fail(422, { field: 'name' });
  expect(failure).toBeInstanceOf(ActionFailure);
  expect(isActionFailure(failure)).toBe(true);
  expect(isActionFailure({ __oeActionFailure: true, status: 422 })).toBe(false);
  expect(isActionFailure({ [Symbol.for('oe.router.fail')]: true, status: 422, data: {} })).toBe(
    true,
  );
  expect(isActionFailure({ [Symbol.for('oe.router.fail')]: true, status: 302, data: {} })).toBe(
    false,
  );
});

test('API dispatch ignores inherited methods and unknown HTTP verbs', async () => {
  const module = Object.create({ GET: () => new Response('inherited') }) as Record<string, unknown>;
  module.POST = () => new Response('posted');
  const handler = createOpenElementHandler({
    routes: [],
    csrf: false,
    apiRoutes: [{ path: '/api/item', module: module as never }],
  });
  const post = await handler(new Request('http://localhost/api/item', { method: 'POST' }));
  expect(post.status).toBe(200);
  expect(await post.text()).toBe('posted');
  const get = await handler(new Request('http://localhost/api/item'));
  expect(get.status).toBe(405);
  expect(get.headers.get('Allow')).toBe('POST');
  const weird = await handler(new Request('http://localhost/api/item', { method: 'PATCH' }));
  expect(weird.status).toBe(405);
});

test('SSR body document rejects unsafe script/link/preload URLs and sanitizes head extras', () => {
  expect(() =>
    wrapInDocument('<main />', { scripts: [{ src: 'javascript:alert(1)' }] }),
  ).toThrowError(OpenElementError);
  expect(() =>
    wrapInDocument('<main />', { links: [{ rel: 'stylesheet', href: 'data:text/css,x' }] }),
  ).toThrowError(OpenElementError);
  expect(() => wrapInDocument('<main />', { entryPreloads: ['javascript:alert(1)'] })).toThrowError(
    OpenElementError,
  );

  const html = wrapInDocument('<main />', {
    headExtras:
      '<meta name="ok" content="1"><script>alert(1)</script><iframe src="https://evil.example"></iframe>' +
      '<meta http-equiv="refresh" content="0"><link rel="stylesheet" href="javascript:alert(1)">' +
      '<meta name="bad" onerror="alert(1)" content="x"><title>Hi <b>x</b></title><style>.ok{color:red}</style>',
  });
  expect(html).toContain('<meta name="ok" content="1">');
  expect(html).toContain('<title>Hi &lt;b&gt;x&lt;/b&gt;</title>');
  expect(html).toContain('<style>.ok{color:red}</style>');
  expect(html).not.toContain('<script');
  expect(html).not.toContain('<iframe');
  expect(html).not.toContain('refresh');
  expect(html).not.toContain('javascript:');
  expect(html).not.toContain('onerror');
});
