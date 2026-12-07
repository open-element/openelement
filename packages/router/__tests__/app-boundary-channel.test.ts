/**
 * @openelement/router — the app boundary's response-header channel and the
 * dispatch classes around it, characterized (Alpha19 close-out, R6).
 *
 * `createWinterCgApp().fetch()` is the boundary every runtime serves through —
 * the dev server, the start CLI, Nitro, the SSG prerender. Once the chain has
 * answered, `applyChannelHeaders` merges the per-request header channel into
 * the answer and `finish` disposes a HEAD answer. These tests pin what that
 * boundary does today, white-box and without a server; only A9 needs a real
 * loopback `node:http` origin, so a handler answer has a non-empty `url`:
 *
 *   - A1–A2: the channel wins on every header except `content-type`;
 *   - A3: an empty channel returns the very Response object the chain built;
 *   - A4–A5: the channel rides a replaced answer, and the merge is a boundary
 *     — no middleware sees a channel header on the answer it got from `next()`;
 *   - A6–A7: a streamed body is not buffered (the boundary and the page-handler
 *     merge);
 *   - A8: the SSG prerender dispatch hands its env marker to the request scope;
 *   - A9: the response-identity / `url` / `type` class — a KNOWN difference,
 *     characterized, not a desired contract;
 *   - A10: a middleware may await `next()` twice — today's behaviour, not a
 *     claim of Hono equivalence.
 *
 * The streaming test must fail, never hang, under a buffering implementation:
 * every read is bounded to 2 s and the producer is released in `finally`.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import {
  isSsgPrerenderDispatch,
  mergeChannelHeaders,
  SSG_PRERENDER_ENV_KEY,
} from '../src/vite/internal/server-runtime/response-channel.ts';
import { ssgRender } from '../src/vite/internal/ssg/index.ts';
import {
  boundRequestScope,
  createWinterCgApp,
  type OpenElementRequestScope,
  type WinterCgFetchMiddleware,
} from '../src/vite/internal/server-runtime/wintercg.ts';
import { createMockBundle } from './ssg-render-testlib.ts';

/** The deadline every bounded read races against: a buffering boundary fails here. */
const DEADLINE_MS = 2000;

/** What `within()` resolves with when the promise outran its deadline. */
const TIMED_OUT = Symbol('timed out');

/** Race a promise against a deadline — the sentinel instead of a hang. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** One bounded read of a stream: its text, '' once the stream is done, a throw on a stall. */
async function nextChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const chunk = await within(reader.read(), DEADLINE_MS);
  if (chunk === TIMED_OUT) throw new Error(`the stream delivered no chunk within ${DEADLINE_MS}ms`);
  return chunk.done ? '' : new TextDecoder().decode(chunk.value);
}

/** The scope `app.fetch` binds to a dispatched request; absent only outside the app. */
function scopeOf(request: Request): OpenElementRequestScope {
  const scope = boundRequestScope(request);
  if (!scope) throw new Error('no request scope is bound: the request never entered app.fetch');
  return scope;
}

/** A loopback `node:http` origin — the only way a handler answer gets a non-empty `url`. */
interface LoopbackOrigin {
  url: string;
  close: () => Promise<void>;
}

