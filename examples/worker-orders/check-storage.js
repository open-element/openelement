import assert from 'node:assert/strict';
import test from 'node:test';
import orders from './dist/server/index.js';

const origin = 'http://127.0.0.1:41910';
const backend = 'http://127.0.0.1:54321';
const owner = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';

async function session(t, storage) {
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const { pathname } = new URL(url);
    if (pathname === '/auth/v1/token')
      return Promise.resolve(
        Response.json({
          access_token: 'test-access',
          refresh_token: 'test-refresh',
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: owner },
        }),
      );
    if (pathname === '/auth/v1/user') return Promise.resolve(Response.json({ id: owner }));
    assert(pathname.endsWith('/notebook-notes/' + owner + '/' + id + '/note.txt'));
    return Promise.resolve(storage(options.method, options.signal));
  });
  const headers = new Headers({ origin });
  function run(path, fields, signal) {
    const body = fields && new URLSearchParams(fields);
    if (body) headers.set('content-length', String(Buffer.byteLength(body.toString())));
    else headers.delete('content-length');
    return orders({
      req: new Request(origin + path, { method: body ? 'POST' : 'GET', headers, body, signal }),
      env: { SUPABASE_URL: backend, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' },
    });
  }
  const login = await run('/login', { email: 'alice@test.invalid', password: 'fixture' });
  assert.equal(login.status, 303);
  headers.set(
    'cookie',
    login.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .join('; '),
  );
  return (fields, signal) => run('/notes/' + id, fields, signal);
}

for (const mode of ['reader', 'request', 'deadline']) {
  test(mode + ' cancels the Storage body after the first bytes', { timeout: 3000 }, async (t) => {
    const controller = new AbortController();
    const cancelled = Promise.withResolvers();
    const note = await session(
      t,
      () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new TextEncoder().encode('first'));
            },
            cancel: cancelled.resolve,
          }),
        ),
    );
    if (mode === 'deadline') {
      const timeout = AbortSignal.timeout;
      t.mock.method(AbortSignal, 'timeout', (ms) =>
        ms === 5000 ? controller.signal : timeout(ms),
      );
    }
    const response = await note(undefined, mode === 'request' ? controller.signal : undefined);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.match(response.headers.get('content-disposition'), /attachment/);
    const reader = response.body.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'first');
    if (mode === 'reader') {
      await reader.cancel('left download');
      assert.equal(await cancelled.promise, 'left download');
    } else {
      const pending = reader.read();
      const name = mode === 'deadline' ? 'TimeoutError' : 'AbortError';
      controller.abort(new DOMException('Download stopped', name));
      await assert.rejects(pending, { name });
      assert.equal((await cancelled.promise).name, name);
    }
  });
}

for (const status of [429, 503]) {
  test('storage HTTP ' + status + ' is neither a missing note nor a duplicate', async (t) => {
    const calls = [];
    const note = await session(t, (method) => {
      calls.push(method);
      return Response.json({ message: 'backend unavailable' }, { status });
    });
    const responses = await Promise.all([note(), note({ note: 'hello' })]);
    assert.deepEqual(calls.sort(), ['GET', 'POST']);
    assert.deepEqual(
      responses.map((r) => r.status),
      [503, 503],
    );
  });
}

test('request abort reaches the pending Storage download', { timeout: 3000 }, async (t) => {
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const note = await session(t, (_method, signal) => {
    started.resolve(signal);
    return new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  const download = note(undefined, controller.signal);
  const signal = await started.promise;
  controller.abort();
  assert.equal(signal.aborted, true);
  assert.equal((await download).status, 503);
});
