import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:41910';
const accounts = ['A', 'B'].map((name) => ({
  name,
  email: process.env['EMAIL_' + name],
  password: process.env['PASSWORD_' + name],
}));
assert(
  accounts.every((a) => a.email && a.password),
  'Set EMAIL_A, PASSWORD_A, EMAIL_B and PASSWORD_B for two disposable local accounts',
);
assert.notEqual(accounts[0].email.toLowerCase(), accounts[1].email.toLowerCase());
async function session({ name, email, password }) {
  const jar = new Map();
  async function go(path, fields, origin = base) {
    const h = new Headers({ cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') });
    if (fields) h.set('origin', origin);
    const r = await fetch(base + path, {
      redirect: 'manual',
      headers: h,
      method: fields ? 'POST' : 'GET',
      body: fields ? new URLSearchParams(fields) : undefined,
    });
    for (const value of r.headers.getSetCookie()) {
      const [pair] = value.split(';');
      const index = pair.indexOf('=');
      assert.match(value, /HttpOnly/i);
      if (value.includes('Max-Age=0')) jar.delete(pair.slice(0, index));
      else jar.set(pair.slice(0, index), pair.slice(index + 1));
    }
    const text = await r.text();

    if (![403, 413, 415].includes(r.status))
      assert.match(r.headers.get('cache-control') || '', /no-store/);
    if (r.status === 303) assert.equal(r.headers.get('location'), '/');
    return { r, text };
  }
  const auth = await go('/login', { email, password });
  assert.equal(auth.r.status, 303);
  assert(jar.size > 0);
  const account = await go('/');
  assert.equal(account.r.status, 200);
  assert.match(account.text, /Place order/);
  assert.equal((await go('/orders', { quantity: '3' }, 'http://example.invalid')).r.status, 403);
  const fields = {
    account: account.text.match(/name="account" value="([0-9a-f-]{36})"/)[1],
    submission: account.text.match(/name="submission" value="([0-9a-f-]{36})"/)[1],
    amount: name === 'A' ? '2' : '4',
  };
  assert.equal((await go('/orders', { quantity: '2' })).r.status, 409);
  assert.equal((await go('/orders', { ...fields, amount: '7' })).r.status, 422);
  const pair = await Promise.all([go('/orders', fields), go('/orders', fields)]);
  assert.deepEqual(
    pair.map(({ r }) => r.status),
    [303, 303],
  );
  assert.equal((await go('/orders', { ...fields, amount: '5' })).r.status, 409);
  const page = await go('/');
  const prior = account.text.match(/<article>/g)?.length ?? 0;
  assert.equal(page.text.match(/<article>/g)?.length, Math.min(25, prior + 1));
  const id = page.text.match(/Order ([0-9a-f-]{36})/)[1];
  assert(
    page.text.includes(
      'Order ' +
        id +
        '</h2><p>' +
        (name === 'A' ? '2 notebooks · Total: 50' : '4 notebooks · Total: 100'),
    ),
  );
  const note = '/notes/' + id;
  assert.equal((await go(note, { note: name + ' only' })).r.status, 303);
  assert.equal((await go(note, { note: 'replace' })).r.status, 409);
  assert.equal((await go(note)).text, name + ' only');
  return { go, id, jar, fields };
}
const [a, b] = await Promise.all(accounts.map(session));
for (const [self, other] of [
  [a, b],
  [b, a],
]) {
  assert(!(await self.go('/')).text.includes(other.id));
  assert.equal((await self.go('/orders', other.fields)).r.status, 409);
  assert.equal((await self.go('/notes/' + other.id)).r.status, 404);
  assert.equal((await self.go('/notes/' + other.id, { note: 'other' })).r.status, 409);
  assert.equal((await self.go('/logout', {})).r.status, 303);
  assert.equal(self.jar.size, 0);
  assert.match((await self.go('/')).text, /Sign in/);
}
console.log('Two local accounts passed the order and attachment checks.');
