/**
 * URL-entry parity — one request URL, one route verdict, through every door.
 *
 * `https://shop.example//a?q=1` has the WHATWG pathname `//a`, and a route is
 * registered for exactly that path, so the URL must name the SAME route no
 * matter which entry point reads it:
 *
 *   1. `URLPatternRouter.match(URL)`        — the canonical matcher
 *   2. `createRouteMiddleware`              — the HTTP middleware entry
 *   3. `createWinterCgApp().all()`          — the WinterCG mount layer
 *   4. `matchRoute(pathname, search, …)`    — the public client door
 *   5. `compileRouteMatcher(…).resolve()`   — the compiled resolver
 *   6. `createRouter()` main navigation     — the browser address bar
 *
 * Every assertion is behavioural: which route answered, what query the
 * answering handler saw, what the response was. Nothing inspects emitted
 * source, internal call order, or an intermediate value.
 *
 * Controls are part of the contract, not decoration: a plain single-slash
 * path, a path with no double slash at all, and a double slash that is NOT
 * at the start (`/a//b`) — the last one catches a fix that only special-cases
 * a leading `//`.
 */

import { expect, test } from 'vitest';
import { createRouteMiddleware, type HttpHandler } from '../src/http.ts';
import {
  compileRouteMatcher,
  createRouter,
  matchRoute,
  type RouteConfig,
} from '../src/internal/router/client-router.ts';
import { URLPatternRouter } from '../src/internal/router/url-pattern-router.ts';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';
import { flushBrowserNavigation, installFakeBrowser } from './client-router-testlib.ts';

const ORIGIN = 'https://shop.example';

/** The spec's registration order: `//a` first, then `/`. */
const ROWS: RouteConfig[] = [
  { path: '//a', id: 'double', tagName: 'double-page' },
  { path: '/', id: 'root', tagName: 'root-page' },
];

/** The same two routes in the opposite registration order. */
const ROWS_REVERSED: RouteConfig[] = [
  { path: '/', id: 'root', tagName: 'root-page' },
  { path: '//a', id: 'double', tagName: 'double-page' },
];

/** Declaration order decides a catch-all vs an exact path. */
const CATCH_FIRST: RouteConfig[] = [
  { path: '/*', id: 'catch', tagName: 'catch-page' },
  { path: '//a', id: 'double', tagName: 'double-page' },
];

const DOUBLE_FIRST: RouteConfig[] = [
  { path: '//a', id: 'double', tagName: 'double-page' },
  { path: '/*', id: 'catch', tagName: 'catch-page' },
];

/** A double slash that is not at the start of the pathname. */
const INNER: RouteConfig[] = [
  { path: '//a', id: 'double', tagName: 'double-page' },
  { path: '/', id: 'root', tagName: 'root-page' },
  { path: '/a//b', id: 'inner', tagName: 'inner-page' },
];

/** What one door answered: the route identity and the `q` the handler saw. */
interface Verdict {
  id: string | null;
  q: string | null;
}

const idOf = (route: RouteConfig): string => route.id ?? route.path;

/** Door 1 — the canonical table, reading the request URL. */
function tableEntry(routes: RouteConfig[], href: string): Verdict {
  const match = new URLPatternRouter(routes).match(new URL(href));
  return { id: match?.id ?? null, q: match?.searchParams.get('q') ?? null };
}

/** Door 2 — the HTTP middleware, dispatched from a real Request. */
async function middlewareRequest(
  routes: RouteConfig[],
  href: string,
  method = 'GET',
): Promise<Response> {
  const middleware = createRouteMiddleware(
    routes.map((route) => ({
      id: idOf(route),
      path: route.path,
      handlers: {
        GET: ((_request, context) =>
          new Response(idOf(route), {
            headers: { 'x-route': idOf(route), 'x-q': context.searchParams.get('q') ?? '' },
          })) satisfies HttpHandler,
      },
    })),
  );
  return await middleware(new Request(href, { method }), () =>
    Promise.resolve(new Response('host', { status: 404 })),
  );
}

/** Door 3 — the WinterCG mount layer, dispatched from a real Request. */
async function wintercgRequest(
  routes: RouteConfig[],
  href: string,
  method = 'GET',
): Promise<Response> {
  const app = createWinterCgApp();
  for (const route of routes) {
    app.all(
      route.path,
      (request: Request) =>
        new Response(idOf(route), {
          headers: {
            'x-route': idOf(route),
            'x-q': new URL(request.url).searchParams.get('q') ?? '',
          },
        }),
    );
  }
  return await app.fetch(new Request(href, { method }));
}

/** Door 4 — the public `(pathname, search, routes)` client door. */
function clientEntry(routes: RouteConfig[], href: string): Verdict {
  const url = new URL(href);
  const match = matchRoute(url.pathname, url.search, routes);
  return { id: match?.id ?? null, q: match?.searchParams.get('q') ?? null };
}

