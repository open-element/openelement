import assert from 'node:assert/strict';
import test from 'node:test';
import serve from './entry.js';
import { streamQuotes } from './stream.js';

const url = 'http://localhost/stream/2';

// streamQuotes returns a framework-neutral `(request, route) => Response`
// handler, so the direct checks hand it the route context a host would supply.
const routeFor = (href) => {
  const value = new URL(href, 'http://localhost');
  return {
    url: value,
    params: { quantity: value.pathname.split('/')[2] ?? '' },
    searchParams: value.searchParams,
  };
};

test('the built route emits complete hosts in separate chunks', async () => {
  const response = await serve({ req: new Request(url) });
  assert.equal(response.status, 200);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const first = (await reader.read()).value;
  assert.match(
    first,
    /<\/order-editor>.*?<script src="\/quote-stream.js" data-entry="\/[^"]+"><\/script>/s,
  );
  assert(!first.includes('quote-total'));
  const last = (await reader.read()).value;
  assert.match(last, /<\/quote-total>[\s\S]*<\/html>$/);
  assert.equal((await reader.read()).done, true);
});

test('an abort interrupts the pending second quote', async () => {
  const controller = new AbortController();
  const response = await serve({ req: new Request(url, { signal: controller.signal }) });
  const reader = response.body.getReader();
  await reader.read();
  // Let Node collect a detached Request before the original signal aborts.
  if (globalThis.gc) {
    await new Promise((resolve) => setImmediate(resolve));
    globalThis.gc();
    await new Promise((resolve) => setImmediate(resolve));
    globalThis.gc();
  }
  const tail = reader.read();
  controller.abort();
  await assert.rejects(tail, { name: 'AbortError' });
});

test('cancellation and HEAD skip the supplier, late errors preserve the first quote', async () => {
  let calls = 0;
  const handler = streamQuotes(
    () => ({ content: '<p>First quote</p>' }),
    () => {
      calls++;
      throw new Error('private supplier details');
    },
    '/native.js',
    '/lit.js',
  );
  const head = await handler(new Request(url, { method: 'HEAD' }), routeFor(url));
  assert.equal(head.body, null);
  const cancelled = await handler(new Request(url), routeFor(url));
  await cancelled.body.cancel();
  const result = await handler(new Request(url), routeFor(url));
  const html = await result.text();
  assert.equal(result.status, 200);
  assert.match(html, /First quote[\s\S]*<a href="\/lit\/2">Try again<\/a>[\s\S]*<\/html>$/);
  assert(!html.includes('private supplier details'));
  assert.equal(calls, 1);
});

test('the later Lit host waits for the end of its section', async () => {
  const response = await serve({ req: new Request(url + '?repeat=lit') });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const first = (await reader.read()).value;
  assert.match(first, /<quote-total[^>]*>.*?<template shadowroot/s);
  assert(!first.includes('defer-hydration'));
  const second = (await reader.read()).value;
  assert.match(
    second,
    /<quote-total[^>]* defer-hydration[^>]*>.*?<\/quote-total>.*?<\/section>\s*<script async src="\/quote-stream.js"><\/script>/s,
  );
  assert.equal((await reader.read()).done, true);
});

test('a paused reader does not start the second quote', async () => {
  let calls = 0;
  const handler = streamQuotes(
    () => ({ content: '<p>First quote</p>' }),
    () => {
      calls++;
      return { content: '<p>Second quote</p>' };
    },
    '/native.js',
    '/lit.js',
  );
  const response = await handler(new Request(url), routeFor(url));
  const reader = response.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /First quote/);
  await new Promise((resolve) => setTimeout(resolve, 1700));
  assert.equal(calls, 0);
  const next = reader.read();
  await reader.cancel();
  assert.equal((await next).done, true);
  assert.equal(calls, 0);
});

test('disconnect during the first supplier propagates before headers', async () => {
  const started = Promise.withResolvers();
  const handler = streamQuotes((quantity, pending, signal) => {
    started.resolve(signal);
    return new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const owner = new AbortController();
  const response = handler(new Request(url, { signal: owner.signal }), routeFor(url));
  const signal = await started.promise;
  owner.abort();
  assert.equal(signal?.aborted, true);
  await assert.rejects(response, { name: 'AbortError' });
});

test('an active second supplier stops on request abort or body cancellation', async () => {
  await Promise.all(
    ['', '?repeat', '?repeat=lit'].map(async (query, i) => {
      const started = Promise.withResolvers();
      let calls = 0;
      let published = false;
      function supplier(quantity, pending, signal) {
        if (++calls === 1) return { content: '<p>First quote</p>' };
        started.resolve(signal);
        return new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      const handler = streamQuotes(
        supplier,
        supplier,
        '/native.js',
        '/lit.js',
        () => (published = true),
      );
      const owner = new AbortController();
      const response = await handler(
        new Request(url + query, { signal: owner.signal }),
        routeFor(url + query),
      );
      const reader = response.body.getReader();
      await reader.read();
      const tail = reader.read();
      const signal = await started.promise;
      const reason = Error('reader left');
      if (i === 0) {
        owner.abort(reason);
        await assert.rejects(tail, (error) => error === reason);
      } else {
        await reader.cancel(reason);
        assert.equal((await tail).done, true);
      }
      assert.equal(signal?.reason, reason);
      assert.equal(published, false);
    }),
  );
});

// Opt in to a longer run on a built application. Keep timings out of the
// correctness gate so a busy host cannot turn an abort regression green or red.
if (process.env.QUOTE_LOAD_ROUNDS) {
  test('repeat SSR, first reads and disconnects on the installed server', async (t) => {
    const rounds = Number(process.env.QUOTE_LOAD_ROUNDS);
    assert(Number.isSafeInteger(rounds) && rounds > 0);
    assert(globalThis.gc, 'Run Node with --expose-gc');
    for (let round = 1; round <= rounds; round++) {
      const started = performance.now();
      for (let index = 0; index < 1000; index++) {
        const req = new Request(new URL('/' + (1 + (index % 99)), url));
        const response = await serve({ req });
        assert.equal(response.status, 200);
        assert.match(await response.text(), /<order-editor/);
      }
      const rps = Math.round(1e6 / (performance.now() - started));
      const first = [];
      for (let index = 0; index < 250; index++) {
        const controller = new AbortController();
        const req = new Request(url, { signal: controller.signal });
        const start = performance.now();
        const reader = (await serve({ req })).body.getReader();
        const chunk = await reader.read();
        first.push(performance.now() - start);
        assert.match(new TextDecoder().decode(chunk.value), /<order-editor/);
        if (index % 2) await reader.cancel();
        else {
          const pending = reader.read();
          controller.abort();
          await assert.rejects(pending, { name: 'AbortError' });
        }
      }
      await new Promise(setImmediate);
      globalThis.gc();
      await new Promise(setImmediate);
      globalThis.gc();
      const { heapUsed, rss, external } = process.memoryUsage();
      t.diagnostic(
        JSON.stringify({
          round,
          rps,
          firstChunkMedianMs: first.sort((a, b) => a - b)[125],
          heapUsed,
          rss,
          external,
        }),
      );
    }
  });
}
