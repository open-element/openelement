import assert from 'node:assert/strict';
import test from 'node:test';
import orders from './dist/server/index.js';

const origin = 'http://127.0.0.1:41910';
const env = {
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
};
const credentials = { email: 'alice@test.invalid', password: 'fixture' };

async function request(path, fields, cookie = '', signal) {
  const headers = new Headers({ origin, cookie });
  const body = fields && new URLSearchParams(fields);
  if (body) headers.set('content-length', String(Buffer.byteLength(body.toString())));
  const req = new Request(origin + path, { method: body ? 'POST' : 'GET', headers, body, signal });
  const response = await orders({ req, env });
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  return response;
}

test('a visitor can sign in but cannot order without a session', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => Response.error());
  assert.equal((await request('/')).status, 200);
  assert.equal((await request('/orders', { quantity: '1' })).status, 401);
  assert.equal(fetch.mock.callCount(), 0);
});

for (const [status, expected] of [
  [400, 401],
  [401, 401],
  [403, 401],
  [422, 401],
  [429, 503],
  [500, 503],
  [503, 503],
]) {
  for (const step of ['login', 'user']) {
    test(
      step + ' HTTP ' + status + ' returns ' + expected + ' before any order write',
      async (t) => {
        const paths = [];
        t.mock.method(globalThis, 'fetch', (url) => {
          const path = new URL(url).pathname;
          paths.push(path);
          if (step === 'user' && path === '/auth/v1/token')
            return Response.json({
              access_token: 'test-access',
              refresh_token: 'test-refresh',
              expires_in: 3600,
              token_type: 'bearer',
              user: { id: 'alice' },
            });
          return Response.json({ message: 'private test error' }, { status });
        });
        let response = await request('/login', credentials);
        if (step === 'user') {
          assert.equal(response.status, 303);
          const cookie = response.headers
            .getSetCookie()
            .map((line) => line.split(';')[0])
            .join('; ');
          assert(cookie);
          response = await request('/orders', { quantity: '1' }, cookie);
        }
        assert.deepEqual(
          paths,
          step === 'login' ? ['/auth/v1/token'] : ['/auth/v1/token', '/auth/v1/user'],
        );
        assert.equal(response.status, expected);
        const html = await response.text();
        assert.doesNotMatch(html, /private test error/);
        if (expected === 401) assert.match(html, /Sign in again/);
        else {
          assert.match(html, /temporarily unavailable/);
          assert.doesNotMatch(html, /Sign in/);
          assert.deepEqual(response.headers.getSetCookie(), []);
        }
      },
    );
  }
}

for (const scenario of [
  'throttled',
  'rejected',
  'rotated',
  'outage',
  'disconnect',
  'deadline',
  'abort',
]) {
  test('expired session with ' + scenario + ' refresh', async (t) => {
    const grants = [];
    const controller = new AbortController();
    const timeout = AbortSignal.timeout;
    if (scenario === 'deadline')
      t.mock.method(AbortSignal, 'timeout', (ms) =>
        ms === 5000 ? AbortSignal.abort(new DOMException('Deadline', 'TimeoutError')) : timeout(ms),
      );
    const paths = [];
    t.mock.method(globalThis, 'fetch', (url, init) => {
      const { pathname, searchParams } = new URL(url);
      paths.push(pathname);
      if (pathname !== '/auth/v1/token')
        return Response.json({ message: 'outage' }, { status: 503 });
      const grant = searchParams.get('grant_type');
      grants.push(grant);
      const first = grant === 'password';
      if (!first && scenario === 'disconnect') return Promise.reject(new TypeError('offline'));
      if (!first && (scenario === 'deadline' || scenario === 'abort')) {
        if (scenario === 'abort') controller.abort();
        if (init.signal?.aborted) return Promise.reject(init.signal.reason);
        return Response.json({ message: 'no deadline' }, { status: 400 });
      }
      if (!first && scenario === 'outage')
        return Response.json({ message: 'down' }, { status: 503 });
      if (!first && scenario !== 'rotated')
        return Response.json(
          { message: 'refresh failed' },
          { status: scenario === 'rejected' ? 400 : 429 },
        );
      return Response.json({
        access_token: first ? 'expired' : 'replacement',
        refresh_token: first ? 'initial' : 'rotated',
        expires_at: Math.floor(Date.now() / 1000) + (first ? -10 : 3600),
        expires_in: 3600,
        token_type: 'bearer',
        user: { id: 'alice' },
      });
    });
    const login = await request('/login', credentials);
    const cookie = login.headers.getSetCookie()[0].split(';')[0];
    const response = await request('/orders', { quantity: '1' }, cookie, controller.signal);
    assert.deepEqual(grants, ['password', 'refresh_token']);
    const expected = ['/auth/v1/token', '/auth/v1/token'];
    if (scenario === 'rotated') expected.push('/auth/v1/user');
    assert.deepEqual(paths, expected);
    assert.equal(response.status, scenario === 'rejected' ? 401 : 503);
    const cookies = response.headers.getSetCookie();
    if (scenario !== 'rotated' && scenario !== 'rejected') assert.deepEqual(cookies, []);
    else {
      assert.equal(cookies.length, 1);
      if (scenario === 'rejected') assert.match(cookies[0], /Max-Age=0/);
      else {
        assert.doesNotMatch(cookies[0], /Max-Age=0/);
        assert.notEqual(cookies[0].split(';')[0], cookie);
      }
    }
  });
}

