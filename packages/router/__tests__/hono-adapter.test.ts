/**
 * Unit tests for the Hono adapters: the thin WinterCG boundary conversions
 * (`toFetchHandler`, `toHonoHandler`) and the `createHonoAdapter` host bridge.
 * Hono is a regular dependency and a replaceable internal/optional engine;
 * the public HTTP boundary stays `Request`/`Response`.
 */
import { expect, test, vi } from 'vitest';
import { Hono } from 'hono';
import {
  createHonoAdapter,
  toFetchHandler,
  toHonoHandler,
  type WinterCgHandler,
} from '../src/hono-adapter.ts';
import type { HttpHandler } from '../src/http.ts';

test('the adapter mounts the handler for every method and delegates the raw request', async () => {
  const seen: Array<{ method: string; url: string; env: Record<string, unknown> }> = [];
  const handler: WinterCgHandler = (request, env) => {
    seen.push({ method: request.method, url: request.url, env: env ?? {} });
    return Promise.resolve(new Response('delegated', { status: 201 }));
  };
  const app = await createHonoAdapter(handler);

  const got = await app.fetch(new Request('https://app.test/api/hello'));
  expect(got.status).toEqual(201);
  expect(await got.text()).toEqual('delegated');
  expect(seen[0]?.method).toEqual('GET');
  expect(seen[0]?.url).toEqual('https://app.test/api/hello');
  // No host env handed in: the adapter supplies the empty record, never undefined.
  expect(seen[0]?.env).toEqual({});

  const posted = await app.fetch(new Request('https://app.test/api/hello', { method: 'POST' }));
  expect(posted.status).toEqual(201);
  expect(seen[1]?.method).toEqual('POST');
});

test('HEAD cancels a raw handler stream before Hono strips it, while GET retains it', async () => {
  const cancel = vi.fn();
  const app = await createHonoAdapter(({ method }) => {
    const body = new ReadableStream({ cancel });
    return Promise.resolve(new Response(body, { status: 202, headers: { 'x-method': method } }));
  });
  const head = await app.request('/', { method: 'HEAD' });
  expect([head.status, head.headers.get('x-method'), head.body]).toEqual([202, 'HEAD', null]);
  const get = await app.request('/');
  expect(cancel).toHaveBeenCalledTimes(1);
  await get.body!.cancel();
  expect(cancel).toHaveBeenCalledTimes(2);
});

test('the adapter threads the host env binding and a missing execution context as undefined', async () => {
  let seenEnv: unknown;
  let seenPlatform: unknown;
  const handler: WinterCgHandler = (_request, env, platform) => {
    seenEnv = env;
    seenPlatform = platform;
    return Promise.resolve(new Response('ok'));
  };
  const app = await createHonoAdapter(handler);

  await app.fetch(new Request('https://app.test/'), { DEPLOY: '1' });
  expect(seenEnv).toEqual({ DEPLOY: '1' });
  // A plain fetch dispatch carries no execution context: the adapter must not
  // fabricate one (the generated handlers guard on undefined).
  expect(seenPlatform).toBeUndefined();
});

test('toHonoHandler derives the route context from Hono and composes with Hono middleware', async () => {
  const seen: Array<{
    method: string;
    params: Record<string, string>;
    query: string | null;
    url: string;
  }> = [];
  const handler: HttpHandler = (request, route) => {
    seen.push({
      method: request.method,
      params: route.params,
      query: route.searchParams.get('view'),
      url: route.url.href,
    });
    return Response.json({ id: route.params.id, method: request.method });
  };
  const app = new Hono();
  app.use('/items/*', async (c, next) => {
    await next();
    c.header('x-host', 'yes');
  });
  app.get('/items/:id', toHonoHandler(handler));
  app.post('/items/:id', toHonoHandler(handler));
  app.notFound((c) => c.text('missing', 404));

  const get = await app.request('http://example.test/items/a%252Fb?view=full');
  expect(get.status).toBe(200);
  expect(get.headers.get('x-host')).toBe('yes');
  expect(await get.json()).toEqual({ id: 'a%2Fb', method: 'GET' });
  expect(seen[0]).toEqual({
    method: 'GET',
    params: { id: 'a%2Fb' },
    query: 'full',
    url: 'http://example.test/items/a%252Fb?view=full',
  });
  const post = await app.request('http://example.test/items/7', { method: 'POST' });
  expect(post.status).toBe(200);
  expect(await post.json()).toEqual({ id: '7', method: 'POST' });
  expect((await app.request('http://example.test/missing')).status).toBe(404);
});

test('toHonoHandler bridges next() to the Hono chain and disposes HEAD bodies', async () => {
  let cancelled = 0;
  const around: HttpHandler = async (_request, _route, next) => {
    const response = await next();
    response.headers.set('x-after', 'yes');
    return response;
  };
  const stream: HttpHandler = () =>
    new Response(
      new ReadableStream({
        cancel() {
          cancelled++;
        },
      }),
      { status: 202, headers: { 'x-head': 'yes' } },
    );
  const app = new Hono();
  app.get('/chain', toHonoHandler(around), (c) => c.text('downstream'));
  app.get('/stream', toHonoHandler(stream));

  const chain = await app.request('http://example.test/chain');
  expect(await chain.text()).toBe('downstream');
  expect(chain.headers.get('x-after')).toBe('yes');

  const head = await app.request('http://example.test/stream', { method: 'HEAD' });
  expect([head.status, head.headers.get('x-head'), head.body]).toEqual([202, 'yes', null]);
  expect(cancelled).toBe(1);
  const get = await app.request('http://example.test/stream');
  expect(get.status).toBe(202);
  await get.body!.cancel();
  expect(cancelled).toBe(2);
});

test('toFetchHandler turns a Hono app into a thin WinterCG handler with env and platform', async () => {
  const app = new Hono();
  app.get('/env', (c) => {
    let platform: unknown = null;
    try {
      platform = c.executionCtx;
    } catch {
      // A plain fetch call carries no execution context.
    }
    return c.json({ deploy: c.env?.DEPLOY ?? null, platform });
  });
  app.notFound((c) => c.text('missing', 404));
  const handler = toFetchHandler(app);

  const response = await handler(
    new Request('http://example.test/env'),
    { DEPLOY: 'prod' },
    { region: 'east' },
  );
  expect(await response.json()).toEqual({ deploy: 'prod', platform: { region: 'east' } });
  expect(await (await handler(new Request('http://example.test/missing'))).text()).toBe('missing');
});
