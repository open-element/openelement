/**
 * @openelement/router — request-time coverage on a real dev server (Alpha19
 * close-out, R6 characterization).
 *
 * `dev-url-parity.test.ts` already pins the dev URL set, the 405 status and
 * its `Allow`; the audit found the rest of the request-time surface asserted
 * only white-box or as generated code. These tests boot a real Vite dev server
 * (middleware mode behind a loopback `node:http` listener — the sibling
 * harness) over a per-run fixture and pin what the wire answers today:
 *
 *   - B1: the generated entry's whole 405 responder;
 *   - B2: HEAD at the two terminals (the styled 404, a 405) carries no body;
 *   - B3: a nested `api/_middleware.ts` scope answers by path, on the wire;
 *   - B4: a streamed body reaches the client progressively.
 *
 * The nested-scope convention B3 relies on was confirmed before use: the route
 * scanner types `app/routes/api/_middleware.ts` as a `special: 'middleware'`
 * route at path `/api/_middleware`; `entry-descriptor.ts` turns it into a
 * middleware scope of `/api` (`path.replace(/\/?_middleware$/, '')`) and
 * `entry-orchestrator.ts` emits `app.use("/api/*", <module default>)`;
 * `matchesMiddlewareScope` answers `/api` itself and everything beneath it.
 *
 * The fixture lives under __test_fixtures__ (gitignored) and is written per
 * run. The streaming test must fail, never hang, under a buffering pipeline:
 * every read is bounded to 2 s and the producer is released in `finally`. The
 * harness differs from the sibling's in one way only: `close()` drops open
 * connections first, so a request left in flight by a failed probe cannot
 * stall the hook, and the fixture is removed even if the close throws.
 */

import { createServer as createHttpServer } from 'node:http';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ViteDevServer } from 'vite';
import { openElement } from '../src/vite/app-vite.ts';

const FIXTURE_DIR = join(import.meta.dirname!, '../__test_fixtures__/request-time-coverage');

const I18N = { locales: ['en', 'zh'], defaultLocale: 'en' };

const HOME_ROUTE = `import { definePage } from '@openelement/router';

export function HomePage() {
  return <main id='probe-home'>home</main>;
}

export default definePage(HomePage, { head: { title: 'url parity home' } });
`;

const DOCS_ROUTE = `import { definePage, fail } from '@openelement/router';

export function DocsPage() {
  return <main id='probe-docs'>docs</main>;
}

export function action() {
  return fail(422, { message: 'probe-docs-action' });
}

export default definePage(DocsPage, { head: { title: 'url parity docs' } });
`;

const NOT_FOUND_ROUTE = `import { definePage } from '@openelement/router';

export function NotFoundPage() {
  return <main id='probe-404'>not found</main>;
}

export default definePage(NotFoundPage, { head: { title: 'url parity 404' } });
`;

const LAYOUT = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'app-layout',
  properties: {
    locale: { default: '' },
    homeHref: { default: '' },
  },
});

export default function Layout(props: { locale: string; homeHref: string }) {
  return (
    <div data-layout-locale={props.locale}>
      <a id='layout-home' href={props.homeHref}>Home</a>
      <slot></slot>
    </div>
  );
}
`;

/** `api/probe.ts`: a method-keyed API route answering GET and POST. */
const PROBE_ROUTE = `export default {
  GET: () => new Response('probe-get'),
  POST: () => new Response('probe-post'),
};
`;

/** `api/post-only.ts`: POST is its only method, so every other method is a 405. */
const POST_ONLY_ROUTE = `export default {
  POST: () => new Response('posted-only'),
};
`;

/**
 * `api/stream.ts`: GET answers a stream that parks between its two chunks on
 * a module-level promise; POST resolves that promise. One module instance
 * serves both requests in dev, which is what makes the release a request.
 */
const STREAM_ROUTE = `let release = () => {};
const gate = new Promise((resolve) => {
  release = resolve;
});

