import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { Hono } from 'hono';
import serve from './entry.js';
import { publicQuote } from './quote-snapshot.js';
import { streamQuotes } from './stream.js';

const url = new URL('http://localhost/stream/2');
const nodeQuote = (render, origin, now) => publicQuote(render, origin, { now, shareStreams: true });
function mount(handler) {
  const app = new Hono();
  app.onError((error) => {
    throw error;
  });
  app.get('/stream/:quantity', handler);
  return (request) => app.fetch(request);
}
const fallback = (onComplete) =>
  mount(
    streamQuotes(
      () => ({ content: '<order-editor>First</order-editor><!-- placeholder </quote-total> -->' }),
      () => {
        throw Error('offline');
      },
      '/native.js',
      '/lit.js',
      onComplete,
    ),
  );

test('a cold stream feeds a public snapshot, failed revalidation keeps both quotes', async () => {
  let time = 0;
  const tasks = [];
  let calls = 0;
  const cache = nodeQuote(
    (args) => {
      calls++;
      return calls === 2 ? fallback(args.onComplete)(args.req) : serve(args);
    },
    url,
    () => time,
  );
  const get = (options) => cache.handle(new Request(url, options), (task) => tasks.push(task));
  const reader = (await get()).body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /href="\/native\/3"/);
  assert(!first.includes('</main>'));
  const last = new TextDecoder().decode((await reader.read()).value);
  assert.match(last, /href="\/lit\/3"/);
  assert((await reader.read()).done);
  const html = first + last;
  assert.equal(await (await get()).text(), html);
  assert.equal(calls, 1);
  time = 61000;
  const stale = await Promise.all(Array.from({ length: 12 }, async () => (await get()).text()));
  assert(stale.every((value) => value === html));
  assert.equal(tasks.length, 1);
  assert.equal(calls, 2);
  await tasks[0];
  assert.equal(await (await get()).text(), html);
  assert.equal(tasks.length, 2);
  await tasks[1];
  assert.equal(await (await get()).text(), html);
  assert.equal(calls, 3);
  for (const headers of [{ cookie: 'user=1' }, { authorization: 'Bearer demo' }]) {
    await (await get({ headers })).body.cancel();
  }
  assert.equal(calls, 5);
  time += 300000;
  await (await get()).body.cancel();
  assert.equal(calls, 6);
});

test('only confirmed renders publish, independently of the HTML structure', async () => {
  let calls = 0;
  const cache = nodeQuote(({ onComplete }) => {
    calls++;
    if (calls > 1) onComplete();
    return new Response(
      calls === 1
        ? '<order-editor></order-editor><quote-total></quote-total></main></html>'
        : '<p>Both quotes ready</p>',
      { headers: { 'content-type': 'text/html' } },
    );
  }, url);
  const get = async () => (await cache.handle(new Request(url), assert.fail)).text();
  assert.match(await get(), /quote-total/);
  assert.equal(await get(), '<p>Both quotes ready</p>');
  assert.equal(await get(), '<p>Both quotes ready</p>');
  assert.equal(calls, 2);
});

test('variants, mutations and conditional requests bypass a warm snapshot unchanged', async () => {
  const seen = [];
  const cache = nodeQuote(({ req, onComplete }) => {
    seen.push(req);
    onComplete?.();
    return new Response(req.method === 'HEAD' ? null : String(seen.length), {
      headers: { 'content-type': 'text/html' },
    });
  }, url);
  const get = (req) => cache.handle(req, assert.fail);
  assert.equal(await (await get(new Request(url))).text(), '1');
  const requests = [
    new Request(url + '?repeat=lit'),
    new Request(new URL('/stream/3', url)),
    new Request('https://other.example/stream/2'),
    new Request(url, { method: 'POST', body: 'quantity=4' }),
    new Request(url, { method: 'HEAD' }),
    ...[
      ['cookie', 'id=1'],
      ['authorization', 'Bearer demo'],
      ['range', 'bytes=0-5'],
      ['if-match', '"v1"'],
      ['if-none-match', '"v1"'],
      ['if-modified-since', new Date(0).toUTCString()],
      ['if-unmodified-since', new Date(0).toUTCString()],
      ['cache-control', 'no-cache'],
    ].map(([name, value]) => new Request(url, { headers: { [name]: value } })),
  ];
  for (const req of requests) {
    const response = await get(req);
    assert.equal(seen.at(-1), req);
    assert.equal(await response.text(), req.method === 'HEAD' ? '' : String(seen.length));
  }
  assert.equal(await (await get(new Request(url))).text(), '1');
  assert.equal(seen.length, requests.length + 1);
});