/** A loopback origin answering 200, `content-type: text/plain`, `x-upstream: kept`. */
async function bootLoopbackOrigin(): Promise<LoopbackOrigin> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain', 'x-upstream': 'kept' });
    response.end('upstream body');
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
    throw new Error('the loopback origin did not bind a TCP port');
  }
  return {
    url: `http://127.0.0.1:${address.port}/upstream`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

/** A middleware answering with a real `fetch()` of the origin, recording the object it got. */
function proxyTo(url: string, seen: Response[]): WinterCgFetchMiddleware {
  return () =>
    fetch(url).then((response) => {
      seen.push(response);
      return response;
    });
}

// Contract: the channel overrides a header the handler set itself, before next() or after it.
test('A1: a channel header overrides one the handler set itself — written before next(), and after it', async () => {
  for (const timing of ['before next()', 'after next()']) {
    const app = createWinterCgApp();
    app.use('*', async (request, next) => {
      if (timing === 'before next()') scopeOf(request).header('x-a', 'channel');
      const response = await next();
      if (timing === 'after next()') scopeOf(request).header('x-a', 'channel');
      return response;
    });
    app.route([
      {
        id: 'root',
        path: '/',
        handlers: { GET: () => new Response('ok', { headers: { 'x-a': 'handler' } }) },
      },
    ]);
    const response = await app.fetch(new Request('http://localhost/'));
    expect(response.headers.get('x-a'), `x-a with the channel written ${timing}`).toBe('channel');
    expect(await response.text(), `body with the channel written ${timing}`).toBe('ok');
  }
});

// Contract: content-type is the one exception — the handler's media type stands.
test('A2: the content-type exception — the channel never replaces the handler media type', async () => {
  const app = createWinterCgApp();
  app.use('*', (request, next) => {
    scopeOf(request).header('content-type', 'text/html');
    return next();
  });
  app.route([
    {
      id: 'root',
      path: '/',
      handlers: {
        GET: () => new Response('# heading', { headers: { 'content-type': 'text/markdown' } }),
      },
    },
  ]);
  const response = await app.fetch(new Request('http://localhost/'));
  expect(response.headers.get('content-type')).toBe('text/markdown');
  expect(await response.text()).toBe('# heading');
});

// Contract: an empty channel returns the very Response object the chain built.
test('A3: an empty channel keeps identity — app.fetch resolves to the very Response the chain built', async () => {
  const known = new Response('known');
  const routed = createWinterCgApp();
  routed.route(() => Promise.resolve(known));
  expect(await routed.fetch(new Request('http://localhost/'))).toBe(known);

  const mounted = new Response('mounted', { status: 201 });
  const mountedApp = createWinterCgApp();
  mountedApp.all('/m', () => mounted);
  expect(await mountedApp.fetch(new Request('http://localhost/m'))).toBe(mounted);

  const missing = new Response('no such page', { status: 404 });
  const terminal = createWinterCgApp();
  terminal.notFound(() => missing);
  expect(await terminal.fetch(new Request('http://localhost/nope'))).toBe(missing);
});

// Contract: the channel rides whatever response leaves the chain — even a middleware's own.
test('A4: the channel rides a response a middleware replaced after the handler ran', async () => {
  const app = createWinterCgApp();
  // A: writes the channel header, then lets the rest of the chain run.
  app.use('*', (request, next) => {
    scopeOf(request).header('x-ch', '1');
    return next();
  });
  // B: awaits the handler's answer, discards it and answers its own response.
  app.use('*', async (_request, next) => {
    await next();
    return new Response('replaced', { headers: { 'x-replaced': '1' } });
  });
  app.route([{ id: 'root', path: '/', handlers: { GET: () => new Response('handler') } }]);
  const response = await app.fetch(new Request('http://localhost/'));
  expect(await response.text()).toBe('replaced');
  expect(response.headers.get('x-ch')).toBe('1');
  expect(response.headers.get('x-replaced')).toBe('1');
});

// Contract: the merge happens at the app boundary, after every middleware has returned.
test('A5: the merge is a boundary, not a middleware-visible merge — the answer an inner middleware got from next() carries no channel header yet', async () => {
  let seenInside: string | null | undefined;
  const app = createWinterCgApp();
  // Outer: writes the channel header before the rest of the chain runs.
  app.use('*', (request, next) => {
    scopeOf(request).header('x-ch', '1');
    return next();
  });
  // Inner: records what the answer it got back from next() carries.
  app.use('*', async (_request, next) => {
    const response = await next();
    seenInside = response.headers.get('x-ch');
    return response;
  });
  app.route([{ id: 'root', path: '/', handlers: { GET: () => new Response('ok') } }]);
  const response = await app.fetch(new Request('http://localhost/'));
  expect(seenInside, 'the channel header is not on the answer inside the chain').toBeNull();
  expect(response.headers.get('x-ch'), 'the client sees the channel header').toBe('1');
});

// Contract: the boundary rebuilds a streamed answer around the live stream — nothing is buffered.
test('A6: a streaming answer is not buffered at the boundary — the first chunk is read while the producer is still parked', async () => {
  const encoder = new TextEncoder();
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode('chunk-1;'));
      await gate;
      controller.enqueue(encoder.encode('chunk-2'));
      controller.close();
    },
  });
  let produced: Response | undefined;
  let readHeader: string | null | undefined;
  const app = createWinterCgApp();
  // A channel header: the boundary rebuilds the answer around the stream.
  app.use('*', (request, next) => {
    scopeOf(request).header('x-ch', '1');
    return next();
  });
  // A second middleware that only reads a request header and passes the answer on.
  app.use('*', (request, next) => {
    readHeader = request.headers.get('x-probe');
    return next();
  });
  app.route([
    {
      id: 'stream',
      path: '/',
      handlers: {
        GET: () => {
          produced = new Response(stream);
          return produced;
        },
      },
    },
  ]);
  const request = new Request('http://localhost/', { headers: { 'x-probe': 'read-me' } });
  try {
    const response = await within(app.fetch(request), DEADLINE_MS);
    if (response === TIMED_OUT) {
      throw new Error('the boundary did not answer while the producer was parked: buffered');
    }
    expect(response, 'the boundary rebuilt the answer').not.toBe(produced);
    expect(response.headers.get('x-ch')).toBe('1');
    expect(readHeader).toBe('read-me');
    if (response.body === null) throw new Error('the streamed answer carries no body');
    const reader = response.body.getReader();
    // Before the release: the first chunk is already on the wire.
    expect(await nextChunk(reader), 'the first chunk, read before the release').toBe('chunk-1;');
    release();
    // After the release: the rest arrives, and nothing else was delivered.
    expect(await nextChunk(reader), 'the second chunk, read after the release').toBe('chunk-2');
    expect(await nextChunk(reader), 'the stream then ends').toBe('');
  } finally {
    release();
  }
});