export default {
  GET() {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode('chunk-1;'));
        await gate;
        controller.enqueue(encoder.encode('chunk-2'));
        controller.close();
      },
    });
    return new Response(stream, { headers: { 'content-type': 'text/plain' } });
  },
  POST() {
    release();
    return new Response('released');
  },
};
`;

/** `api/_middleware.ts`: the nested scope middleware — it tags every answer under `/api`. */
const API_MIDDLEWARE = `export default async (request, next) => {
  const response = await next();
  response.headers.set('x-scope', 'api');
  return response;
};
`;

/** Write the fixture app; idempotent so a re-run reuses the same tree. */
function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  for (const dir of ['app/routes/docs', 'app/routes/api', 'node_modules/@openelement']) {
    mkdirSync(join(FIXTURE_DIR, dir), { recursive: true });
  }
  writeFileSync(join(FIXTURE_DIR, 'app/routes/index.tsx'), HOME_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/docs/index.tsx'), DOCS_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/404.tsx'), NOT_FOUND_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/layout.tsx'), LAYOUT, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/api/probe.ts'), PROBE_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/api/post-only.ts'), POST_ONLY_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/api/stream.ts'), STREAM_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/api/_middleware.ts'), API_MIDDLEWARE, 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({ name: 'request-time-coverage-fixture', private: true, type: 'module' }),
    'utf8',
  );
  // The generated entry imports `@openelement/router` by package name; the
  // fixture sits inside the router package, so it needs its own resolution
  // edge to it (every fixture under __test_fixtures__ carries this symlink).
  symlinkSync('../../../..', join(FIXTURE_DIR, 'node_modules/@openelement/router'), 'dir');
}

interface DevHandle {
  base: string;
  server: ViteDevServer;
  close: () => Promise<void>;
}

/** Boot a real dev server over the fixture, loopback-only (the parity harness). */
async function bootDev(): Promise<DevHandle> {
  const { createServer } = await import('vite');
  const previousCwd = process.cwd();
  process.chdir(FIXTURE_DIR);
  // Vite derives `import.meta.env.DEV` from NODE_ENV at config resolution; an
  // ambient production value would serve the PROD branches of the generated
  // entry and make every probe meaningless.
  const ambientNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  let server: ViteDevServer;
  try {
    server = await createServer({
      root: FIXTURE_DIR,
      logLevel: 'silent',
      configFile: false,
      // The generated entry compiles .tsx route modules, so the dev pipeline
      // must lower JSX the same way an app's vite.config does.
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { middlewareMode: true, ws: false },
      plugins: openElement({
        routesDir: 'app/routes',
        islandsDir: 'app/islands',
        i18n: I18N,
      }),
    });
  } catch (error) {
    process.chdir(previousCwd);
    throw error;
  } finally {
    if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ambientNodeEnv;
  }
  const httpServer = createHttpServer((request, response) => {
    server.middlewares(request, response, () => {
      response.statusCode = 404;
      response.end('not found');
    });
  });
  const restoreCwd = (): void => process.chdir(previousCwd);
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', () => {
      restoreCwd();
      reject(new Error('dev server did not bind'));
    });
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const address = httpServer.address();
  if (address === null || typeof address !== 'object') {
    restoreCwd();
    throw new Error('dev server did not bind');
  }
  return {
    base: `http://127.0.0.1:${address.port}`,
    server,
    close: async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          httpServer.close((error) => (error ? reject(error) : resolve()));
          // A request left in flight by a failed probe holds its connection
          // open and would stall this close until the hook timeout.
          httpServer.closeAllConnections();
        });
      } finally {
        await server.close();
        restoreCwd();
      }
    },
  };
}

/** The deadline every bounded read races against: a buffering pipeline fails here. */
const DEADLINE_MS = 2000;

/** What `within()` resolves with when the promise outran its deadline. */
const TIMED_OUT = Symbol('timed out');

/** Race a promise against a deadline — the sentinel instead of a hang. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** One bounded read of a stream: its text, '' once the stream is done, a throw on a stall. */
async function nextChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const chunk = await within(reader.read(), DEADLINE_MS);
  if (chunk === TIMED_OUT) throw new Error(`the stream delivered no chunk within ${DEADLINE_MS}ms`);
  return chunk.done ? '' : new TextDecoder().decode(chunk.value);
}

