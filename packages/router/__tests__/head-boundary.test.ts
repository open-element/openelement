/**
 * RFC 9110 §9.3.2: a server MUST NOT send content in a HEAD response. The
 * boundary that owns the disposal is `app.fetch`: whatever it returns for a
 * HEAD request carries `body === null`, with the status, statusText and
 * headers (channel headers and `Allow` included) intact.
 *
 * The route layer and the `all()` mount dispose HEAD where they produce the
 * answer, and the `app.fetch` boundary disposes every other answer that
 * leaves the app — a `methodNotAllowed` answer, the default 405 responder,
 * the not-found terminal, an `app.use` middleware answer and the contained
 * 500. The first six tests pin that; the controls pin what the disposal must
 * not touch: GET bodies stay, an opaque `Response.error()` answer passes
 * through as the same object, and the real Node bridge sends an empty wire
 * body.
 */
import type { AddressInfo } from 'node:net';
import { expect, test, vi } from 'vitest';
import {
  createWinterCgApp,
  boundRequestScope,
} from '../src/vite/internal/server-runtime/wintercg.ts';
import type { ServerRouteRecord } from '../src/internal/router/http-middleware.ts';
import { serveFetch } from '../src/internal/node-http.ts';

const TEXT_PLAIN = 'text/plain; charset=UTF-8';

/** A POST-only route: every other method on `/p` is a 405 carrying `Allow: POST`. */
const POST_ONLY: ServerRouteRecord[] = [
  { id: 'p', path: '/p', handlers: { POST: () => new Response('posted') } },
];

/** A route whose GET handler throws: the app contains the failure as a 500. */
const THROWING: ServerRouteRecord[] = [
  {
    id: 'x',
    path: '/x',
    handlers: {
      GET: () => {
        throw new Error('boom');
      },
    },
  },
];

/** The route option that answers a method mismatch with a custom 405. */
const METHOD_NOT_ALLOWED = {
  methodNotAllowed: (_request: Request, allow: readonly string[]) =>
    new Response('Method Not Allowed', { status: 405, headers: { Allow: allow.join(', ') } }),
};

/** The not-found terminal's answer: an HTML body a HEAD request must not receive. */
function notFoundAnswer(): Response {
  return new Response('nf-body', { status: 404, headers: { 'Content-Type': 'text/html' } });
}

/** A middleware that answers directly — it never calls `next()` — after writing a channel header. */
function answeringMiddleware(request: Request): Response {
  boundRequestScope(request)?.header('x-ch', '1');
  return new Response('mw-body', { status: 202, headers: { 'x-a': '1' } });
}

function head(path: string): Request {
  return new Request(`http://localhost${path}`, { method: 'HEAD' });
}

function get(path: string, method = 'GET'): Request {
  return new Request(`http://localhost${path}`, { method });
}

test('HEAD 405 from the methodNotAllowed option: app.fetch answers with no body', async () => {
  const app = createWinterCgApp();
  app.route(POST_ONLY, METHOD_NOT_ALLOWED);
  const response = await app.fetch(head('/p'));
  expect(response.status).toBe(405);
  expect(response.headers.get('allow')).toBe('POST');
  expect(response.body).toBe(null);
});

test('HEAD 405 from the default responder: app.fetch answers with no body', async () => {
  const app = createWinterCgApp();
  app.route(POST_ONLY);
  const response = await app.fetch(head('/p'));
  expect(response.status).toBe(405);
  expect(response.headers.get('allow')).toContain('POST');
  expect(response.body).toBe(null);
});

test('HEAD at the not-found terminal: app.fetch answers with no body', async () => {
  const app = createWinterCgApp();
  app.notFound(notFoundAnswer);
  const response = await app.fetch(head('/nope'));
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type')).toBe('text/html');
  expect(response.body).toBe(null);
});

test('HEAD with no match and no notFound registered: app.fetch answers with no body', async () => {
  const app = createWinterCgApp();
  const response = await app.fetch(head('/nope'));
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type')).toBe(TEXT_PLAIN);
  expect(response.body).toBe(null);
});