test('invalidation, cancellation and oversize responses cannot publish', async () => {
  const html = '<order-editor></order-editor><quote-total></quote-total></main></html>';
  let calls = 0;
  const cache = nodeQuote(({ onComplete }) => {
    onComplete();
    calls++;
    const body = calls === 3 ? ' '.repeat(16384) + html : html;
    return new Response(body, { headers: { 'content-type': 'text/html' } });
  }, url);
  const get = () => cache.handle(new Request(url), assert.fail);
  const late = await get();
  cache.invalidate();
  await late.text();
  await (await get()).body.cancel();
  assert((await (await get()).text()).length > 16384);
  assert.equal(await (await get()).text(), html);
  assert.equal(await (await get()).text(), html);
  assert.equal(calls, 4);
});

test('refresh publishes a new version only after EOF and cannot undo invalidation', async () => {
  let time = 0;
  let version = 0;
  let task;
  const cache = nodeQuote(
    ({ onComplete }) => {
      onComplete();
      return new Response(
        '<order-editor>' + ++version + '</order-editor><quote-total></quote-total></main></html>',
        { headers: { 'content-type': 'text/html' } },
      );
    },
    url,
    () => time,
  );
  const get = async () =>
    (
      await cache.handle(new Request(url), (promise) => {
        task = promise;
      })
    ).text();
  assert.match(await get(), />1</);
  time += 61000;
  assert.match(await get(), />1</);
  await task;
  assert.match(await get(), />2</);
  time += 61000;
  const stale = get();
  cache.invalidate();
  assert.match(await stale, />2</);
  await task;
  assert.match(await get(), />4</);
});

test('invalidation releases a stalled refresh but preserves a joined reader', async () => {
  for (const join of [false, true]) {
    let time = 0;
    let calls = 0;
    let task;
    let cancelled = false;
    let finish;
    const headers = { 'content-type': 'text/html' };
    const cache = nodeQuote(
      ({ onComplete }) => {
        if (++calls !== 2) {
          onComplete();
          return new Response('v' + calls, { headers });
        }
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('v2'));
              finish = () => {
                onComplete();
                controller.close();
              };
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers },
        );
      },
      url,
      () => time,
    );
    const get = async () =>
      (
        await cache.handle(new Request(url), (work) => {
          task = work;
        })
      ).text();
    assert.equal(await get(), 'v1');
    time = 61000;
    assert.equal(await get(), 'v1');
    time = 301000;
    const joined = join && get();
    await setImmediate();
    cache.invalidate();
    assert.equal(cancelled, !join);
    await task;
    assert.equal(await get(), 'v3');
    if (join) {
      finish();
      assert.equal(await joined, 'v2');
      assert.equal(await get(), 'v3');
    }
  }
});

test('cancelling a pending EOF read discards even a complete-looking prefix', async () => {
  let calls = 0;
  let cancelled = false;
  const cache = nodeQuote(({ onComplete }) => {
    onComplete();
    calls++;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              '<order-editor></order-editor><quote-total></quote-total></main></html>',
            ),
          );
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers: { 'content-type': 'text/html' } },
    );
  }, url);
  const get = () => cache.handle(new Request(url), assert.fail);
  const reader = (await get()).body.getReader();
  await reader.read();
  const pending = reader.read();
  await reader.cancel();
  assert((await pending).done);
  assert(cancelled);
  await (await get()).body.cancel();
  assert.equal(calls, 2);
});

test('a cold burst streams one render even if the first reader stops', async () => {
  let calls = 0;
  const cache = nodeQuote((args) => {
    calls++;
    return serve(args);
  }, url);
  const first = new AbortController();
  const get = (signal) => cache.handle(new Request(url, { signal }), assert.fail);
  const responses = await Promise.all([
    get(first.signal),
    ...Array.from({ length: 10 }, () => get()),
  ]);
  const readers = responses.map((response) => response.body.getReader());
  const prefixes = await Promise.all(readers.map((reader) => reader.read()));
  assert.equal(calls, 1);
  const prefix = new TextDecoder().decode(prefixes[0].value);
  assert.match(prefix, /href="\/native\/3"/);
  assert(!prefix.includes('</main>'));
  first.abort();
  await assert.rejects(readers[0].read(), { name: 'AbortError' });
  await readers[1].cancel();
  const late = await get();
  const html = await late.text();
  assert(html.startsWith(prefix));
  assert.match(html, /href="\/lit\/3"/);
  for (const reader of readers.slice(2)) {
    assert.equal(prefix + new TextDecoder().decode((await reader.read()).value), html);
    assert((await reader.read()).done);
  }
  assert.equal(await (await get()).text(), html);
  assert.equal(calls, 1);
});

