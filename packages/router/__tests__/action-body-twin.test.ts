/**
 * @openelement/router — the action body twin on a non-genuine Request
 * (slice c2-twin).
 *
 * `createActionBodyLimit` buffers a stream body and swaps the bound scope's
 * request for a buffered twin, so the handler's `formData()` read sees exactly
 * the admitted bytes. The dev door's request is not a brand-genuine
 * `Request`: `@hono/node-server` creates it with `Object.create` on the
 * `Request` prototype (own accessors; no constructor ran on it). A swap that
 * copy-constructs the incoming request throws a brand `TypeError` on it, and
 * the action POST ends in the plain-text 500 of the composition boundary —
 * after the body was fully reassembled.
 *
 * `lightweightRequest` mirrors that object. Every test drives the real limit
 * through the real WinterCG app, so each verdict is the status a host
 * observes. Contract: the twin is built from the request's own parts, so a
 * streaming action body reaches its handler whatever object the host hands
 * over, and a genuine `Request` is swapped exactly as before (C2).
 */
import { expect, test } from 'vitest';
import { createActionBodyLimit } from '../src/vite/internal/server-runtime/action-runtime.ts';
import {
  boundRequestScope,
  createWinterCgApp,
} from '../src/vite/internal/server-runtime/wintercg.ts';

const SUBSCRIBE = 'https://pages.example.test/subscribe';
const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';

/**
 * The dev door's request object: `@hono/node-server` creates it with
 * `Object.create` on the `Request` prototype and defines `method`, `url`,
 * `headers`, `signal` and `body` as own properties — the prototype chain
 * reaches `Request.prototype`, but no constructor ran on it, so it carries
 * none of the private state the `Request` copy-constructor reads.
 *
 * Every value is copied from a genuine `Request` built from the same parts
 * (the accessors' values, as own data properties here), so the brand is the
 * only difference between the two objects.
 */
