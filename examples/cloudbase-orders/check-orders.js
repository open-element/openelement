import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrders } from './dist/server/index.js';

const origin = 'https://orders.example.invalid';
const env = {
  CB_ENV: 'preview-example',
  CB_REGION: 'ap-shanghai',
  CB_SERVICE: 'notebook-orders',
  CB_MODE: 'document-v2',
  OPEN_ELEMENT_PUBLIC_ORIGIN: origin,
  CB_SECRET_ID: 'test',
  CB_SECRET_KEY: 'test',
  CB_SESSION_TOKEN: 'test',
};

const selectedDevice = (jar) => {
  const selectors = [...jar.keys()].filter((name) => name.startsWith('__Host-oe-device-'));
  assert.equal(selectors.length, 1);
  assert.equal(jar.get(selectors[0]), '1');
  return selectors[0].slice('__Host-oe-device-'.length);
};
const tokenName = (jar, key) => '__Host-oe-' + key + '-' + selectedDevice(jar);

function fixture(fault) {
  const rows = [],
    submissions = [],
    files = new Map(),
    tokens = new Map(),
    refresh = new Map();
  let downloads = 0,
    writes = 0,
    uploads = 0;
  function send(url, { headers, body }) {
    const path = url.split('/auth/v1/')[1];
    const data = body && JSON.parse(body);
    const token = headers.authorization?.slice(7);
    const device = headers['x-device-id'];
    const deny = () => new Response(null, { status: 401 });
    if (!url.startsWith('https://preview-example.api.tcloudbasegateway.com/auth/v1/') || !device)
      return deny();
    if (path === 'user/me')
      return tokens.has(token) ? Response.json({ sub: tokens.get(token) }) : deny();
    if (path === 'user/signout') return tokens.delete(token) ? new Response(null) : deny();
    const sub = path === 'signin' ? data.username : refresh.get(data.refresh_token);
    if (!['alice', 'bob'].includes(sub)) return deny();
    refresh.delete(data.refresh_token);
    const access_token = crypto.randomUUID(),
      refresh_token = crypto.randomUUID();
    tokens.set(access_token, sub);
    refresh.set(refresh_token, sub);
    return Response.json({ sub, access_token, refresh_token });
  }
  const app = {
    database: () => ({
      collection: (name) => ({
        add(row) {
          if (name === 'notebook_submissions') {
            if (submissions.some((record) => record._id === row._id)) throw new Error('duplicate');
            submissions.push(row);
            if (fault === 'after reservation') throw new Error('lost acknowledgement');
            if (fault === 'wrong reservation') return { id: 'other' };
            if (fault === 'reservation error') return { code: 'DUPLICATE' };
            return { id: row._id };
          }
          assert.equal(name, 'notebook_orders');
          writes++;
          if (fault === 'before insert') throw new Error('write failed');
          rows.unshift(row);
          if (fault === 'after insert') throw new Error('acknowledgement lost');
          if (fault === 'wrong id') return { id: 'other' };
          return { id: row._id };
        },
        where(filter) {
          return {
            orderBy() {
              return this;
            },
            limit(count) {
              this.count = count;
              return this;
            },
            get() {
              return {
                data: (name === 'notebook_submissions' ? submissions : rows)
                  .filter((row) =>
                    Object.entries(filter).every(([key, value]) => row[key] === value),
                  )
                  .slice(0, this.count),
              };
            },
          };
        },
      }),
    }),
    uploadFile({ cloudPath, fileContent }) {
      const fileID = 'cloud://preview-example.bucket-example/' + cloudPath;
      uploads++;
      files.set(fileID, fileContent);
      if (fault === 'after upload') throw new Error('upload acknowledgement lost');
      return { fileID };
    },
    downloadFile({ fileID }) {
      downloads++;
      return { fileContent: files.get(fileID) };
    },
  };
  function browser(transport = send, jar = new Map(), beforeDelivery) {
    const serve = createOrders(transport, () => app);
    async function go(path, fields, override = {}, source = origin) {
      const headers = new Headers({ cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') });
      if (!jar.size) headers.delete('cookie');
      const body = fields && new URLSearchParams(fields);
      if (body) {
        headers.set('origin', source);
        headers.set('content-length', String(Buffer.byteLength(body.toString())));
      }
      const req = new Request(origin + path, { method: body ? 'POST' : 'GET', headers, body });
      const r = await serve({ req, env: { ...env, ...override } });
      await beforeDelivery?.(path, r);
      for (const value of r.headers.getSetCookie()) {
        assert.match(value, /Path=\/; Secure; HttpOnly; SameSite=Lax/);
        const [name, content] = value.split(';')[0].split('=');
        if (content) jar.set(name, content);
        else jar.delete(name);
      }
      return r;
    }
    return { go, jar };
  }
  return {
    send,
    rows,
    submissions,
    files,
    tokens,
    browser,
    downloads: () => downloads,
    attempts: () => [uploads, writes],
  };
}

async function orderForm(client, note) {
  const html = await (await client.go('/')).text();
  const [, submission] = html.match(/name="submission" value="([a-f0-9]{32})"/);
  const [, account] = html.match(/name="account" value="([a-zA-Z0-9_-]+)"/);
  assert(html.includes('href="/submissions/' + submission + '"'));
  return { submission, account, quantity: '3', note };
}

test('reject wrong targets before sign-in', async () => {
  const { go } = fixture().browser();
  assert.equal((await go('/health')).status, 200);
  for (const override of [
    { CB_ENV: 'other' },
    { CB_REGION: 'other' },
    { CB_SERVICE: 'other' },
    { CB_MODE: 'postgres' },
    { CB_SESSION_TOKEN: '' },
    { OPEN_ELEMENT_PUBLIC_ORIGIN: 'https://other.invalid' },
  ]) {
    assert.equal((await go('/health', undefined, override)).status, 503);
    assert.equal((await go('/login', { username: 'alice' }, override)).status, 503);
  }
  assert.equal(
    (await go('/login', { username: 'alice' }, {}, 'https://other.invalid')).status,
    403,
  );
});

test('access expiry, explicit refresh, logout and invalid credentials', async () => {
  const f = fixture(),
    { go, jar } = f.browser();
  assert.equal((await go('/login', { username: 'alice', password: 'fixture' })).status, 303);
  assert.equal(jar.size, 3);
  const device = selectedDevice(jar);
  const stale = jar.get(tokenName(jar, 'refresh'));
  f.tokens.clear();
  assert.equal((await go('/orders', { quantity: '1', note: 'test' })).status, 401);
  assert.equal((await go('/refresh', {})).status, 303);
  assert.notEqual(jar.get(tokenName(jar, 'refresh')), stale);
  assert.equal((await go('/')).status, 200);
  assert.equal((await go('/logout', {})).status, 303);
  assert.equal(jar.size, 0);
  assert.equal(f.tokens.size, 0);
  jar.set('__Host-oe-device-' + device, '1');
  jar.set(tokenName(jar, 'refresh'), stale);
  assert.equal((await go('/refresh', {})).status, 401);
  jar.set(tokenName(jar, 'access'), 'foreign');
  assert.equal((await go('/')).status, 401);
  f.tokens.set('foreign', 'service_account');
  assert.equal((await go('/')).status, 401);
  assert.equal(f.rows.length, 0);
});

test('privileged database and storage calls stay inside the verified account', async () => {
  const f = fixture(),
    a = f.browser(),
    b = f.browser();
  for (const [client, username] of [
    [a, 'alice'],
    [b, 'bob'],
  ]) {
    await client.go('/login', { username, password: 'fixture' });
    const form = await orderForm(client, username + ' only');
    for (const extra of [{ owner: 'alice' }, { fileID: 'other' }, { quantity: '6' }])
      assert.equal((await client.go('/orders', { ...form, ...extra })).status, 422);
    assert.equal((await client.go('/orders', form)).status, 303);
  }
  assert.equal(f.files.size, 2);
  const first = f.rows.find((row) => row.owner === 'alice');
  const second = f.rows.find((row) => row.owner === 'bob');
  const page = await a.go('/');
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  const html = await page.text();
  assert(html.includes('Total: 75') && html.includes(first._id) && !html.includes(second._id));
  const note = '/notes/' + first._id;
  assert.equal(await (await a.go(note)).text(), 'alice only');
  assert.equal((await b.go(note + '?owner=alice')).status, 404);
  first.fileID = second.fileID;
  assert.equal((await a.go(note)).status, 404);
  first.fileID = 'cloud://other.bucket/notebook-notes/alice/' + first._id + '.txt';
  assert.equal((await a.go(note)).status, 404);
  assert.equal(f.downloads(), 1);
});

for (const fault of ['after upload', 'before insert', 'after insert', 'wrong id']) {
  test('check a single uncertain order without repeating writes: ' + fault, async () => {
    const f = fixture(fault);
    const alice = f.browser();
    const bob = f.browser();
    await alice.go('/login', { username: 'alice' });
    await bob.go('/login', { username: 'bob' });
    const form = await orderForm(alice, 'private message');
    const result = await alice.go('/orders', form);
    assert.equal(result.status, 503);
    assert.equal(result.headers.get('cache-control'), 'private, no-store');
    const html = await result.text();
    assert.match(html, /Do not resubmit/);
    assert.doesNotMatch(html, /private message|cloud:|alice/);
    const [, path, id] = html.match(/href="(\/orders\/([a-f0-9]{32}))"/);
    assert.equal((await alice.go('/orders', form)).status, 503);
    assert.equal(f.files.size, 1);
    assert.equal(
      f.files
        .get('cloud://preview-example.bucket-example/notebook-notes/alice/' + id + '.txt')
        .toString(),
      'private message',
    );
    const committed = fault === 'after insert' || fault === 'wrong id';
    assert.equal(f.rows.length, committed ? 1 : 0);
    assert.equal((await f.browser().go(path)).status, 401);
    const foreign = await bob.go(path);
    assert.equal(foreign.status, 404);
    const unknown = await foreign.text();
    assert(!unknown.includes(id));
    for (let i = 0; i < 2; i++) {
      const check = await alice.go(path);
      assert.equal(check.status, committed ? 200 : 404);
      assert.equal(check.headers.get('cache-control'), 'private, no-store');
      if (committed) {
        const receipt = await check.text();
        assert(receipt.includes(id) && receipt.includes('Total: 75'));
        assert(receipt.includes('href="/notes/' + id + '"'));
      } else assert.equal(await check.text(), unknown);
    }
    const note = await alice.go('/notes/' + id);
    assert.equal(note.status, committed ? 200 : 404);
    if (committed) assert.equal(await note.text(), 'private message');
    assert.equal(f.downloads(), committed ? 1 : 0);
    assert.deepEqual(f.attempts(), [1, fault === 'after upload' ? 0 : 1]);
  });
}

test('one form survives concurrent submissions and a lost response across instances', async () => {
  const f = fixture();
  const a = f.browser(),
    b = f.browser(),
    other = f.browser();
  for (const client of [a, b]) await client.go('/login', { username: 'alice' });
  await other.go('/login', { username: 'bob' });
  const form = await orderForm(a, 'original');
  const path = '/submissions/' + form.submission;
  assert.equal((await other.go('/orders', form)).status, 409);
  assert.equal((await a.go('/orders', { quantity: '3', note: 'old form' })).status, 409);
  assert.equal(f.submissions.length, 0);
  assert.equal((await a.go(path)).status, 404);
  const replies = await Promise.all([a.go('/orders', form), b.go('/orders', form)]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [303, 503]);
  const repeat = await b.go('/orders', { ...form, quantity: '5', note: 'replacement' });
  assert.equal(repeat.status, 503);
  assert((await repeat.text()).includes('href="' + path + '"'));
  assert.equal(f.submissions.length, 1);
  assert.equal(f.rows.length, 1);
  assert.deepEqual(f.attempts(), [1, 1]);
  assert.equal(f.rows[0].quantity, 3);
  assert.equal(f.files.get(f.rows[0].fileID).toString(), 'original');
  assert.match(await (await b.go(path)).text(), /Total: 75/);
  assert.equal((await other.go(path)).status, 404);
  assert.equal((await f.browser().go(path)).status, 401);
  assert.equal((await b.go('/orders', await orderForm(b, 'another'))).status, 303);
  assert.equal(f.rows.length, 2);
});

for (const fault of ['after reservation', 'wrong reservation', 'reservation error']) {
  test('no upload without a confirmed submission: ' + fault, async () => {
    const f = fixture(fault),
      a = f.browser();
    await a.go('/login', { username: 'alice' });
    const form = await orderForm(a, 'original');
    for (let i = 0; i < 2; i++) assert.equal((await a.go('/orders', form)).status, 503);
    assert.equal((await a.go('/submissions/' + form.submission)).status, 404);
    assert.deepEqual(f.attempts(), [0, 0]);
  });
}

for (const status of [502, 503, 504]) {
  test('recover a rotated session after user lookup returns ' + status, async () => {
    const f = fixture();
    const calls = [];
    let cancelled = 0;
    const signals = new Set();
    const { go, jar } = f.browser((url, options) => {
      calls.push(url.split('/auth/v1/')[1]);
      if (calls[0] === 'token') signals.add(options.signal);
      if (calls.join() === 'token,user/me')
        return new Response(
          new ReadableStream({
            cancel() {
              cancelled++;
            },
          }),
          { status },
        );
      return f.send(url, options);
    });
    assert.equal((await go('/login', { username: 'alice' })).status, 303);
    const previous = jar.get(tokenName(jar, 'refresh'));
    f.tokens.clear();
    calls.length = 0;
    const res = await go('/refresh', {});
    assert.equal(res.status, 303);
    assert.equal(cancelled, 1);
    assert.equal(signals.size, 1);
    assert.deepEqual(calls, ['token', 'user/me', 'user/me']);
    assert.notEqual(jar.get(tokenName(jar, 'refresh')), previous);
    assert.equal((await go('/')).status, 200);
    assert.equal((await orderForm({ go }, 'test')).account, 'alice');
  });
}

test('an aborted refresh cannot start a second identity query', async () => {
  const source = new AbortController();
  let lookupSignal;
  const calls = [];
  const serve = createOrders((url, options) => {
    const path = url.split('/auth/v1/')[1];
    calls.push(path);
    if (path === 'token')
      return Response.json({ access_token: 'new', refresh_token: 'rotated', sub: 'alice' });
    source.abort();
    lookupSignal = options.signal;
    return new Response(null, { status: 503 });
  }, assert.fail);
  const req = new Request(origin + '/refresh', {
    method: 'POST',
    signal: source.signal,
    headers: {
      origin,
      cookie:
        '__Host-oe-device-' +
        'a'.repeat(32) +
        '=1; __Host-oe-refresh-' +
        'a'.repeat(32) +
        '=original',
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': '0',
    },
  });
  const res = await serve({ req, env });
  assert.equal(lookupSignal.aborted, true);
  assert.deepEqual(calls, ['token', 'user/me']);
  assert.equal(res.status, 503);
  assert.deepEqual(res.headers.getSetCookie(), []);
});

for (const fault of [
  'outage',
  'rate limit',
  'retry later',
  'denied',
  'wrong user',
  'token outage',
]) {
  test('refresh bounds retries and withholds unverified cookies: ' + fault, async () => {
    const f = fixture();
    const calls = [];
    const { go, jar } = f.browser((url, options) => {
      const path = url.split('/auth/v1/')[1];
      calls.push(path);
      if (calls[0] !== 'token') return f.send(url, options);
      if (fault === 'token outage') return new Response(null, { status: 503 });
      if (path === 'token') return f.send(url, options);
      if (fault === 'wrong user') return Response.json({ sub: 'bob' });
      if (fault === 'retry later')
        return new Response(null, { status: 503, headers: { 'retry-after': '60' } });
      return new Response(null, {
        status: fault === 'denied' ? 401 : fault === 'rate limit' ? 429 : 503,
      });
    });
    assert.equal((await go('/login', { username: 'alice' })).status, 303);
    calls.length = 0;
    const before = new Map(jar);
    const res = await go('/refresh', {});
    assert.equal(res.status, ['denied', 'wrong user'].includes(fault) ? 401 : 503);
    assert.deepEqual(
      calls,
      fault === 'outage'
        ? ['token', 'user/me', 'user/me']
        : fault === 'token outage'
          ? ['token']
          : ['token', 'user/me'],
    );
    if (res.status === 503 && fault !== 'token outage') {
      const html = await res.text();
      assert.match(html, /Sign in again/);
      assert.match(html, /action="\/login"/);
      assert(!html.includes('/refresh'));
    }
    assert.deepEqual(res.headers.getSetCookie(), []);
    assert.deepEqual(jar, before);
    assert.deepEqual(f.attempts(), [0, 0]);
  });
}

for (const delayed of [401, 303]) {
  test('concurrent renewal across instances with delayed ' + delayed, async () => {
    const f = fixture();
    const release = Promise.withResolvers();
    const both = Promise.withResolvers();
    let calls = 0;
    async function send(url, options) {
      const response = f.send(url, options);
      if (url.endsWith('/token')) {
        if (++calls === 2) both.resolve();
        await both.promise;
        if (response.ok === (delayed === 303)) await release.promise;
      }
      return response;
    }
    const first = f.browser(send);
    const second = f.browser(send, first.jar);
    await first.go('/login', { username: 'alice' });
    f.tokens.clear();
    const a = first.go('/refresh', {});
    const b = second.go('/refresh', {});
    const early = await Promise.race([a, b]);
    release.resolve();
    assert.notEqual(early.status, delayed);
    const results = await Promise.all([a, b]);
    assert.deepEqual(results.map((r) => r.status).sort(), [303, 401]);
    const rejected = results.find((r) => r.status === 401);
    assert.deepEqual(rejected.headers.getSetCookie(), []);
    assert.equal(rejected.headers.get('cache-control'), 'private, no-store');
    const html = await rejected.text();
    assert.match(html, /href="\/"/);
    assert(!html.includes('/refresh'));
    assert.equal((await orderForm(second, 'test')).account, 'alice');
    assert.equal(calls, 2);
    assert.deepEqual(f.attempts(), [0, 0]);
  });
}

test('only a refresh cookie offers renewal and malformed cookies cannot prevent logout', async () => {
  const { go, jar } = fixture().browser();
  jar.set('preference', 'dark');
  const home = await go('/');
  assert.equal(home.status, 200);
  assert(!(await home.text()).includes('/refresh'));
  jar.set('__Host-oe-refresh', '%broken');
  assert(!(await (await go('/')).text()).includes('/refresh'));
  assert.equal((await go('/logout', {})).status, 303);
  assert.deepEqual([...jar.keys()], ['preference']);
});

for (const switchUser of [false, true]) {
  test('late refresh after ' + (switchUser ? 'account switch' : 'logout'), async () => {
    const f = fixture();
    const ready = Promise.withResolvers();
    const deliver = Promise.withResolvers();
    const first = f.browser(f.send, new Map(), async (path, response) => {
      if (path === '/refresh') {
        ready.resolve(response.status);
        await deliver.promise;
      }
    });
    const other = f.browser(f.send, first.jar);
    await first.go('/login', { username: 'alice' });
    const form = await orderForm(first, 'private draft');
    const renewal = first.go('/refresh', {});
    assert.equal(await ready.promise, 303);
    assert.equal((await other.go('/logout', {})).status, 303);
    if (switchUser) assert.equal((await other.go('/login', { username: 'bob' })).status, 303);
    const current = new Map(other.jar);
    deliver.resolve();
    await renewal;
    const html = await (await first.go('/')).text();
    if (switchUser) assert.match(html, /name="account" value="bob"/);
    else assert.match(html, /action="\/login"/);
    assert.deepEqual(first.jar, current);
    assert.equal((await first.go('/orders', form)).status, switchUser ? 409 : 401);
    assert.deepEqual(f.attempts(), [0, 0]);
    assert.equal(f.submissions.length, 0);
    assert.equal((await first.go('/refresh', {})).status, switchUser ? 303 : 401);
  });
}

test('legacy and unselected credentials require a fresh sign-in', async () => {
  const f = fixture();
  const { go, jar } = f.browser();
  const credential = f.browser();
  await credential.go('/login', { username: 'alice' });
  const oldDevice = selectedDevice(credential.jar);
  jar.set('__Host-oe-device', oldDevice);
  for (const key of ['access', 'refresh']) {
    const name = tokenName(credential.jar, key);
    jar.set('__Host-oe-' + key, credential.jar.get(name));
    jar.set(name, credential.jar.get(name));
  }
  const home = await go('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /action="\/login"/);
  assert.equal(jar.size, 0);
  assert.equal((await go('/refresh', {})).status, 401);
  assert.equal((await go('/login', { username: 'bob' })).status, 303);
  assert.notEqual(selectedDevice(jar), oldDevice);
  assert.equal(jar.size, 3);
  assert.equal((await orderForm({ go }, 'new')).account, 'bob');
});

test('renewal and sign-in return to the exact read-only receipt, even after a lost reply', async () => {
  const f = fixture('after insert');
  const alice = f.browser();
  await alice.go('/login', { username: 'alice' });
  const form = await orderForm(alice, 'original');
  assert.equal((await alice.go('/orders', form)).status, 503);
  const id = f.rows[0]._id;
  const order = '/orders/' + id;
  const submission = '/submissions/' + form.submission;
  for (let i = 0; i < 25; i++)
    f.rows.unshift({ owner: 'alice', _id: i.toString(16).padStart(32, '0'), quantity: 1 });
  assert(!(await (await alice.go('/')).text()).includes(id));
  f.tokens.clear();
  const expired = await alice.go(submission);
  assert.equal(expired.status, 401);
  const action = (html, path) => html.match(new RegExp('action="(/' + path + '[^"]*)"'))[1];
  const renewed = await alice.go(action(await expired.text(), 'refresh'), {});
  assert.equal(renewed.headers.get('location'), submission);
  const receipt = await (await alice.go(submission)).text();
  assert(receipt.includes(id) && receipt.includes('Total: 75'));

  const other = f.browser();
  const prompt = await (await other.go(order)).text();
  const denied = await other.go(action(prompt, 'login'), { username: 'unknown' });
  assert.equal(denied.status, 401);
  const signedIn = await other.go(action(await denied.text(), 'login'), { username: 'bob' });
  assert.equal(signedIn.headers.get('location'), order);
  assert.equal((await other.go(order)).status, 404);
  assert.deepEqual(f.attempts(), [1, 1]);
  assert.equal(f.downloads(), 0);
});

test('only receipt paths can follow authentication', async () => {
  const { go } = fixture().browser();
  const id = 'a'.repeat(32);
  for (const target of [
    '//example.invalid',
    '/orders',
    '/notes/' + id,
    '/orders/' + id + '?extra',
    '/orders/' + id + '/',
  ]) {
    const result = await go('/login?check=' + encodeURIComponent(target), { username: 'alice' });
    assert.equal(result.headers.get('location'), '/');
  }
});
test('a delayed sign-out response cannot sign out a subsequent login', async () => {
  const f = fixture();
  const ready = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = f.browser(f.send, new Map(), async (path, response) => {
    if (path === '/logout') {
      ready.resolve(response.status);
      await release.promise;
    }
  });
  const other = f.browser(f.send, first.jar);
  await first.go('/login', { username: 'alice' });
  const draft = await orderForm(first, 'old draft');
  const logout = first.go('/logout', {});
  assert.equal(await ready.promise, 303);
  assert.equal((await other.go('/login', { username: 'bob' })).status, 303);
  const current = new Map(other.jar);
  release.resolve();
  await logout;
  assert.deepEqual(first.jar, current);
  assert.equal((await orderForm(other, 'new draft')).account, 'bob');
  assert.equal((await first.go('/orders', draft)).status, 409);
  assert.deepEqual(f.attempts(), [0, 0]);
  assert.equal(f.submissions.length, 0);
});

test('competing sign-ins require a fresh account choice before any order can be submitted', async () => {
  const f = fixture();
  const alice = f.browser();
  const bob = f.browser();
  await alice.go('/login', { username: 'alice' });
  await bob.go('/login', { username: 'bob' });
  const draft = await orderForm(alice, 'private');
  for (const pairs of [
    [...alice.jar, ...bob.jar],
    [...bob.jar, ...alice.jar],
  ]) {
    const client = f.browser(f.send, new Map(pairs));
    const response = await client.go('/orders', draft);
    assert.equal(response.status, 401);
    assert.match(await response.text(), /action="\/login"/);
    assert.equal(client.jar.size, 0);
    assert.equal((await client.go('/login', { username: 'bob' })).status, 303);
    assert.equal((await orderForm(client, 'new')).account, 'bob');
  }
  assert.deepEqual(f.attempts(), [0, 0]);
  assert.equal(f.submissions.length, 0);
});

test('a marker left by rollback cannot reselect a late token pair after the next visit', async () => {
  const f = fixture();
  const { go, jar } = f.browser();
  await go('/login', { username: 'alice' });
  const tokens = ['access', 'refresh'].map((key) => {
    const name = tokenName(jar, key);
    const value = jar.get(name);
    jar.delete(name);
    return [name, value];
  });
  assert.match(await (await go('/')).text(), /action="\/login"/);
  assert.equal(jar.size, 0);
  for (const [name, value] of tokens) jar.set(name, value);
  assert.match(await (await go('/')).text(), /action="\/login"/);
  assert.equal(jar.size, 0);
});

test('a legacy selector and a scoped login together cannot choose an account', async () => {
  const f = fixture();
  const client = f.browser();
  await client.go('/login', { username: 'alice' });
  const draft = await orderForm(client, 'old account');
  client.jar.set('__Host-oe-device', 'b'.repeat(32));
  assert.equal((await client.go('/orders', draft)).status, 401);
  assert.equal(client.jar.size, 0);
  assert.deepEqual(f.attempts(), [0, 0]);
  assert.equal(f.submissions.length, 0);
});
