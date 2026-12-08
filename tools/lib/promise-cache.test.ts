/**
 * S4-11 guard: the vp-pack lazy tsdown loader must not cache a rejected import.
 *
 * `createPromiseCache` is the primitive vp-pack.ts uses for the process-wide
 * `import('vite/pack')` cache. The contract: concurrent callers share one
 * attempt, a fulfilled attempt is cached, and a failed attempt is dropped so
 * the next caller retries rather than resurrecting the same rejection.
 */
import { expect, test } from 'vitest';
import { readFile } from 'node:fs/promises';
import { createPromiseCache } from './promise-cache.ts';

test('promise cache: concurrent and repeated callers share one successful attempt', async () => {
  let calls = 0;
  const load = createPromiseCache(() => {
    calls += 1;
    return Promise.resolve('pack');
  });
  expect(await load()).toBe('pack');
  expect(await load()).toBe('pack');
  expect(load()).toBe(load());
  expect(calls).toBe(1);
});

test('promise cache: a rejected attempt is dropped and the next caller retries', async () => {
  let calls = 0;
  const load = createPromiseCache(() => {
    calls += 1;
    return calls === 1
      ? Promise.reject(new Error('transient import failure'))
      : Promise.resolve('pack');
  });
  await expect(load()).rejects.toThrow('transient import failure');
  // The failure was reported once; the retry performs a NEW attempt.
  expect(await load()).toBe('pack');
  expect(await load()).toBe('pack');
  expect(calls).toBe(2);
});

test('promise cache: concurrent callers of a failing attempt all observe it, then retry', async () => {
  let calls = 0;
  const load = createPromiseCache(() => {
    calls += 1;
    return calls === 1 ? Promise.reject(new Error('first attempt fails')) : Promise.resolve(calls);
  });
  const first = load();
  const second = load();
  expect(second).toBe(first);
  await expect(first).rejects.toThrow('first attempt fails');
  expect(await load()).toBe(2);
  expect(calls).toBe(2);
});

test('S4-11 structural guard: vp-pack.ts loads tsdown through the shared promise cache', async () => {
  const source = await readFile(new URL('./vp-pack.ts', import.meta.url), 'utf8');
  expect(source).toContain("from './promise-cache.ts'");
  expect(source).toMatch(/createPromiseCache</);
  // The audited bug shape must not reappear: a module-level promise slot that
  // stores the import attempt cannot be the only cache (a rejected attempt
  // would then be served forever).
  expect(source).not.toMatch(/let cachedTsdownBuild/);
});
