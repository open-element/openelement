/**
 * RFC 9110 §9.3.2: a HEAD response MUST NOT carry content. The fn-form
 * `all()` mount has to dispose of a HEAD body the same way the `route()`
 * layer does (createHttpRouteMiddleware) — keeping status, statusText and
 * headers — so both dispatch contracts of createWinterCgApp agree.
 */
import { expect, test } from 'vitest';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';

/** One stateless handler shared by every case: a 201 whose body a HEAD answer must drop. */
function handler(): Response {
  return new Response('probe-body', {
    status: 201,
    statusText: 'Created',
    headers: { 'content-type': 'text/plain; charset=UTF-8', 'x-probe': 'kept' },
  });
}

test('all() mount: a HEAD response carries no body', async () => {
  const app = createWinterCgApp();
  app.all('/api/thing', handler);
  const response = await app.request('/api/thing', { method: 'HEAD' });
  expect(response.status).toBe(201);
  expect(response.statusText).toBe('Created');
  expect(response.headers.get('x-probe')).toBe('kept');
  expect(response.headers.get('content-type')).toBe('text/plain; charset=UTF-8');
  expect(await response.text()).toBe('');
});

test('route() records: the same handler answers HEAD with no body', async () => {
  const app = createWinterCgApp();
  app.route([{ id: 'page', path: '/page', handlers: { GET: handler } }]);
  const response = await app.request('/page', { method: 'HEAD' });
  expect(response.status).toBe(201);
  expect(response.statusText).toBe('Created');
  expect(response.headers.get('x-probe')).toBe('kept');
  expect(response.headers.get('content-type')).toBe('text/plain; charset=UTF-8');
  expect(await response.text()).toBe('');
});

test('all() mount: GET still returns the body', async () => {
  const app = createWinterCgApp();
  app.all('/api/thing', handler);
  const response = await app.request('/api/thing', { method: 'GET' });
  expect(response.status).toBe(201);
  expect(await response.text()).toBe('probe-body');
});

test('all() mount: stays every-method and never 405 (PATCH)', async () => {
  const app = createWinterCgApp();
  app.all('/api/thing', handler);
  const response = await app.request('/api/thing', { method: 'PATCH' });
  expect(response.status).toBe(201);
  expect(await response.text()).toBe('probe-body');
});
