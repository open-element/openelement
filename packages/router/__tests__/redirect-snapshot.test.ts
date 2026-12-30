/**
 * O-3: a redirect thrown into a generated catch is classified by one snapshot
 * read and never re-read after validation (TOCTOU between guard and Location
 * consumption). The public `isOpenElementRedirect` guard keeps its strict
 * shape; the internal `readOpenElementRedirect` returns the validated
 * `{ location, status }` snapshot the handlers consume.
 */
import { expect, test } from 'vitest';
import { OpenElementRedirect } from '../src/index.ts';
import { readOpenElementRedirect } from '../src/vite/internal/server-runtime/mod.ts';
import { runActionProtocol } from '../src/vite/internal/server-runtime/action-runtime.ts';
import { createRequestScope } from '../src/vite/internal/server-runtime/wintercg.ts';

test('readOpenElementRedirect snapshots getter-shaped redirect values with one read per field', () => {
  let locationReads = 0;
  let statusReads = 0;
  const error = {
    name: 'OpenElementRedirect',
    get location() {
      locationReads += 1;
      return locationReads === 1 ? '/login' : '//evil.example/steal';
    },
    get status() {
      statusReads += 1;
      return statusReads === 1 ? 303 : 200;
    },
  };

  expect(readOpenElementRedirect(error)).toEqual({ location: '/login', status: 303 });
  expect(locationReads).toBe(1);
  expect(statusReads).toBe(1);
});

test('readOpenElementRedirect snapshots Proxy-backed redirect values and catches throwing getters', () => {
  const reads: string[] = [];
  const proxy = new Proxy(
    { name: 'OpenElementRedirect', location: '/safe', status: 302 },
    {
      get(target, property, receiver) {
        if (typeof property === 'string') reads.push(property);
        return Reflect.get(target, property, receiver);
      },
    },
  );
  expect(readOpenElementRedirect(proxy)).toEqual({ location: '/safe', status: 302 });
  expect(reads.filter((property) => property === 'location')).toHaveLength(1);
  expect(reads.filter((property) => property === 'status')).toHaveLength(1);

  const throwing = new Proxy(
    {},
    {
      get() {
        throw new Error('hostile getter');
      },
    },
  );
  expect(readOpenElementRedirect(throwing)).toBeUndefined();
});

test('readOpenElementRedirect validates the current instance fields and fails closed on unsafe values', () => {
  const mutated = new OpenElementRedirect('/ok', 302);
  expect(readOpenElementRedirect(mutated)).toEqual({ location: '/ok', status: 302 });
  (mutated as unknown as { location: string }).location = '//evil.example/mutated';
  expect(readOpenElementRedirect(mutated)).toBeUndefined();
  (mutated as unknown as { location: string }).location = '/back-safe';
  (mutated as unknown as { status: number }).status = 200;
  expect(readOpenElementRedirect(mutated)).toBeUndefined();

  for (const location of ['', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
    expect(
      readOpenElementRedirect({
        name: 'OpenElementRedirect',
        location,
        status: 302,
      }),
      `unsafe location ${location}`,
    ).toBeUndefined();
  }
  for (const status of [200, 301.5, Number.NaN, '302']) {
    expect(
      readOpenElementRedirect({
        name: 'OpenElementRedirect',
        location: '/ok',
        status,
      }),
      `unsafe status ${String(status)}`,
    ).toBeUndefined();
  }
  expect(readOpenElementRedirect(null)).toBeUndefined();
  expect(readOpenElementRedirect('OpenElementRedirect')).toBeUndefined();
  expect(
    readOpenElementRedirect({ name: 'OtherError', location: '/ok', status: 302 }),
  ).toBeUndefined();
});

test('an action that throws a getter-shaped redirect consumes the validated snapshot (one location read)', async () => {
  let locationReads = 0;
  const redirectError = {
    name: 'OpenElementRedirect',
    get location() {
      locationReads += 1;
      return locationReads === 1 ? '/login' : '//evil.example/steal';
    },
    get status() {
      return 303;
    },
  };
  const scope = createRequestScope(
    new Request('https://pages.example.test/form', {
      method: 'POST',
      headers: {
        origin: 'https://pages.example.test',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'x=1',
    }),
  );
  const execution = await runActionProtocol(
    scope,
    {
      actions: {
        default: () => {
          throw redirectError;
        },
      },
    },
    { env: {} },
    (title, message, status) => new Response(`${title}|${message}`, { status }),
    { isFetch: false },
  );
  expect(locationReads).toBe(1);
  expect(execution.response?.status).toBe(303);
  expect(execution.response?.headers.get('location')).toBe('/login');
});
