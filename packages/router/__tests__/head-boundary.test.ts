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
 * 500. The controls pin GET content, opaque `Response.error()` identity, and
 * the real Node bridge's empty wire body.
 */
import type { AddressInfo } from 'node:net';
import { expect, test, vi } from 'vitest';
import {
  createWinterCgApp,
  boundRequestScope,
  type WinterCgApp,
} from '../src/vite/internal/server-runtime/wintercg.ts';
import {
  createHttpRouteMiddleware,
  type ServerRouteRecord,
} from '../src/internal/router/http-middleware.ts';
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

const producerCases: {
  name: string;
  status: number;
  headers?: Record<string, string>;
  register: (app: WinterCgApp, answer: () => Response) => void;
}[] = [
  {
    name: 'matched route',
    status: 200,
    register: (app, answer) =>
      app.route(createHttpRouteMiddleware([{ id: 'p', path: '/p', handlers: { GET: answer } }])),
  },
  {
    name: 'all() mount',
    status: 201,
    register: (app, answer) => app.all('/p', answer),
  },
  {
    name: 'answering middleware',
    status: 202,
    headers: { 'x-ch': '1' },
    register: (app, answer) =>
      app.use('*', (request) => {
        boundRequestScope(request)?.header('x-ch', '1');
        return answer();
      }),
  },
  {
    name: 'notFound handler',
    status: 404,
    headers: { 'content-type': 'text/html' },
    register: (app, answer) =>
      app.notFound(() => {
        const response = answer();
        response.headers.set('content-type', 'text/html');
        return response;
      }),
  },
  {
    name: 'methodNotAllowed handler',
    status: 405,
    headers: { allow: 'POST' },
    register: (app, answer) =>
      app.route(
        createHttpRouteMiddleware(POST_ONLY, {
          methodNotAllowed: (_request, allow) => {
            const response = answer();
            response.headers.set('allow', allow.join(', '));
            return response;
          },
        }),
      ),
  },
];

test.each(producerCases)(
  '$name preserves GET bytes and HEAD metadata for empty, Unicode, and binary bodies',
  async ({ status, headers, register }) => {
    for (const payload of ['', 'body', '東京🦊', new Uint8Array([0, 7, 255])]) {
      const app = createWinterCgApp();
      register(
        app,
        () =>
          new Response(payload, {
            status,
            statusText: 'Fixture response',
            headers: { 'x-fixture': 'kept' },
          }),
      );
      const control = await app.fetch(get('/p'));
      const response = await app.fetch(head('/p'));
      expect(control.status).toBe(status);
      expect(control.statusText).toBe('Fixture response');
      expect(control.headers.get('x-fixture')).toBe('kept');
      for (const [name, value] of Object.entries(headers ?? {})) {
        expect(control.headers.get(name)).toBe(value);
      }
      const expected = new Response(payload);
      expect(control.headers.get('content-type')).toBe(
        headers?.['content-type'] ?? expected.headers.get('content-type'),
      );
      expect([...new Uint8Array(await control.arrayBuffer())]).toEqual([
        ...new Uint8Array(await expected.arrayBuffer()),
      ]);
      expect(response.status).toBe(control.status);
      expect(response.statusText).toBe(control.statusText);
      expect([...response.headers]).toEqual([...control.headers]);
      expect(response.body).toBe(null);
    }
  },
);

test('HEAD 405 from the default responder: app.fetch answers with no body', async () => {
  const app = createWinterCgApp();
  app.route(createHttpRouteMiddleware(POST_ONLY));
  const response = await app.fetch(head('/p'));
  expect(response.status).toBe(405);
  expect(response.headers.get('allow')).toContain('POST');
  expect(response.body).toBe(null);
});

test('HEAD with no match and no notFound registered: app.fetch answers with no body', async () => {
  const app = createWinterCgApp();
  const response = await app.fetch(head('/nope'));
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type')).toBe(TEXT_PLAIN);
  expect(response.body).toBe(null);
});

test('HEAD at a throwing handler: the contained 500 has no body and is logged once', async () => {
  const app = createWinterCgApp();
  app.route(createHttpRouteMiddleware(THROWING));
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

test('control: GET bodies stay intact on the default failure responders', async () => {
  const notFound = createWinterCgApp();
  const missing = await notFound.fetch(get('/nope'));
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe('404 Not Found');

  const defaulted = createWinterCgApp();
  defaulted.route(createHttpRouteMiddleware(POST_ONLY));
  const defaultRejected = await defaulted.fetch(get('/p', 'PATCH'));
  expect(defaultRejected.status).toBe(405);
  expect(defaultRejected.headers.get('allow')).toBe('POST');
  expect(await defaultRejected.text()).toBe('Method Not Allowed');

  const throwing = createWinterCgApp();
  throwing.route(createHttpRouteMiddleware(THROWING));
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