function lightweightRequest(
  url: string,
  body: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Request {
  const genuine = new Request(url, {
    method: 'POST',
    headers: { ...headers, 'transfer-encoding': 'chunked' },
    body,
    duplex: 'half',
    ...(signal ? { signal } : {}),
  } as RequestInit);
  const lightweight: Request = Object.create(Request.prototype);
  for (const key of ['url', 'method', 'headers', 'signal', 'body'] as const) {
    Object.defineProperty(lightweight, key, {
      value: genuine[key],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return lightweight;
}

/**
 * The other dev door detail: `@hono/node-server` hands over its own
 * `RequestHeaders` object — iterable of `[name, value]` pairs with `get` and
 * `has`, but NOT a `Headers` instance. Replaces the lightweight request's
 * `headers` with that shape, reading the same genuine headers.
 */
function withRequestHeaders(request: Request): Request {
  const source = request.headers;
  const requestHeaders = {
    [Symbol.iterator]: () => source[Symbol.iterator](),
    get: (name: string) => source.get(name),
    has: (name: string) => source.has(name),
  };
  Object.defineProperty(request, 'headers', {
    value: requestHeaders,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  return request;
}

/**
 * The real limit as the first element of a real chain, the way the generated
 * entry registers it. The handler reads the swapped twin through the bound
 * scope (never its own parameter) and answers with the `email` field it
 * parsed.
 */
async function runThroughBodyLimit(
  request: Request,
  maxSize = 1024,
): Promise<{ response: Response; reached: boolean; twin: Request | undefined }> {
  const limit = createActionBodyLimit(maxSize);
  const app = createWinterCgApp();
  let reached = false;
  let twin: Request | undefined;
  app.use('*', (incoming) =>
    limit(incoming, {}, async () => {
      reached = true;
      twin = boundRequestScope(incoming)!.req.raw;
      const form = await twin.formData();
      return new Response(form.get('email') ?? '');
    }),
  );
  return { response: await app.fetch(request), reached, twin };
}

test('the lightweight fixture is not a brand-genuine Request (the dev door shape)', () => {
  const lightweight = lightweightRequest(SUBSCRIBE, 'email=a@b.test', {
    'content-type': FORM_CONTENT_TYPE,
  });
  // The prototype chain reaches Request.prototype ...
  expect(lightweight instanceof Request).toBe(true);
  // ... but no constructor ran on it: the copy-constructor rejects the brand.
  // If this ever passes, the premise of this file is gone: rewrite the file,
  // do not patch it.
  expect(() => new Request(lightweight)).toThrow(TypeError);
});

test('a chunked action body on a non-genuine Request reaches its handler', async () => {
  const controller = new AbortController();
  const lightweight = lightweightRequest(
    SUBSCRIBE,
    'email=a@b.test',
    {
      'content-type': FORM_CONTENT_TYPE,
    },
    controller.signal,
  );
  const { response, reached, twin } = await runThroughBodyLimit(lightweight);
  expect(response.status, 'the chunked action reaches its handler').toEqual(200);
  expect(await response.text()).toEqual('a@b.test');
  expect(reached).toBe(true);
  expect(twin).toBeDefined();
  const swapped = twin!;
  expect(swapped).not.toBe(lightweight);
  expect(swapped.method).toEqual('POST');
  expect(swapped.url).toEqual(SUBSCRIBE);
  expect(swapped.headers.get('content-type')).toEqual(FORM_CONTENT_TYPE);
  expect(swapped.signal.aborted).toBe(false);
  controller.abort('client went away');
  expect(swapped.signal.aborted, "the twin rides the request's abort signal").toBe(true);
  expect(swapped.signal.reason).toBe('client went away');
});

test('the twin keeps the content type when the request headers are iterable but not a Headers instance', async () => {
  const lightweight = withRequestHeaders(
    lightweightRequest(SUBSCRIBE, 'email=a@b.test', { 'content-type': FORM_CONTENT_TYPE }),
  );
  expect(lightweight.headers instanceof Headers, 'the fixture mirrors the shape').toBe(false);
  const { response, twin } = await runThroughBodyLimit(lightweight);
  expect(response.status).toEqual(200);
  expect(twin).toBeDefined();
  const swapped = twin!;
  expect(swapped.method).toEqual('POST');
  expect(swapped.url).toEqual(SUBSCRIBE);
  expect(swapped.headers.get('content-type')).toEqual(FORM_CONTENT_TYPE);
});

test('an over-limit chunked body on a non-genuine Request is still refused with 413', async () => {
  const limit = createActionBodyLimit(16);
  const app = createWinterCgApp();
  let nextCalled = false;
  app.use('*', (request) =>
    limit(request, {}, () => {
      nextCalled = true;
      return Promise.resolve(new Response('next'));
    }),
  );
  const response = await app.fetch(
    lightweightRequest(SUBSCRIBE, 'email=' + 'x'.repeat(64), {
      'content-type': FORM_CONTENT_TYPE,
    }),
  );
  expect(response.status).toEqual(413);
  expect(nextCalled, 'the limit path never reaches the twin').toBe(false);
});

test('a genuine Request is swapped the same way', async () => {
  const controller = new AbortController();
  const genuine = new Request(SUBSCRIBE, {
    method: 'POST',
    headers: { 'content-type': FORM_CONTENT_TYPE, 'transfer-encoding': 'chunked' },
    body: 'email=a@b.test',
    duplex: 'half',
    signal: controller.signal,
  } as RequestInit);
  const { response, reached, twin } = await runThroughBodyLimit(genuine);
  expect(response.status).toEqual(200);
  expect(await response.text()).toEqual('a@b.test');
  expect(reached).toBe(true);
  expect(twin).toBeDefined();
  const swapped = twin!;
  expect(swapped).not.toBe(genuine);
  expect(swapped.signal.aborted).toBe(false);
  controller.abort('client went away');
  expect(swapped.signal.aborted, "the twin rides the request's abort signal").toBe(true);
  expect(swapped.signal.reason).toBe('client went away');
});
