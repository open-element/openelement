import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { publicQuote } from './quote-snapshot.js';
import { sqliteQuote } from './sqlite-quote.js';

const url = 'http://localhost/stream/2';
function hosts(t) {
  const dir = mkdtempSync(join(tmpdir(), 'quotes-'));
  const connections = [];
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return (name, build = 'a', origin = url) => {
    const db = new DatabaseSync(join(dir, 'quotes.db'));
    connections.push(db);
    const errors = [];
    const tasks = [];
    let calls = 0;
    let time = 0;
    let gate;
    const cache = publicQuote(
      async ({ onComplete }) => {
        if (gate) await gate.promise;
        onComplete?.();
        return new Response(name + ++calls, {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
      origin,
      {
        storage: sqliteQuote(db, build),
        shareStreams: true,
        now: () => time,
        onError: (error) => errors.push(error),
      },
    );
    const get = () => cache.handle(new Request(origin), (task) => tasks.push(task));
    return {
      db,
      errors,
      tasks,
      get,
      text: async () => (await get()).text(),
      invalidate: cache.invalidate,
      hold() {
        gate = Promise.withResolvers();
        return gate;
      },
      advance: (ms = 61000) => {
        time += ms;
      },
    };
  };
}

test('a late writer cannot replace the first complete version or reverse another host’s purge', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  const slow = await a.get();
  assert.equal(await b.text(), 'b1');
  assert.equal(await slow.text(), 'a1');
  assert.equal(await a.text(), 'b1');
  a.advance();
  assert.equal(await a.text(), 'b1');
  b.invalidate();
  await a.tasks[0];
  assert.equal(await b.text(), 'b2');
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('remote invalidation detaches new readers from a pending local stream', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  const pending = await a.get();
  b.invalidate();
  assert.equal(await a.text(), 'a2');
  assert.equal(await pending.text(), 'a1');
  assert.equal(await b.text(), 'a2');
});

test('a reopened database preserves the original bytes and isolates builds and origins', async (t) => {
  const open = hosts(t);
  const a = open('书');
  assert.equal(await a.text(), '书1');
  a.db.close();
  const b = open('other', 'b');
  assert.equal(await b.text(), 'other1');
  assert.equal(await open('host', 'a', 'http://other.example/stream/2').text(), 'host1');
  const restarted = open('restart');
  const hit = await restarted.get();
  assert.equal(hit.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(await hit.text(), '书1');
  const reader = (await restarted.get()).body.getReader();
  (await reader.read()).value.fill(0);
  assert.equal(await restarted.text(), '书1');
});

test('a restarting host can reuse a committed quote while a writer holds the database', async (t) => {
  const open = hosts(t);
  const writer = open('writer');
  assert.equal(await writer.text(), 'writer1');
  writer.db.exec('BEGIN IMMEDIATE');
  try {
    const restarted = open('restart');
    assert.equal(await restarted.text(), 'writer1');
    assert.deepEqual(restarted.errors, []);
    assert.throws(() => open('other', 'new-build'), /locked/);
  } finally {
    writer.db.exec('ROLLBACK');
  }
});

test('locked reads bypass reuse, failed writes leave HTML intact and failed purges surface', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  assert.equal(await a.text(), 'a1');
  b.db.exec('BEGIN EXCLUSIVE');
  assert.equal(await a.text(), 'a2');
  assert.throws(a.invalidate, /locked/);
  b.db.exec('ROLLBACK');
  assert.equal(await a.text(), 'a1');
  a.advance();
  b.db.exec('BEGIN IMMEDIATE');
  assert.equal(await a.text(), 'a1');
  assert.equal(a.tasks.length, 0);
  b.db.exec('ROLLBACK');
  assert.equal(await b.text(), 'a1');
  assert.equal(a.errors.length, 2);
  for (const error of a.errors) assert.match(error.message, /locked/);
  a.invalidate();
  assert.equal(await a.text(), 'a3');
});

test('a cold write failure leaves the response readable and the next request free to publish', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  b.db.exec('BEGIN IMMEDIATE');
  assert.equal(await a.text(), 'a1');
  assert.equal(a.errors.length, 1);
  b.db.exec('ROLLBACK');
  assert.equal(await b.text(), 'b1');
  assert.equal(await a.text(), 'b1');
});

test('only one host refreshes stale HTML and a failed supplier releases its claim', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  assert.equal(await a.text(), 'a1');
  a.advance();
  b.advance();
  const gate = a.hold();
  assert.equal(await a.text(), 'a1');
  // The existing claim is readable even while another connection owns the write lock.
  a.db.exec('BEGIN IMMEDIATE');
  assert.equal(await b.text(), 'a1');
  assert.equal(b.tasks.length, 0);
  a.db.exec('ROLLBACK');
  gate.reject(new Error('supplier unavailable'));
  await assert.rejects(a.tasks[0], /supplier unavailable/);
  assert.equal(await b.text(), 'a1');
  await b.tasks[0];
  assert.equal(await a.text(), 'b1');
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('a superseded refresh can neither publish nor release the new owner’s claim', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  const c = open('c');
  assert.equal(await a.text(), 'a1');
  a.advance();
  const first = a.hold();
  assert.equal(await a.text(), 'a1');
  b.advance(90999);
  assert.equal(await b.text(), 'a1');
  assert.equal(b.tasks.length, 0);
  b.advance(1);
  const next = b.hold();
  assert.equal(await b.text(), 'a1');
  assert.equal(b.tasks.length, 1);
  first.resolve();
  await a.tasks[0];
  c.advance(91001);
  assert.equal(await c.text(), 'a1');
  assert.equal(c.tasks.length, 0);
  next.resolve();
  await b.tasks[0];
  assert.equal(await c.text(), 'b1');
});

test('purge bypasses an outstanding claim and the next revision can refresh immediately', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  assert.equal(await a.text(), 'a1');
  a.advance();
  const gate = a.hold();
  assert.equal(await a.text(), 'a1');
  b.invalidate();
  assert.equal(await b.text(), 'b1');
  b.advance();
  assert.equal(await b.text(), 'b1');
  await b.tasks[0];
  gate.resolve();
  await a.tasks[0];
  assert.equal(await a.text(), 'b2');
});

test('locked publication and release retain stale bytes until the claim expires', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  assert.equal(await a.text(), 'a1');
  a.advance();
  const gate = a.hold();
  assert.equal(await a.text(), 'a1');
  b.db.exec('BEGIN IMMEDIATE');
  gate.resolve();
  await a.tasks[0];
  b.db.exec('ROLLBACK');
  assert.equal(a.errors.length, 2);
  for (const error of a.errors) assert.match(error.message, /locked/);
  b.advance(91000);
  assert.equal(await b.text(), 'a1');
  await b.tasks[0];
  assert.equal(await b.text(), 'b1');
});