let handle: DevHandle | undefined;

beforeAll(() => {
  writeFixture();
});

afterAll(async () => {
  try {
    if (handle) await handle.close();
  } finally {
    handle = undefined;
    rmSync(FIXTURE_DIR, { recursive: true, force: true });
  }
});

// Contract: an undefined method answers through the whole 405 responder, headers and all.
test('B1: PATCH /api/probe → the generated entry whole 405 responder', async () => {
  handle ??= await bootDev();
  const response = await fetch(`${handle.base}/api/probe`, { method: 'PATCH' });
  expect(response.status).toBe(405);
  expect(response.headers.get('allow')).toBe('GET, HEAD, POST');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('vary')).toBe('x-openelement-action');
  expect(response.headers.get('content-type')).toBe('text/plain; charset=UTF-8');
  expect(await response.text()).toBe('Method Not Allowed');
});

// Contract: a HEAD answer from either terminal (styled 404, 405) carries no body on the wire.
test('B2: HEAD at the two terminals carries no body (the styled 404, a 405)', async () => {
  handle ??= await bootDev();
  // The not-found terminal: same status and content type as the GET, no body.
  const page = await fetch(`${handle.base}/definitely-not-a-page`);
  expect(page.status).toBe(404);
  const head = await fetch(`${handle.base}/definitely-not-a-page`, { method: 'HEAD' });
  expect(head.status).toBe(404);
  expect(await head.text()).toBe('');
  expect(head.headers.get('content-type')).toBe(page.headers.get('content-type'));
  await page.body?.cancel();

  // A POST-only route asked with HEAD: the route layer's 405, no body.
  const rejected = await fetch(`${handle.base}/api/post-only`, { method: 'HEAD' });
  expect(rejected.status).toBe(405);
  expect(rejected.headers.get('allow')).toBe('POST');
  expect(await rejected.text()).toBe('');
});

// Contract: the nested api/_middleware.ts scope applies to /api paths only, resolved at request time.
test('B3: the nested api/_middleware.ts scope answers by path — x-scope rides /api/* and nothing else', async () => {
  handle ??= await bootDev();
  const scoped = await fetch(`${handle.base}/api/probe`);
  expect(scoped.status).toBe(200);
  expect(scoped.headers.get('x-scope')).toBe('api');
  expect(await scoped.text()).toBe('probe-get');

  const home = await fetch(`${handle.base}/`);
  expect(home.status).toBe(200);
  expect(home.headers.get('x-scope')).toBeNull();
  await home.body?.cancel();
});

// Contract: a streamed body reaches the client as it is produced, through the whole dev pipeline.
test('B4: a streamed body reaches the client progressively through the whole dev pipeline', async () => {
  handle ??= await bootDev();
  const base = handle.base;
  // Unparks the producer — at most once, whichever path asks for it.
  let released = false;
  const release = async (): Promise<void> => {
    if (released) return;
    released = true;
    const response = await fetch(`${base}/api/stream`, { method: 'POST' });
    await response.text();
  };
  try {
    // Before the release: the answer is already on the wire — a buffered
    // pipeline keeps the client waiting for the whole body.
    const response = await within(fetch(`${base}/api/stream`), DEADLINE_MS);
    if (response === TIMED_OUT) {
      throw new Error('the dev server sent no response within the deadline: buffered');
    }
    if (response.body === null) throw new Error('the streamed answer carries no body');
    const reader = response.body.getReader();
    // Before the release: the first chunk is already on the wire.
    expect(await nextChunk(reader), 'the first chunk, read before the release').toBe('chunk-1;');
    await release();
    // After the release: the rest arrives, and the whole body is both chunks.
    let whole = 'chunk-1;';
    for (let chunk = await nextChunk(reader); chunk !== ''; chunk = await nextChunk(reader)) {
      whole += chunk;
    }
    expect(whole).toBe('chunk-1;chunk-2');
  } finally {
    // Whatever happened above — a deadline that tripped before the release
    // included — the producer must not stay parked: a request left in flight
    // holds its connection open.
    await release();
  }
});