/** Door 5 — the compiled matcher resolved from the full URL. */
function resolveEntry(routes: RouteConfig[], href: string, method = 'GET'): Verdict {
  const resolution = compileRouteMatcher(routes).resolve(new URL(href), '', method);
  return {
    id: resolution.kind === 'match' ? resolution.id : null,
    q: resolution.kind === 'match' ? resolution.searchParams.get('q') : null,
  };
}

/** Door 6 — main navigation: the router reading the landed address bar. */
function navigationEntry(routes: RouteConfig[], href: string): Verdict {
  const browser = installFakeBrowser(href);
  try {
    const router = createRouter({ mode: 'history', routes });
    const verdict = { id: router.currentRoute?.id ?? null, q: router.searchParams.get('q') };
    router.dispose();
    return verdict;
  } finally {
    browser.restore();
  }
}

/** Door 6 — main navigation: a browser-driven landing on `to` from `from`. */
async function navigationLandingEntry(
  routes: RouteConfig[],
  from: string,
  to: string,
): Promise<Verdict> {
  const browser = installFakeBrowser(from);
  try {
    const router = createRouter({ mode: 'history', routes });
    browser.jumpTo(to);
    await flushBrowserNavigation();
    const verdict = { id: router.currentRoute?.id ?? null, q: router.searchParams.get('q') };
    router.dispose();
    return verdict;
  } finally {
    browser.restore();
  }
}

/** The response-shaped doors answer through headers; a miss carries none. */
function responseVerdict(response: Response): Verdict {
  return { id: response.headers.get('x-route'), q: response.headers.get('x-q') };
}

/** Every door's verdict for one href, in a stable, named order. */
async function everyDoor(routes: RouteConfig[], href: string): Promise<Array<[string, Verdict]>> {
  return [
    ['URLPatternRouter.match(URL)', tableEntry(routes, href)],
    ['HTTP middleware', responseVerdict(await middlewareRequest(routes, href))],
    ['WinterCG app.all', responseVerdict(await wintercgRequest(routes, href))],
    ['matchRoute(pathname, search, routes)', clientEntry(routes, href)],
    ['compileRouteMatcher().resolve(url)', resolveEntry(routes, href)],
    ['createRouter main navigation', navigationEntry(routes, href)],
  ];
}

const SPEC_HREF = ORIGIN + '//a?q=1';

// ─── The spec's disagreement, one failing assertion per entry point ───────

test('URLPatternRouter.match(URL) names the //a route for https://shop.example//a?q=1', () => {
  const verdict = tableEntry(ROWS, SPEC_HREF);
  expect(verdict.id).toEqual('double');
  expect(verdict.q).toEqual('1');
});

test('the HTTP middleware answers https://shop.example//a?q=1 from the //a route', async () => {
  const response = await middlewareRequest(ROWS, SPEC_HREF);
  expect(response.status).toEqual(200);
  expect(response.headers.get('x-route')).toEqual('double');
  expect(response.headers.get('x-q')).toEqual('1');
});

test('WinterCG app.all answers https://shop.example//a?q=1 from the //a route', async () => {
  const response = await wintercgRequest(ROWS, SPEC_HREF);
  expect(response.status).toEqual(200);
  expect(response.headers.get('x-route')).toEqual('double');
  expect(response.headers.get('x-q')).toEqual('1');
});

test('public matchRoute(pathname, search, routes) names the //a route', () => {
  const verdict = clientEntry(ROWS, SPEC_HREF);
  expect(verdict.id).toEqual('double');
  expect(verdict.q).toEqual('1');
});

test('compileRouteMatcher().resolve(url) names the //a route', () => {
  const verdict = resolveEntry(ROWS, SPEC_HREF);
  expect(verdict.id).toEqual('double');
  expect(verdict.q).toEqual('1');
});

test('createRouter main navigation names the //a route for the landed URL', () => {
  const verdict = navigationEntry(ROWS, SPEC_HREF);
  expect(verdict.id).toEqual('double');
  expect(verdict.q).toEqual('1');
});

test('createRouter main navigation names the //a route for a browser-driven landing', async () => {
  const verdict = await navigationLandingEntry(ROWS, ORIGIN + '/', SPEC_HREF);
  expect(verdict.id).toEqual('double');
  expect(verdict.q).toEqual('1');
});

test('all six entry points agree on which route answered the spec URL', async () => {
  const doors = await everyDoor(ROWS, SPEC_HREF);
  const distinct = new Set(doors.map(([, verdict]) => verdict.id));
  expect(
    [...distinct],
    doors.map(([name, verdict]) => `${name}=${verdict.id}`).join(' | '),
  ).toEqual(['double']);
});

