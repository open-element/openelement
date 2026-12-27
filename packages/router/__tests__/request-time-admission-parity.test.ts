/**
 * @openelement/router — request-time admission parity (#1215, A10.7).
 *
 * Canonical application routing semantics live in the app URLPatternRouter
 * (declaration-index priority, method semantics, query merging, safe params)
 * with URLPattern as the path grammar. The generated dist/server/index.js
 * must NOT own a second winner: it exports a DERIVED admission predicate
 * (`isRequestTimePath(pathname): boolean`) that is a conservative superset of
 * request-time paths. Winner selection at request time stays with the
 * canonical path (the entry's app, registered in declaration order).
 *
 * This suite runs one adversarial corpus across all three surfaces and proves:
 *   1. Exactly one observable winner: URLPatternRouter (client) and the Hono
 *      entry semantics (server) agree on the winner for every probe.
 *   2. Admission never false-negatives: whenever the canonical winner is a
 *      request-time route, isRequestTimePath(pathname) is true.
 *   3. Admission is exactly the derived OR over request-time URLPatterns and
 *      their trailing-slash twins — both spellings of every request-time route
 *      are admitted; no precedence, no params, no decoding, no method/query
 *      logic, and no slash logic inside the predicate loop.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { describe, expect, onTestFinished, test } from 'vitest';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Hono } from 'hono';
import { createRouteMiddleware } from '../../router/src/http.ts';
import { URLPatternRouter } from '../../router/src/internal/router/url-pattern-router.ts';
import { normalizeRoutePatternForURLPattern } from '@openelement/router/router';
import { renderRequestTimeServerModule } from '../src/vite/internal/ssg/ssg-helpers.ts';
import { dispatchRequest } from '../src/vite/internal/static-serve.ts';

interface CorpusRoute {
  /** Framework route path (Hono dialect, e.g. '/item/:id', '/docs/:path{.+}'). */
  path: string;
  /** renderIntent: { mode: 'dynamic' } — served at request time. */
  requestTime: boolean;
  /** Defaults to ['GET']; POST implies the action route + defined 405 (#572). */
  methods?: readonly string[];
}

interface Probe {
  pathname: string;
  search?: string;
  method?: string;
  /** Canonical winning route path, or null when no route wins (404/405). */
  winner: string | null;
  /** Expected canonical path params (query collisions: path params win). */
  params?: Record<string, string>;
}

interface CorpusCase {
  name: string;
  routes: CorpusRoute[];
  probes: Probe[];
}