for (const verified of [true, false]) {
  test(
    'early refresh outage with ' + (verified ? 'valid' : 'rejected') + ' access token',
    async (t) => {
      const calls = [];
      t.mock.method(globalThis, 'fetch', (url, init) => {
        const { pathname, searchParams } = new URL(url);
        if (pathname === '/auth/v1/token') {
          const grant = searchParams.get('grant_type');
          calls.push(grant);
          if (grant === 'refresh_token') return Response.json({ message: 'down' }, { status: 503 });
          return Response.json({
            access_token: 'still-current',
            refresh_token: 'initial',
            expires_at: Math.floor(Date.now() / 1000) + 45,
            expires_in: 45,
            token_type: 'bearer',
            user: { id: 'alice' },
          });
        }
        calls.push([pathname, new Headers(init.headers).get('authorization')]);
        if (pathname === '/auth/v1/user')
          return verified
            ? Response.json({ id: '00000000-0000-4000-8000-000000000001' })
            : Response.json({ message: 'invalid' }, { status: 401 });
        return Response.json([]);
      });
      const login = await request('/login', credentials);
      const cookie = login.headers.getSetCookie()[0].split(';')[0];
      const response = await request('/', undefined, cookie);
      const expected = ['password', 'refresh_token', ['/auth/v1/user', 'Bearer still-current']];
      if (verified) expected.push(['/rest/v1/notebook_orders', 'Bearer still-current']);
      assert.deepEqual(calls, expected);
      assert.equal(response.status, verified ? 200 : 401);
      assert.deepEqual(response.headers.getSetCookie(), []);
    },
  );
}

test('an unconfirmed order retries the original form and rejects stale or changed submissions', async (t) => {
  const account = '00000000-0000-4000-8000-000000000001';
  const id = '00000000-0000-4000-8000-000000000002';
  const writes = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    const { pathname } = new URL(url);
    if (pathname === '/auth/v1/token')
      return Promise.resolve(
        Response.json({
          access_token: 'test-access',
          refresh_token: 'test-refresh',
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: account },
        }),
      );
    if (pathname === '/auth/v1/user') return Promise.resolve(Response.json({ id: account }));
    if (pathname === '/rest/v1/notebook_orders') return Promise.resolve(Response.json([]));
    assert.equal(pathname, '/rest/v1/rpc/place_notebook_order');
    writes.push(JSON.parse(init.body));
    if (writes.length === 1)
      return Promise.resolve(Response.json({ message: 'lost reply' }, { status: 503 }));
    if (writes.length === 3)
      return Promise.resolve(Response.json({ code: 'PT409' }, { status: 409 }));
    return Promise.resolve(Response.json(id));
  });
  const login = await request('/login', credentials);
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const readForm = async (response) => {
    const html = await response.text();
    assert.match(html, new RegExp('name="account" value="' + account + '"'));
    return html.match(/name="submission" value="([0-9a-f-]{36})"/)[1];
  };
  const submission = await readForm(await request('/', undefined, cookie));
  const fields = { submission, account, amount: '3' };
  const post = (body) => request('/orders', body, cookie);
  for (const invalid of [
    { quantity: '3' },
    { ...fields, account: id },
    { ...fields, submission: 'bad' },
  ])
    assert.equal((await post(invalid)).status, 409);
  assert.equal(writes.length, 0);
  const retry = await post(fields);
  assert.equal(retry.status, 503);
  assert.match(await retry.clone().text(), /name="amount" value="3"/);
  assert.equal(await readForm(retry), submission);
  assert.equal((await post(fields)).status, 303);
  assert.equal((await post({ ...fields, amount: '5' })).status, 409);
  assert.deepEqual(writes, [
    { amount: 3, submission },
    { amount: 3, submission },
    { amount: 5, submission },
  ]);
  assert.notEqual(await readForm(await request('/', undefined, cookie)), submission);
});
