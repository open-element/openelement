/**
 * Unit tests for a built-in middleware meeting a header-guard-immutable
 * response (R5-1, the #1560 composition follow-up). `Response.redirect()` and
 * a proxied `fetch()` response both carry an immutable header list, so the
 * in-place `response.headers.append('Vary', 'Origin')` the cors built-in
 * performs after `await next()` throws `TypeError: immutable`, which
 * `app.fetch` catches into a plain-text 500 — the redirect and the proxied
 * body never reach the client.
 *
 * R1/R2 pin the target contract: the response answers with its own status and
 * body, the CORS allow-origin, and the appended `Vary`. P1–P5 pin the behavior
 * that must not move: the wildcard no-Vary path, the in-place append on a
 * mutable response, the origin denial path, the post-next channel rebuild,
 * and the untouched pass-through identity.
 */
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createCorsMiddleware } from '../src/vite/internal/server-runtime/middleware.ts';
import {
  boundRequestScope,
  createWinterCgApp,
} from '../src/vite/internal/server-runtime/wintercg.ts';

const ORIGIN = 'http://example.com';
const TARGET = 'http://example.com/target';
const PROXIED_BODY = 'proxied body';

/** The loopback upstream R2/P1 proxy; `close` must run before the suite ends. */
interface Upstream {
  url: string;
  close: () => Promise<void>;
}

/**
 * A loopback `node:http` upstream answering what a real proxy forwards: 200,
 * `content-type: text/plain`, `vary: Accept-Encoding`, body `proxied body`.
 */
async function bootUpstream(): Promise<Upstream> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain', vary: 'Accept-Encoding' });
    response.end(PROXIED_BODY);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the loopback upstream did not bind a TCP port');
  }
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

/** A request carrying the browser's `Origin` header — the shape every case sends. */
function withOrigin(origin = ORIGIN): Request {
  return new Request('https://app.test/', { headers: { origin } });
}

describe('built-in middleware meets a header-guard-immutable response', () => {
  let upstream: Upstream | undefined;

  beforeAll(async () => {
    upstream = await bootUpstream();
  });

  afterAll(async () => {
    await upstream?.close();
  });

  test('R1: cors with a fixed origin lets Response.redirect() answer 302', async () => {
    const app = createWinterCgApp();
    app.useHono('*', createCorsMiddleware({ origin: ORIGIN }));
    app.use('*', () => Response.redirect(TARGET));
    const response = await app.fetch(withOrigin());
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(TARGET);
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(response.headers.get('vary')).toBe('Origin');
    expect(response.body).toBeNull();
    await expect(response.text()).resolves.toBe('');
  });

  test('R2: cors with a fixed origin lets a proxied fetch() response pass through', async () => {
    const app = createWinterCgApp();
    app.useHono('*', createCorsMiddleware({ origin: ORIGIN }));
    app.use('*', () => fetch(upstream!.url));
    const response = await app.fetch(withOrigin());
    expect(response.status).toBe(200);
    expect(response.headers.get('vary')).toBe('Accept-Encoding, Origin');
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
    await expect(response.text()).resolves.toBe(PROXIED_BODY);
  });

  test('P1: cors wildcard origin passes the proxied response without appending Vary', async () => {
    const app = createWinterCgApp();
    app.useHono('*', createCorsMiddleware({ origin: '*' }));
    app.use('*', () => fetch(upstream!.url));
    const response = await app.fetch(withOrigin());
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('vary')).toBe('Accept-Encoding');
    await expect(response.text()).resolves.toBe(PROXIED_BODY);
  });

  test('P2: cors appends Vary in place on a mutable response', async () => {
    const app = createWinterCgApp();
    app.useHono('*', createCorsMiddleware({ origin: ORIGIN }));
    app.use('*', () => new Response('ok', { headers: { vary: 'Accept-Encoding' } }));
    const response = await app.fetch(withOrigin());
    expect(response.status).toBe(200);
    expect(response.headers.get('vary')).toBe('Accept-Encoding, Origin');
    await expect(response.text()).resolves.toBe('ok');
  });

  test('P3: cors denies an unlisted origin yet still appends Vary', async () => {
    const app = createWinterCgApp();
    app.useHono('*', createCorsMiddleware({ origin: ['https://allowed.test'] }));
    app.use('*', () => new Response('ok'));
    const response = await app.fetch(withOrigin('https://other.test'));
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('vary')).toBe('Origin');
  });

  test('R3: cors with a fixed origin passes an opaque answer through unchanged', async () => {
    // An opaque answer (status 0) cannot be rebuilt and its header list is not
    // observable: the built-in header write must pass it as is instead of
    // containing a 500 that replaces the answer.
    const app = createWinterCgApp();
    app.useHono('*', createCorsMiddleware({ origin: ORIGIN }));
    const opaque = Response.error();
    app.use('*', () => opaque);
    const response = await app.fetch(withOrigin());
    expect(response).toBe(opaque);
    expect(response.status).toBe(0);
    expect(response.type).toBe('error');
  });

  test('P4: a post-next scope header rebuilds a redirect through the channel', async () => {
    const app = createWinterCgApp();
    app.use('*', async (request, next) => {
      const response = await next();
      boundRequestScope(request)!.header('x-after-next', '1');
      return response;
    });
    app.use('*', () => Response.redirect(TARGET));
    const response = await app.fetch(withOrigin());
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(TARGET);
    expect(response.headers.get('x-after-next')).toBe('1');
  });

  test('P5: a channel-free pass-through returns the handler response object itself', async () => {
    let returned: Response | undefined;
    const app = createWinterCgApp();
    app.route(() => {
      const response = Response.error();
      returned = response;
      return response;
    });
    const response = await app.fetch(new Request('https://app.test/'));
    expect(response).toBe(returned);
    expect(response.status).toBe(0);
    expect(response.type).toBe('error');
  });
});