const CORPUS: CorpusCase[] = [
  {
    name: 'param declared before static, param is request-time',
    routes: [
      { path: '/:slug', requestTime: true },
      { path: '/about', requestTime: false },
    ],
    probes: [
      // Declaration order wins over specificity: '/:slug' takes '/about'.
      { pathname: '/about', winner: '/:slug', params: { slug: 'about' } },
      { pathname: '/contact', winner: '/:slug', params: { slug: 'contact' } },
    ],
  },
  {
    name: 'static declared before param, param is request-time',
    routes: [
      { path: '/about', requestTime: false },
      { path: '/:slug', requestTime: true },
    ],
    probes: [
      { pathname: '/about', winner: '/about', params: {} },
      { pathname: '/contact', winner: '/:slug', params: { slug: 'contact' } },
      { pathname: '/', winner: null },
    ],
  },
  {
    // BASE_SHA divergence (#1215): the old generated matcher sorted exact
    // paths first and picked '/about' here; the canonical table picks
    // '/:slug' by declaration index. One winner now: '/:slug'.
    name: 'overlapping request-time routes, param declared first',
    routes: [
      { path: '/:slug', requestTime: true },
      { path: '/about', requestTime: true },
    ],
    probes: [
      { pathname: '/about', winner: '/:slug', params: { slug: 'about' } },
      { pathname: '/other', winner: '/:slug', params: { slug: 'other' } },
    ],
  },
  {
    name: 'overlapping request-time routes, static declared first',
    routes: [
      { path: '/about', requestTime: true },
      { path: '/:slug', requestTime: true },
    ],
    probes: [
      { pathname: '/about', winner: '/about', params: {} },
      { pathname: '/other', winner: '/:slug', params: { slug: 'other' } },
    ],
  },
  {
    name: 'optional segment vs static',
    routes: [
      { path: '/item/new', requestTime: false },
      { path: '/item/:id?', requestTime: true },
    ],
    probes: [
      { pathname: '/item', winner: '/item/:id?', params: {} },
      { pathname: '/item/new', winner: '/item/new', params: {} },
      { pathname: '/item/42', winner: '/item/:id?', params: { id: '42' } },
    ],
  },
  {
    name: 'catch-all vs static prefix',
    routes: [
      { path: '/docs', requestTime: false },
      { path: '/docs/:path{.+}', requestTime: true },
    ],
    probes: [
      { pathname: '/docs', winner: '/docs', params: {} },
      { pathname: '/docs/a/b/c', winner: '/docs/:path{.+}', params: { path: 'a/b/c' } },
      // The `.+` catch-all needs at least one segment; '/docs/' is no hit.
      { pathname: '/docs/', winner: null },
    ],
  },
  {
    name: 'method-specific routes, GET/HEAD and defined 405',
    routes: [
      { path: '/form', requestTime: true, methods: ['GET', 'POST'] },
      { path: '/live', requestTime: true },
    ],
    probes: [
      { pathname: '/form', winner: '/form', params: {} },
      // HEAD rides the GET route on both canonical surfaces.
      { pathname: '/form', method: 'HEAD', winner: '/form', params: {} },
      // No PUT winner anywhere: canonical method-not-allowed, Hono 405.
      { pathname: '/form', method: 'PUT', winner: null },
      { pathname: '/live', method: 'POST', winner: null },
    ],
  },
  {
    // ADR-0120 amendment (2026-09-16): a hybrid page (static GET + action
    // POST) is NOT a request-time route — admission must exclude its path so
    // the GET stays on the static artifact, while the canonical surfaces
    // still route its POST to the action handler.
    name: 'hybrid route (static GET + action POST) is not admitted',
    routes: [
      { path: '/guestbook', requestTime: false, methods: ['GET', 'POST'] },
      { path: '/live', requestTime: true },
    ],
    probes: [
      { pathname: '/guestbook', winner: '/guestbook', params: {} },
      { pathname: '/guestbook', method: 'POST', winner: '/guestbook', params: {} },
      { pathname: '/guestbook', method: 'PUT', winner: null },
      { pathname: '/live', winner: '/live', params: {} },
    ],
  },
  {
    name: 'percent-encoded, malformed and unsafe params',
    routes: [
      { path: '/item/:id', requestTime: true },
      { path: '/x/:__proto__', requestTime: true },
    ],
    probes: [
      {
        pathname: '/item/hello%20world',
        winner: '/item/:id',
        params: { id: 'hello world' },
      },
      // Malformed percent-encoding is a raw param on the canonical surfaces
      // (no decode crash), so admission must not throw or false-negative.
      { pathname: '/item/%zz', winner: '/item/:id', params: { id: '%zz' } },
      // Unsafe param names match the route but are dropped from params.
      { pathname: '/x/boom', winner: '/x/:__proto__', params: {} },
    ],
  },
  {
    name: 'query collisions: path params win, query never changes admission',
    routes: [{ path: '/item/:id', requestTime: true }],
    probes: [
      {
        pathname: '/item/42',
        search: '?id=query-loses&extra=query-wins',
        winner: '/item/:id',
        params: { id: '42' },
      },
    ],
  },
];

async function loadRequestTimeEntry(routes: CorpusRoute[], root: string) {
  await writeFile(
    join(root, 'entry.js'),
    'export const openElementHandler = (request) =>\n' +
      "  new Response('server:' + new URL(request.url).pathname);\n" +
      'export function __setRequestTimeClientScript() {}\n',
  );
  await writeFile(
    join(root, 'client-assets.js'),
    "export const clientAssets = { entry: '', islands: {}, shared: [] };\n",
  );
  const path = join(root, 'index.js');
  await writeFile(
    path,
    renderRequestTimeServerModule(
      routes.filter((route) => route.requestTime).map(({ path }) => ({ path })),
    ),
  );
  const entry = (await import(pathToFileURL(path).href)) as {
    default: (request: Request) => Promise<Response>;
    isRequestTimePath: (pathname: string) => boolean;
  };
  expect(typeof entry.default).toBe('function');
  expect(typeof entry.isRequestTimePath).toBe('function');
  expect(entry).not.toHaveProperty('matchRequestTimeRoute');
  return entry;
}