test('oversize streams stop read-ahead until the paused reader leaves', async () => {
  let pulls = 0;
  const tail = Promise.withResolvers();
  const cache = nodeQuote(
    () =>
      new Response(
        new ReadableStream(
          {
            async pull(controller) {
              if (++pulls === 2) await tail.promise;
              if (pulls === 3) controller.close();
              else controller.enqueue(new Uint8Array(16385));
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { 'content-type': 'text/html' } },
      ),
    url,
  );
  const get = () => cache.handle(new Request(url), assert.fail);
  const [slow, fast] = await Promise.all([get(), get()]);
  const reader = fast.body.getReader();
  assert.equal((await reader.read()).value.length, 16385);
  const next = reader.read();
  await setImmediate();
  assert.equal(pulls, 1);
  let released = false;
  const leaving = slow.body.cancel().then(() => {
    released = true;
  });
  await setImmediate();
  assert.equal(pulls, 2);
  assert(released, 'the paused reader must not wait for the next supplier');
  tail.resolve();
  await leaving;
  assert.equal((await next).value.length, 16385);
  assert((await reader.read()).done);
});

test('private responses never fan out and failed renders release their readers', async () => {
  let calls = 0;
  const cache = nodeQuote(() => {
    if (++calls === 1) throw Error('offline');
    return new Response('private ' + calls, {
      headers: { 'content-type': 'text/html', 'set-cookie': 'id=' + calls },
    });
  }, url);
  const get = () => cache.handle(new Request(url), assert.fail);
  const failures = await Promise.allSettled([get(), get()]);
  assert(
    failures.every((result) => result.status === 'rejected' && result.reason.message === 'offline'),
  );
  const results = await Promise.all([get(), get()]);
  assert.deepEqual(
    results.map((r) => r.headers.get('set-cookie')),
    ['id=2', 'id=3'],
  );
  assert.deepEqual(await Promise.all(results.map((r) => r.text())), ['private 2', 'private 3']);
});

test('a response failure after the first chunk rejects every reader and allows retry', async () => {
  let calls = 0;
  const cache = nodeQuote(() => {
    calls++;
    return new Response(
      new ReadableStream(
        {
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
          },
          pull(controller) {
            controller.error(Error('truncated'));
          },
        },
        { highWaterMark: 0 },
      ),
      { headers: { 'content-type': 'text/html' } },
    );
  }, url);
  const get = () => cache.handle(new Request(url), assert.fail);
  const [first, second] = await Promise.all([get(), get()]);
  await Promise.all([first, second].map((r) => assert.rejects(r.text(), /truncated/)));
  assert.equal(calls, 1);
  await (await get()).body.cancel();
  assert.equal(calls, 2);
});

async function collectDetachedRequests() {
  if (!globalThis.gc) return;
  await setImmediate();
  globalThis.gc();
  await setImmediate();
  globalThis.gc();
}

test('a supplier waiting for headers receives the last cancellation after GC', async () => {
  const started = Promise.withResolvers();
  const cache = nodeQuote(({ req: { signal } }) => {
    started.resolve(signal);
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  }, url);
  const first = new AbortController();
  const last = new AbortController();
  const get = ({ signal }) => cache.handle(new Request(url, { signal }), assert.fail);
  const leaving = get(first);
  const staying = get(last);
  const supplier = await started.promise;
  await collectDetachedRequests();
  first.abort();
  await assert.rejects(leaving, { name: 'AbortError' });
  assert.equal(supplier.aborted, false);
  last.abort();
  await assert.rejects(staying, { name: 'AbortError' });
  assert.equal(supplier.reason, last.signal.reason);
});

test('abort before headers releases only that waiter and disposes a late orphan', async () => {
  const gate = Promise.withResolvers();
  const abort = new AbortController();
  const cache = nodeQuote(() => gate.promise, url);
  const request = () => cache.handle(new Request(url, { signal: abort.signal }), assert.fail);
  const leaving = request();
  const staying = cache.handle(new Request(url), assert.fail);
  abort.abort();
  await assert.rejects(leaving, { name: 'AbortError' });
  gate.resolve(new Response('complete', { headers: { 'content-type': 'text/html' } }));
  assert.equal(await (await staying).text(), 'complete');

  const late = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  const last = new AbortController();
  const pending = nodeQuote(() => late.promise, url).handle(
    new Request(url, { signal: last.signal }),
    assert.fail,
  );
  last.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  late.resolve(new Response(new ReadableStream({ cancel: cancelled.resolve })));
  await cancelled.promise;
});

test('the last waiter can abort between upstream headers and stream handoff', async () => {
  const client = new AbortController();
  const cancellations = [];
  const cache = nodeQuote(() => {
    // Abort after the producer's await resumes but before subscribe resumes.
    queueMicrotask(() => queueMicrotask(() => client.abort()));
    const body = new ReadableStream({
      cancel(reason) {
        cancellations.push(reason);
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/html' } });
  }, url);
  const request = new Request(url, { signal: client.signal });
  await assert.rejects(cache.handle(request, assert.fail), { name: 'AbortError' });
  assert.deepEqual(cancellations, [client.signal.reason]);
});

test('request-local streams share only the first complete public snapshot', async () => {
  let calls = 0;
  const cache = publicQuote(({ onComplete }) => {
    onComplete();
    return new Response(
      '<order-editor>' + ++calls + '</order-editor><quote-total></quote-total></main></html>',
      { headers: { 'content-type': 'text/html' } },
    );
  }, url);
  const get = () => cache.handle(new Request(url), assert.fail);
  const [slow, fast] = await Promise.all([get(), get()]);
  const latest = await fast.text();
  assert.match(latest, />2</);
  assert.match(await slow.text(), />1</);
  assert.equal(await (await get()).text(), latest);
  assert.equal(calls, 2);
});

test('mutating a Node Buffer cannot change other readers or the snapshot', async () => {
  let calls = 0;
  const cache = nodeQuote(({ onComplete }) => {
    calls++;
    onComplete();
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('quote'));
          controller.close();
        },
      }),
      { headers: { 'content-type': 'text/html' } },
    );
  }, url);
  const get = () => cache.handle(new Request(url), assert.fail);
  const [a, b] = await Promise.all([get(), get()]);
  const reader = a.body.getReader();
  (await reader.read()).value.fill(0);
  await reader.cancel();
  const late = await get();
  const results = await Promise.all([b.text(), late.text()]);
  const cached = await get();
  assert.equal(cached.headers.get('content-type'), 'text/html');
  (await cached.body.getReader().read()).value.fill(0);
  results.push(await (await get()).text());
  assert.deepEqual(results, ['quote', 'quote', 'quote']);
  assert.equal(calls, 1);
});