test('HEAD answered by an app.use middleware: no body, the channel header kept', async () => {
  const app = createWinterCgApp();
  app.use('*', answeringMiddleware);
  const response = await app.fetch(head('/'));
  expect(response.status).toBe(202);
  expect(response.headers.get('x-a')).toBe('1');
  expect(response.headers.get('x-ch')).toBe('1');
  expect(response.body).toBe(null);
});

test('HEAD at a throwing handler: the contained 500 has no body and is logged once', async () => {
  const app = createWinterCgApp();
  app.route(THROWING);
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await app.fetch(head('/x'));
    expect(response.status).toBe(500);
    expect(response.headers.get('content-type')).toBe(TEXT_PLAIN);
    expect(response.body).toBe(null);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain('/x');
  } finally {
    logged.mockRestore();
  }
});

test('control: HEAD at a route-layer GET handler already answers with no body', async () => {
  const app = createWinterCgApp();
  app.route([{ id: 'x', path: '/x', handlers: { GET: () => new Response('route-body') } }]);
  const response = await app.fetch(head('/x'));
  expect(response.status).toBe(200);
  // The disposal keeps the headers, here the Response constructor's own
  // default media type for a string body (no space before the charset).
  expect(response.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
  expect(response.body).toBe(null);
});

test('control: HEAD at an all() mount already answers with no body', async () => {
  const app = createWinterCgApp();
  app.all('/m', () => new Response('mount-body', { status: 201 }));
  const response = await app.fetch(head('/m'));
  expect(response.status).toBe(201);
  expect(response.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
  expect(response.body).toBe(null);
});

test('control: an opaque Response.error() answer passes through as the same object', async () => {
  const app = createWinterCgApp();
  const opaque = Response.error();
  app.use('*', () => opaque);
  const response = await app.fetch(head('/'));
  expect(response).toBe(opaque);
  expect(response.status).toBe(0);
  expect(response.type).toBe('error');
  expect(response.body).toBe(null);
});

test('control: GET bodies stay intact on every terminal', async () => {
  const notFound = createWinterCgApp();
  notFound.notFound(notFoundAnswer);
  const missing = await notFound.fetch(get('/nope'));
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe('nf-body');

  const middleware = createWinterCgApp();
  middleware.use('*', answeringMiddleware);
  const answered = await middleware.fetch(get('/'));
  expect(answered.status).toBe(202);
  expect(answered.headers.get('x-ch')).toBe('1');
  expect(await answered.text()).toBe('mw-body');

  const custom = createWinterCgApp();
  custom.route(POST_ONLY, METHOD_NOT_ALLOWED);
  const rejected = await custom.fetch(get('/p', 'PATCH'));
  expect(rejected.status).toBe(405);
  expect(rejected.headers.get('allow')).toBe('POST');
  expect(await rejected.text()).toBe('Method Not Allowed');

  const defaulted = createWinterCgApp();
  defaulted.route(POST_ONLY);
  const defaultRejected = await defaulted.fetch(get('/p', 'PATCH'));
  expect(defaultRejected.status).toBe(405);
  expect(await defaultRejected.text()).toBe('Method Not Allowed');

  const throwing = createWinterCgApp();
  throwing.route(THROWING);
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const contained = await throwing.fetch(get('/x'));
    expect(contained.status).toBe(500);
    expect(await contained.text()).toBe('Internal Server Error');
  } finally {
    logged.mockRestore();
  }
});

test('control: the real Node bridge already sends an empty wire body for HEAD', async () => {
  const app = createWinterCgApp();
  app.use('*', answeringMiddleware);
  const server = serveFetch({ hostname: '127.0.0.1', port: 0, handler: app.fetch });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' });
    expect(response.status).toBe(202);
    expect(response.headers.get('x-a')).toBe('1');
    expect(await response.text()).toBe('');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