/**
 * The derived contract: OR over the request-time URLPatterns, each together
 * with its trailing-slash twin, nothing else. The root has no other spelling.
 */
function derivedAdmission(routes: CorpusRoute[], pathname: string): boolean {
  const patterns = routes
    .filter((route) => route.requestTime)
    .flatMap((route) => {
      const declared = normalizeRoutePatternForURLPattern(route.path);
      if (declared.length <= 1) return [declared];
      return [declared, declared.endsWith('/') ? declared.slice(0, -1) : `${declared}/`];
    });
  return patterns.some(
    (pattern) =>
      new URLPattern({ pathname: pattern }).exec({
        protocol: 'https',
        hostname: 'localhost',
        pathname,
      }) !== null,
  );
}

/**
 * Hono mirror of the generated entry (entry-codegen.ts): the WinterCG route
 * middleware mounts through the same internal adapter the entry emits; method
 * handlers in declaration order; action routes add the defined 405 fallback
 * (#572). The handler answers its own route path plus params so the winner is
 * observable.
 */
function honoEntryFor(routes: CorpusRoute[]): Hono {
  const app = new Hono();
  const routeMiddleware = createRouteMiddleware(
    routes.map((route) => ({
      path: route.path,
      handlers: Object.fromEntries(
        (route.methods ?? ['GET']).map((method) => [
          method,
          (_request: Request, context: { params: Record<string, string> }) =>
            Response.json({ path: route.path, params: context.params }),
        ]),
      ),
    })),
  );
  app.all('*', (c, next) =>
    routeMiddleware(c.req.raw, async () => {
      await next();
      return c.res;
    }),
  );
  return app;
}

describe('request-time admission parity: one observable winner across the corpus (#1215)', () => {
  for (const corpusCase of CORPUS) {
    test(corpusCase.name, async () => {
      const table = new URLPatternRouter(
        corpusCase.routes.map(({ path, methods }) => ({ path, methods })),
      );
      const root = await mkdtemp(join(tmpdir(), 'oe-request-time-admission-'));
      onTestFinished(() => rm(root, { recursive: true, force: true }));
      const { isRequestTimePath } = await loadRequestTimeEntry(corpusCase.routes, root);
      const hono = honoEntryFor(corpusCase.routes);

      for (const probe of corpusCase.probes) {
        const method = probe.method ?? 'GET';
        const label = `${method} ${probe.pathname}${probe.search ?? ''}`;

        // 1. Canonical client semantics: URLPatternRouter owns the winner.
        const resolution = table.resolve(probe.pathname, probe.search ?? '', method);
        const canonicalWinner = resolution.kind === 'match' ? resolution.route.path : null;
        expect(canonicalWinner, `URLPatternRouter winner for ${label}`).toEqual(probe.winner);
        if (resolution.kind === 'match' && probe.params) {
          const params: Record<string, string> = {};
          for (const key of Object.keys(resolution.params)) {
            params[key] = resolution.params[key];
          }
          expect(params, `URLPatternRouter params for ${label}`).toEqual(probe.params);
        }

        // 2. Server semantics: the entry's Hono app picks the SAME winner.
        const response = await hono.request(
          `http://parity.test${probe.pathname}${probe.search ?? ''}`,
          { method, headers: { origin: 'http://parity.test' } },
        );
        if (probe.winner === null) {
          expect(
            response.status === 404 || response.status === 405,
            `Hono must not produce a winner for ${label} (got ${response.status})`,
          ).toBeTruthy();
        } else {
          expect(response.status, `Hono status for ${label}`).toEqual(200);
          if (method !== 'HEAD') {
            const body = (await response.json()) as {
              path: string;
              params: Record<string, string>;
            };
            expect(body.path, `Hono winner for ${label}`).toEqual(probe.winner);
            if (probe.params) {
              for (const [key, value] of Object.entries(probe.params)) {
                if (key in (table.match(probe.pathname)?.params ?? {})) {
                  expect(body.params[key], `Hono param ${key} for ${label}`).toEqual(value);
                }
              }
            }
          }
        }

        // 3. Admission is derived only: exact OR over request-time patterns…
        const admitted = isRequestTimePath(probe.pathname);
        expect(admitted, `admission is the derived predicate for ${label}`).toEqual(
          derivedAdmission(corpusCase.routes, probe.pathname),
        );
        // …and never excludes a path the canonical table routes request-time.
        const winnerRecord = corpusCase.routes.find((route) => route.path === probe.winner);
        if (winnerRecord?.requestTime) {
          expect(
            admitted,
            `admission false-negative for request-time winner ${probe.winner} at ${label}`,
          ).toEqual(true);
        }
      }
    });
  }
});