test('a stream error without a reason still rejects partial HTML and permits retry', async () => {
  let calls = 0;
  const cache = nodeQuote(({ onComplete }) => {
    onComplete();
    if (++calls > 1) return new Response('complete', { headers: { 'content-type': 'text/html' } });
    return new Response(
      new ReadableStream(
        {
          start(controller) {
            controller.enqueue(new TextEncoder().encode('partial'));
          },
          pull(controller) {
            controller.error();
          },
        },
        { highWaterMark: 0 },
      ),
      { headers: { 'content-type': 'text/html' } },
    );
  }, url);
  const get = async () => (await cache.handle(new Request(url), assert.fail)).text();
  const result = await Promise.allSettled([get(), get()]);
  assert.deepEqual(
    result.map((r) => r.status),
    ['rejected', 'rejected'],
  );
  assert.equal(await get(), 'complete');
  assert.equal(calls, 2);
});

test('empty chunks cannot accumulate in a paused reader or the replay buffer', async () => {
  let pulls = 0;
  const cache = nodeQuote(({ onComplete }) => {
    return new Response(
      new ReadableStream({
        pull(controller) {
          if (++pulls <= 4096) return controller.enqueue(new Uint8Array());
          controller.enqueue(new TextEncoder().encode('quote'));
          onComplete();
          controller.close();
        },
      }),
      { headers: { 'content-type': 'text/html' } },
    );
  }, url);
  const get = () => cache.handle(new Request(url), assert.fail);
  const [slow, fast] = await Promise.all([get(), get()]);
  const reader = fast.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'quote');
  const late = await get();
  assert((await reader.read()).done);
  for (const response of [slow, late, await get()]) {
    const chunks = [];
    for await (const bytes of response.body) chunks.push(new TextDecoder().decode(bytes));
    assert.deepEqual(chunks, ['quote']);
  }
  assert.equal(pulls, 4097);
});

