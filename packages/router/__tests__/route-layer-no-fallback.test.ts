/**
 * `app.route()` has no fallback layer. The `WinterCgApp.route` interface
 * declares a route layer and nothing else, and the record form carries the
 * route options as its second argument. The composition used to carry an
 * implementation-only third parameter (a fallback middleware wrapped under the
 * route layer); that parameter is deleted, and this file pins that it stays
 * deleted: a third argument is NOT a route layer — an unmatched request falls
 * through to the not-found terminal exactly as it does with the two-argument
 * form.
 */
import { expect, test } from 'vitest';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';
import type { ServerRouteRecord } from '../src/internal/router/http-middleware.ts';

const records: ServerRouteRecord[] = [
  { id: 'p.ts', path: '/p', handlers: { GET: () => new Response('page') } },
];

/** The route option that answers a method mismatch with a custom 405. */
const options = {
  methodNotAllowed: (_request: Request, allow: readonly string[]) =>
    new Response('custom-405', { status: 405, headers: { Allow: allow.join(', ') } }),
};

function get(path: string, method = 'GET'): Request {
  return new Request(`http://localhost${path}`, { method });
}

test('a third route() argument is not a route layer: an unmatched request reaches notFound', async () => {
  const app = createWinterCgApp();
  (app.route as (...args: unknown[]) => void)(
    records,
    options,
    () => new Response('fallback-answer'),
  );
  app.notFound(() => new Response('terminal-404', { status: 404 }));
  const response = await app.fetch(get('/other'));
  expect(response.status).toBe(404);
  expect(await response.text()).toBe('terminal-404');
});

test('control: the two-argument form is the whole layer — match, custom 405, fall-through', async () => {
  const app = createWinterCgApp();
  app.route(records, options);
  app.notFound(() => new Response('terminal-404', { status: 404 }));

  const page = await app.fetch(get('/p'));
  expect(page.status).toBe(200);
  expect(await page.text()).toBe('page');

  const rejected = await app.fetch(get('/p', 'PATCH'));
  expect(rejected.status).toBe(405);
  // A GET route also answers HEAD, so the allow list handed to the option
  // reads `GET, HEAD`.
  expect(rejected.headers.get('allow')).toBe('GET, HEAD');
  expect(await rejected.text()).toBe('custom-405');

  const other = await app.fetch(get('/other'));
  expect(other.status).toBe(404);
  expect(await other.text()).toBe('terminal-404');
});

test('control: the one-argument function form is a route layer', async () => {
  const app = createWinterCgApp();
  app.route(() => new Response('fn-layer'));
  const response = await app.fetch(get('/anything'));
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('fn-layer');
});

test('control: records without the option keep the default 405 responder', async () => {
  const app = createWinterCgApp();
  app.route(records);
  const rejected = await app.fetch(get('/p', 'PATCH'));
  expect(rejected.status).toBe(405);
  expect(rejected.headers.get('allow')).toContain('GET');
});