// Contract: the page-handler merge hands the merged response the body stream as the same object.
test('A7: mergeChannelHeaders keeps the body stream — the merged response reads the same stream to completion', async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('part-1|'));
      controller.enqueue(encoder.encode('part-2'));
      controller.close();
    },
  });
  const source = new Response(stream, { headers: { 'content-type': 'text/plain' } });
  const merged = mergeChannelHeaders(source, new Headers({ 'x-ch': '1' }));
  expect(merged).not.toBe(source);
  expect(merged.body).toBe(source.body);
  expect(merged.status).toBe(source.status);
  expect(merged.headers.get('content-type')).toBe('text/plain');
  expect(merged.headers.get('x-ch')).toBe('1');
  expect(await merged.text()).toBe('part-1|part-2');
});

// Contract: every SSG prerender dispatch carries the marker in the request scope's env.
test('A8: the SSG prerender dispatch hands the env marker to the request scope', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-boundary-ssg-'));
  const seen: Array<{ path: string; marker: unknown; predicate: boolean }> = [];
  const page =
    (path: string) =>
    (request: Request): Response => {
      const scope = boundRequestScope(request);
      seen.push({
        path,
        marker: scope?.env[SSG_PRERENDER_ENV_KEY],
        predicate: isSsgPrerenderDispatch(scope?.env),
      });
      return new Response(`<main>${path}</main>`, {
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      });
    };
  const app = createWinterCgApp();
  // Method-keyed records keep `app.routes` empty, so both pages are discovered.
  app.route([
    { id: 'index', path: '/', handlers: { GET: page('/') } },
    { id: 'about', path: '/about', handlers: { GET: page('/about') } },
  ]);
  try {
    await ssgRender(createMockBundle({ default: app }), { root, outDir: 'dist' });
    expect(seen).toEqual([
      { path: '/', marker: true, predicate: true },
      { path: '/about', marker: true, predicate: true },
    ]);
    expect(await readFile(`${root}/dist/index.html`, 'utf8')).toContain('<main>/</main>');
    expect(await readFile(`${root}/dist/about/index.html`, 'utf8')).toContain(
      '<main>/about</main>',
    );
  } finally {
    await rm(root, { recursive: true });
  }
  // Positive control: a plain dispatch carries no marker and the predicate is false.
  seen.length = 0;
  const plain = await app.fetch(new Request('http://localhost/about'));
  expect(plain.status).toBe(200);
  expect(await plain.text()).toBe('<main>/about</main>');
  expect(seen).toEqual([{ path: '/about', marker: undefined, predicate: false }]);
});