for (const bytes of [0, 1]) {
  test(`a burst of ${bytes}-byte chunks allows cancellation before EOF`, async () => {
    for (const mode of ['independent', 'shared', 'survivor']) {
      const owner = new AbortController();
      let pulls = 0,
        calls = 0;
      const cancellations = [];
      const cache = publicQuote(
        ({ onComplete }) => {
          if (++calls > 1) return new Response('retry');
          return new Response(
            new ReadableStream(
              {
                pull(controller) {
                  if (++pulls === 1) setTimeout(() => owner.abort(), 0);
                  if (pulls <= 4096) return controller.enqueue(new Uint8Array(bytes));
                  onComplete();
                  controller.close();
                },
                cancel(reason) {
                  cancellations.push(reason);
                },
              },
              { highWaterMark: 0 },
            ),
            { headers: { 'content-type': 'text/html' } },
          );
        },
        url,
        { shareStreams: mode !== 'independent' },
      );
      const get = async (signal) =>
        (await cache.handle(new Request(url, { signal }), assert.fail)).text();
      const cancelled = assert.rejects(get(owner.signal), { name: 'AbortError' });
      const other = mode === 'survivor' ? get() : undefined;
      await cancelled;
      assert(pulls < 4096);
      if (other) {
        assert.equal((await other).length, bytes * 4096);
        assert.equal((await get()).length, bytes * 4096);
        assert.equal(calls, 1);
        assert.deepEqual(cancellations, []);
      } else {
        assert.deepEqual(cancellations, [owner.signal.reason]);
        assert.equal(await get(), 'retry');
      }
    }
  });
}

test('private responses keep independent cancellation after headers', async () => {
  const signals = [];
  const cancellations = [];
  const cache = nodeQuote(({ req, onComplete }) => {
    const id = signals.push(req.signal);
    onComplete?.();
    return new Response(
      new ReadableStream({
        cancel(reason) {
          cancellations.push([id, reason]);
        },
      }),
      { headers: { 'content-type': 'text/html', 'set-cookie': 'id=' + id } },
    );
  }, url);
  const owners = [new AbortController(), new AbortController()];
  const results = await Promise.all(
    owners.map(({ signal }) => cache.handle(new Request(url, { signal }), assert.fail)),
  );
  const reads = results.map((result) =>
    result.body
      .getReader()
      .read()
      .catch((error) => error),
  );
  await collectDetachedRequests();
  for (const i of [0, 1]) {
    assert.equal(results[i].headers.get('set-cookie'), 'id=' + (i + 1));
    assert.equal(signals[i].aborted, false);
    const reason = new Error('left ' + i);
    owners[i].abort(reason);
    assert.equal(signals[i].reason, reason);
    assert.equal(await reads[i], reason);
    assert.deepEqual(cancellations[i], [i + 1, reason]);
  }
  assert.equal(cancellations.length, 2);
});

test('private retries cannot publish even if a later response looks public', async () => {
  let calls = 0;
  const cache = nodeQuote(({ onComplete }) => {
    const id = ++calls;
    onComplete?.();
    return new Response('result ' + id, {
      headers:
        id === 1
          ? { 'content-type': 'text/html', 'cache-control': 'private' }
          : { 'content-type': 'text/html' },
    });
  }, url);
  const get = async () => (await cache.handle(new Request(url), assert.fail)).text();
  assert.deepEqual(await Promise.all([get(), get()]), ['result 1', 'result 2']);
  assert.equal(await get(), 'result 3');
  assert.equal(await get(), 'result 3');
});

test('a stalled public render expires once for all readers, even without a disconnect', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const beforeHeaders of [true, false]) {
    const started = Promise.withResolvers();
    const headers = Promise.withResolvers();
    const cancellations = [];
    let calls = 0;
    const cache = nodeQuote(({ req, onComplete }) => {
      onComplete();
      if (++calls > 1) return new Response('retry', { headers: { 'content-type': 'text/html' } });
      started.resolve(req.signal);
      const result = new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('prefix'));
          },
          cancel(reason) {
            cancellations.push(reason);
          },
        }),
        { headers: { 'content-type': 'text/html' } },
      );
      return beforeHeaders ? headers.promise.then(() => result) : result;
    }, url);
    const get = () => cache.handle(new Request(url), assert.fail);
    const read = async () => {
      const response = await get();
      assert.equal(response.status, beforeHeaders ? 504 : 200);
      if (beforeHeaders) {
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(await response.text(), 'Quote timed out');
      } else {
        await assert.rejects(response.text(), { name: 'TimeoutError' });
      }
    };
    const first = read();
    const signal = await started.promise;
    await setImmediate();
    t.mock.timers.tick(29999);
    const second = read();
    await setImmediate();
    assert.equal(signal.aborted, false);
    assert.equal(calls, 1);
    t.mock.timers.tick(1);
    assert.equal(signal.aborted, true);
    await Promise.all([first, second]);
    assert.equal(await (await get()).text(), 'retry');
    headers.resolve();
    await setImmediate();
    assert.deepEqual(cancellations, [signal.reason]);
    assert.equal(await (await get()).text(), 'retry');
    assert.equal(calls, 2);
  }
});