test('both request-time slash spellings win over stale static documents without admitting prefixes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-request-time-slash-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const dist = join(root, 'dist');
  const bareDist = join(root, 'empty');
  const server = join(dist, 'server');
  await mkdir(server, { recursive: true });
  await mkdir(bareDist);

  const routes = ['/live', '/blog/:slug', '/docs/'].map((path) => ({ path, requestTime: true }));
  const entry = await loadRequestTimeEntry(routes, server);
  for (const file of ['live/index.html', 'blog/x/index.html', 'docs/index.html']) {
    const output = join(dist, file);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, '<h1>stale artifact</h1>');
  }

  const get = (path: string, distDir = dist) =>
    dispatchRequest(new Request(`https://parity.test${path}`), { distDir, serverMod: entry });
  for (const path of ['/live', '/live/', '/blog/x', '/blog/x/', '/docs', '/docs/']) {
    expect(entry.isRequestTimePath(path), path).toBe(true);
    const response = await get(path);
    expect(await response.text(), path).toBe('server:' + path);
  }
  for (const path of ['/live/x', '/liv', '/blog', '/blog/x/y', '/other', '/other/']) {
    expect(entry.isRequestTimePath(path), path).toBe(false);
  }
  for (const path of ['/live/', '/other']) {
    const response = await get(path, bareDist);
    expect(await response.text(), path).toBe('server:' + path);
  }

  expect(new URLPatternRouter(routes).match('/live/')).toBeNull();
});

test('generated request-time module owns admission only — no winner semantics (#1215)', () => {
  const code = renderRequestTimeServerModule([
    { path: '/:slug' },
    { path: '/about' },
    { path: '/docs/:path{.+}' },
  ]);
  expect(code).toContain('export function isRequestTimePath(pathname)');
  // No winner selection, precedence sorting, params, or percent-decoding.
  expect(code.includes('matchRequestTimeRoute')).toEqual(false);
  expect(code.includes('.sort(')).toEqual(false);
  expect(code.includes('paramNames')).toEqual(false);
  expect(code.includes('decodeURIComponent')).toEqual(false);
  // Slash tolerance is data, not logic: every non-root route contributes its
  // declared pattern and its trailing-slash twin to the list the loop reads.
  const listStart = code.indexOf('const requestTimePatterns = [');
  const list = code.slice(listStart, code.indexOf('];', listStart));
  expect(list.match(/pathname:/g)).toHaveLength(6);
  // The predicate body itself carries no method/basePath/trailing-slash
  // logic — those stay with the canonical path (the entry's URLPatternRouter).
  const fnStart = code.indexOf('export function isRequestTimePath');
  const predicateBody = code.slice(fnStart, code.indexOf('\n}', fnStart));
  expect(predicateBody.includes('method')).toEqual(false);
  expect(predicateBody.includes('basePath')).toEqual(false);
  expect(predicateBody.includes('trailingSlash')).toEqual(false);
});

test('canonical-only semantics stay canonical: basePath and trailingSlash (#1215)', () => {
  // The generated predicate never re-implements these; pin them on the
  // canonical URLPatternRouter so any drift is caught where the semantics live.
  const table = new URLPatternRouter([{ path: '/live' }], undefined, {
    basePath: '/app',
    trailingSlash: 'ignore',
  });
  expect(table.match('/app/live/')?.route.path).toEqual('/live');
  expect(table.match('/live')).toEqual(null);
});
