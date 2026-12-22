/**
 * Unit tests for the single Hono adapter (#1560): the bridge that wraps a
 * plain WinterCG handler in a Hono app for host mounting. Hono is a regular
 * dependency and explicit HTTP apps export a Hono app directly; the production
 * route fixture separately covers the context bridge to the generated handler.
 */
import { expect, test, vi } from 'vitest';
import { createHonoAdapter, type WinterCgHandler } from '../src/hono-adapter.ts';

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