test('an expired page streams immediately even while another host refreshes', async (t) => {
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  assert.equal(await a.text(), 'a1');
  a.advance(299999);
  const gate = a.hold();
  assert.equal(await a.text(), 'a1');
  b.advance(300000);
  assert.equal(await b.text(), 'b1');
  gate.resolve();
  await a.tasks[0];
  assert.equal(await b.text(), 'b1');
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('a future timestamp after clock rollback forces regeneration', async (t) => {
  const open = hosts(t);
  const a = open('a');
  a.advance();
  assert.equal(await a.text(), 'a1');
  const b = open('b');
  assert.equal(await b.text(), 'b1');
  assert.equal(await b.text(), 'b1');
});

test('a single process can replace its own stalled refresh at lease expiry', async (t) => {
  const a = hosts(t)('a');
  assert.equal(await a.text(), 'a1');
  a.advance();
  const stalled = a.hold();
  assert.equal(await a.text(), 'a1');
  a.advance(29999);
  assert.equal(await a.text(), 'a1');
  assert.equal(a.tasks.length, 1);

  const replacement = a.hold();
  a.advance(1);
  assert.equal(await a.text(), 'a1');
  assert.equal(a.tasks.length, 2);
  await a.tasks[0];
  replacement.resolve();
  await a.tasks[1];
  assert.equal(await a.text(), 'a2');
  stalled.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await a.text(), 'a2');
  assert.deepEqual(a.errors, []);
});

test('a foreground reader already on the old lease finishes without replacing its successor', async (t) => {
  const a = hosts(t)('a');
  assert.equal(await a.text(), 'a1');
  a.advance(299999);
  const stalled = a.hold();
  assert.equal(await a.text(), 'a1');
  a.advance(1);
  const joined = a.text();

  const replacement = a.hold();
  a.advance(29999);
  const fresh = a.text();
  replacement.resolve();
  assert.equal(await fresh, 'a2');
  await a.tasks[0];
  stalled.resolve();
  assert.equal(await joined, 'a3');
  assert.equal(await a.text(), 'a2');
  assert.deepEqual(a.errors, []);
});

test('a timed out refresh frees its SQLite claim and cannot overwrite a later success', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const open = hosts(t);
  const a = open('a');
  const b = open('b');
  assert.equal(await a.text(), 'a1');
  a.advance();
  b.advance();
  const gate = a.hold();
  assert.equal(await a.text(), 'a1');
  const failed = assert.rejects(a.tasks[0], { name: 'TimeoutError' });
  t.mock.timers.tick(30000);
  await failed;
  // The host clock has not advanced. B can only claim if A released its lease.
  assert.equal(await b.text(), 'a1');
  assert.equal(b.tasks.length, 1);
  await b.tasks[0];
  gate.resolve();
  assert.equal(await a.text(), 'b1');
  assert.deepEqual([...a.errors, ...b.errors], []);
});