// Contract (a KNOWN difference, not a desired contract): a fetch() answer passes untouched on an
// empty channel and is rebuilt — url "", type "default" — by one channel header.
test('A9 (a KNOWN difference, not a desired contract): a fetch() answer passes the boundary untouched on an empty channel and is rebuilt — url "", type "default" — by one channel header', async () => {
  const origin = await bootLoopbackOrigin();
  try {
    // What the origin really answers, read directly.
    const direct = await fetch(origin.url);
    const upstream = {
      status: direct.status,
      statusText: direct.statusText,
      contentType: direct.headers.get('content-type'),
      body: await direct.text(),
    };
    expect(direct.url, 'the direct fetch carries the full loopback url').toBe(origin.url);
    expect(direct.type).toBe('basic');

    // Empty channel: the handler's fetch() answer IS the object app.fetch resolves with.
    const passed: Response[] = [];
    const untouched = createWinterCgApp();
    untouched.use('*', proxyTo(origin.url, passed));
    const same = await untouched.fetch(new Request('http://localhost/'));
    expect(same).toBe(passed[0]);
    expect(same.url).toBe(origin.url);
    expect(same.type).toBe('basic');
    expect(same.redirected).toBe(false);
    expect(await same.text()).toBe(upstream.body);

    // One channel header: the boundary rebuilds the answer around the body stream.
    const fetched: Response[] = [];
    const rebuilt = createWinterCgApp();
    rebuilt.use('*', (request, next) => {
      scopeOf(request).header('x-ch', '1');
      return next();
    });
    rebuilt.use('*', proxyTo(origin.url, fetched));
    const answer = await rebuilt.fetch(new Request('http://localhost/'));
    expect(fetched).toHaveLength(1);
    expect(answer, 'a different Response object').not.toBe(fetched[0]);
    expect(answer.url).toBe('');
    expect(answer.type).toBe('default');
    expect(answer.redirected).toBe(false);
    expect(answer.status).toBe(upstream.status);
    expect(answer.statusText).toBe(upstream.statusText);
    expect(answer.headers.get('content-type')).toBe(upstream.contentType);
    expect(answer.headers.get('x-upstream')).toBe('kept');
    expect(answer.headers.get('x-ch')).toBe('1');
    expect(await answer.text()).toBe(upstream.body);
  } finally {
    await origin.close();
  }
});

// Contract (today's behaviour, not a Hono-equivalence claim): next() is re-callable — the
// downstream chain re-runs and the second answer is returned.
test("A10 (today's behaviour, not a Hono-equivalence claim): a middleware may await next() twice — no throw, the handler runs twice, the second answer is returned", async () => {
  let handlerRuns = 0;
  const answers: Response[] = [];
  const app = createWinterCgApp();
  app.use('*', async (_request, next) => {
    const first = await next();
    const second = await next();
    answers.push(first, second);
    return second;
  });
  app.route([
    {
      id: 'root',
      path: '/',
      handlers: {
        GET: () => {
          handlerRuns += 1;
          return new Response('handler-body');
        },
      },
    },
  ]);
  // "No throw": nothing reached the contained-500 path, which logs through console.error.
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await app.fetch(new Request('http://localhost/'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('handler-body');
    // Deterministic: nothing memoizes the downstream chain, so it re-runs.
    expect(handlerRuns).toBe(2);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect(await answers[0]?.text()).toBe('handler-body');
    expect(logged).not.toHaveBeenCalled();
  } finally {
    logged.mockRestore();
  }
});