// ─── Query preservation ──────────────────────────────────────────────────

test('the query string reaches the matched route the same way through every entry', async () => {
  for (const href of [SPEC_HREF, ORIGIN + '/?q=1', ORIGIN + '/a//b?q=1']) {
    const routes = href.includes('/a//b') ? INNER : ROWS;
    for (const [name, verdict] of await everyDoor(routes, href)) {
      expect(verdict.q, `${name}: ${href}`).toEqual('1');
    }
  }
});

// ─── Route order / priority ──────────────────────────────────────────────

test('registration order //a then / keeps //a and / on their own routes', async () => {
  for (const [href, expected] of [
    [SPEC_HREF, 'double'],
    [ORIGIN + '/', 'root'],
  ] as const) {
    for (const [name, verdict] of await everyDoor(ROWS, href)) {
      expect(verdict.id, `${name}: ${href}`).toEqual(expected);
    }
  }
});

test('reversed registration order / then //a keeps the same verdicts', async () => {
  for (const [href, expected] of [
    [SPEC_HREF, 'double'],
    [ORIGIN + '/', 'root'],
  ] as const) {
    for (const [name, verdict] of await everyDoor(ROWS_REVERSED, href)) {
      expect(verdict.id, `${name}: ${href}`).toEqual(expected);
    }
  }
});

test('a catch-all declared before //a still wins //a by declaration order', async () => {
  // Already correct today in every entry: a fix must not let the exact path
  // jump the queue.
  for (const [name, verdict] of await everyDoor(CATCH_FIRST, SPEC_HREF)) {
    expect(verdict.id, name).toEqual('catch');
  }
});

test('//a declared before a catch-all still wins //a by declaration order', async () => {
  for (const [name, verdict] of await everyDoor(DOUBLE_FIRST, SPEC_HREF)) {
    expect(verdict.id, name).toEqual('double');
  }
});

// ─── Request method ──────────────────────────────────────────────────────

test('HEAD selects the same //a route through every entry', async () => {
  const table = new URLPatternRouter(ROWS).resolve(new URL(SPEC_HREF), '', 'HEAD');
  expect(table.kind).toEqual('match');
  expect(table.kind === 'match' ? table.id : null).toEqual('double');

  const middleware = await middlewareRequest(ROWS, SPEC_HREF, 'HEAD');
  expect(middleware.status).toEqual(200);
  expect(middleware.headers.get('x-route')).toEqual('double');
  expect(await middleware.text()).toEqual('');

  const wintercg = await wintercgRequest(ROWS, SPEC_HREF, 'HEAD');
  expect(wintercg.status).toEqual(200);
  expect(wintercg.headers.get('x-route')).toEqual('double');

  expect(clientEntry(ROWS, SPEC_HREF).id).toEqual('double');
  expect(navigationEntry(ROWS, SPEC_HREF).id).toEqual('double');
});

test('method selection is unchanged: POST is not allowed where GET is', async () => {
  const table = new URLPatternRouter(ROWS).resolve(new URL(SPEC_HREF), '', 'POST');
  expect(table.kind).toEqual('method-not-allowed');

  const middleware = await middlewareRequest(ROWS, SPEC_HREF, 'POST');
  expect(middleware.status).toEqual(405);
  expect(middleware.headers.get('Allow')).toEqual('GET, HEAD');

  // `app.all` is documented as every-method, so it answers — with the same
  // route identity as GET.
  const wintercg = await wintercgRequest(ROWS, SPEC_HREF, 'POST');
  expect(wintercg.status).toEqual(200);
  expect(wintercg.headers.get('x-route')).toEqual('double');
});

// ─── Controls that already agree today ───────────────────────────────────

test('a plain single-slash pathname keeps its route identity in every entry', async () => {
  for (const [href, expected] of [
    [ORIGIN + '/', 'root'],
    [ORIGIN + '/?q=1', 'root'],
  ] as const) {
    for (const [name, verdict] of await everyDoor(ROWS, href)) {
      expect(verdict.id, `${name}: ${href}`).toEqual(expected);
    }
  }
});

test('a pathname with no double slash at all stays unmatched in every entry', async () => {
  for (const [name, verdict] of await everyDoor(ROWS, ORIGIN + '/a?q=1')) {
    expect(verdict.id, name).toEqual(null);
  }
});

test('a double slash that is not at the start resolves identically everywhere', async () => {
  // Catches a fix that special-cases only a leading `//`.
  const href = ORIGIN + '/a//b?q=1';
  for (const [name, verdict] of await everyDoor(INNER, href)) {
    expect(verdict.id, name).toEqual('inner');
    expect(verdict.q, name).toEqual('1');
  }
});
