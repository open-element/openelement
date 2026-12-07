/**
 * Cross-entry URL identity — three entry points, one route verdict (P8
 * consumer form).
 *
 * One URL reaches the router through three doors:
 *
 *   1. `URLPatternRouter.match` — the canonical matcher, called with the
 *      request URL;
 *   2. `matchRoute` — the client router's `(pathname, search)` door;
 *   3. the WinterCG app's `all()` mount layer, dispatched from a `Request`.
 *
 * They used to disagree about which route a URL belongs to: the pathname `//a`
 * was read as the root route by doors 2 and 3, because a bare pathname string
 * handed back to the matcher is re-parsed as a URL *reference*, where a
 * leading `//` introduces an authority and the path collapses to `/`. The
 * WHATWG URL pathname of `https://shop.example//a` really is `//a`, and a route
 * was registered for exactly that path — so the table is the correct side and
 * the other two doors must agree with it.
 *
 * The fixture set below is ONE list read through all three doors, negatives
 * included: a path that matches nothing must answer "no route" everywhere and
 * must never fall back to `/`.
 */

import { expect, test } from 'vitest';
import { matchRoute, type RouteConfig } from '../src/internal/router/client-router.ts';
import { URLPatternRouter } from '../src/internal/router/url-pattern-router.ts';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';

const ROWS: RouteConfig[] = [
  { path: '//a', id: 'double', tagName: 'double-page' },
  { path: '/', id: 'root', tagName: 'root-page' },
];

const ORIGIN = 'https://shop.example';

/** Door 1: the canonical table, reading the URL. */
function tableId(href: string): string | null {
  return new URLPatternRouter(ROWS).match(new URL(href))?.id ?? null;
}

/** Door 2: the client router's pathname/search door. */
function clientId(href: string): string | null {
  const url = new URL(href);
  return matchRoute(url.pathname, url.search, ROWS)?.id ?? null;
}

/** Door 3: the WinterCG mount layer, dispatched from a real Request. */
async function ssrId(href: string): Promise<string | null> {
  const app = createWinterCgApp();
  for (const { path, id } of ROWS) app.all(path, () => new Response(id));
  const response = await app.fetch(new Request(href));
  return response.status === 404 ? null : await response.text();
}

test('all three entry points name the same route for the same URL', async () => {
  const cases: Array<[string, string | null]> = [
    [ORIGIN + '/', 'root'],
    [ORIGIN + '//a', 'double'],
    [ORIGIN + '//a?q=1', 'double'],
    [ORIGIN + '//a#top', 'double'],
    // Negatives: a path that matches nothing stays unmatched — no root fallback.
    [ORIGIN + '//b', null],
    [ORIGIN + '//a/', null],
    [ORIGIN + '/a', null],
    [ORIGIN + '//', null],
    [ORIGIN + '///a', null],
  ];
  for (const [href, expected] of cases) {
    expect(tableId(href), `table: ${href}`).toEqual(expected);
    expect(clientId(href), `client: ${href}`).toEqual(expected);
    expect(await ssrId(href), `ssr: ${href}`).toEqual(expected);
  }
});

test('a double-slash pathname is a path, never an authority', () => {
  // The registered path is the identity; the URL parser agrees that the
  // pathname of `https://shop.example//a` is `//a`, and URLPattern matches it.
  expect(new URL(ORIGIN + '//a').pathname).toEqual('//a');
  const table = new URLPatternRouter(ROWS);
  expect(table.match('//a')?.route.path).toEqual('//a');
  expect(table.match('//a', '?q=1')?.id).toEqual('double');
  expect(table.resolve('//a', '', 'GET').kind).toEqual('match');
  expect(table.candidateCount('//a')).toEqual(1);
  // An absolute URL string still resolves as a URL, host and all.
  expect(
    new URLPatternRouter([{ path: '/a', pattern: { hostname: 'shop.example' } }]).match(
      'https://shop.example/a',
    )?.route.path,
  ).toEqual('/a');
  expect(
    new URLPatternRouter([{ path: '/a', pattern: { hostname: 'shop.example' } }]).match(
      'https://other.example/a',
    ),
  ).toEqual(null);
});

test('the ordinary single-slash pathname keeps its route identity', () => {
  // The pathname form must not change what an ordinary route matches: the
  // string door and the URL door answer identically, query and fragment
  // included, encoded characters and repeated inner slashes preserved.
  const routes: RouteConfig[] = [
    { path: '/', tagName: 'home' },
    { path: '/items/:id', tagName: 'item' },
    { path: '/a//b', tagName: 'inner-double' },
    { path: '/café', tagName: 'cafe' },
    { path: '/trailing/', tagName: 'trailing' },
  ];
  const table = new URLPatternRouter(routes);
  for (const pathname of [
    '/',
    '/items/a',
    '/items/hello%20world',
    '/items/a%252Fb',
    '/a//b',
    '/café',
    '/caf%C3%A9',
    '/trailing/',
    '/trailing',
    '/missing',
    '/items/a?q=1#top',
  ]) {
    const url = new URL(ORIGIN + pathname);
    expect(table.match(pathname, url.search)?.route.tagName ?? null, pathname).toEqual(
      table.match(url)?.route.tagName ?? null,
    );
  }
});
