/**
 * Post-decision contract for the public `./router` entry: `RouteTable` is
 * removed entirely and `URLPatternRouter` takes over its work directly.
 *
 * This suite is written in consumer form — everything is read through the
 * PUBLIC entry (`packages/router/src/router.ts`, the `"./router"` export in
 * package.json), never through `src/internal/router/route-table.ts`. It pins
 * three things and nothing else:
 *
 *   1. Removal — the public entry no longer exports `RouteTable`. The new
 *      name of the options type is deliberately NOT pinned here; only the
 *      absence of `RouteTable` is.
 *   2. Shape — `URLPatternRouter` is exported from the public entry and is
 *      constructible with all three legal spellings the published
 *      `RouteTable` constructor accepted: `(routes)`, `(routes, undefined,
 *      options)` and `(routes, Pattern, options)`.
 *   3. Core still works — a router built from a small route set still answers
 *      `match` / `resolve` / `candidateCount`, for one GET and one
 *      method-not-allowed case. Deliberately minimal: the deep semantics stay
 *      owned by `url-pattern-router-core.test.ts`.
 */

import { expect, test } from 'vitest';
import * as publicRouterEntry from '../src/router.ts';

// ─── Structural types (the public entry's declarations are read at runtime) ─

interface PatternComponentResult {
  readonly input: string;
  readonly groups: Record<string, string | undefined>;
}

interface PatternResultLike {
  readonly inputs: readonly unknown[];
  readonly pathname: PatternComponentResult;
}

interface PatternLike {
  readonly pathname: string;
  exec(input: string, baseURL?: string): PatternResultLike | null;
}

type PatternInit = Record<string, string> & { pathname: string };
type PatternCtor = new (init: PatternInit) => PatternLike;

interface RouteRec {
  path: string;
  id?: string;
  pattern?: Record<string, string>;
  methods?: readonly string[];
}

interface RouteOptions {
  basePath?: string;
  trailingSlash?: 'strict' | 'ignore';
}

interface MatchLike {
  route: RouteRec;
  id: string;
  params: Record<string, string>;
  searchParams: URLSearchParams;
  patternResult: PatternResultLike;
}

type ResolutionLike =
  | ({ kind: 'match'; method: string } & MatchLike)
  | { kind: 'method-not-allowed'; allow: string[] }
  | { kind: 'not-found' };

interface RouterLike {
  match(input: string | URL, search?: string): MatchLike | null;
  resolve(input: string | URL, search?: string, method?: string): ResolutionLike;
  candidateCount(input: string | URL): number;
}

type RouterCtor = new (
  routes: readonly RouteRec[],
  Pattern?: PatternCtor,
  options?: RouteOptions,
) => RouterLike;

// ─── The public `./router` entry, read as a consumer would ────────────────

const entry = publicRouterEntry as unknown as Record<string, unknown>;
const Router = entry.URLPatternRouter as RouterCtor | undefined;

const NativePattern = globalThis.URLPattern as unknown as PatternCtor;

/** Fail loudly and legibly when the routing core is missing from the public entry. */
function requireRouter(): RouterCtor {
  if (typeof Router !== 'function') {
    throw new Error(
      'URLPatternRouter is not exported from the public ./router entry (packages/router/src/router.ts)',
    );
  }
  return Router;
}

// ═══ 1. Removal ═══════════════════════════════════════════════════════════

test('the public ./router entry no longer exports RouteTable', () => {
  expect(
    Object.hasOwn(entry, 'RouteTable'),
    'RouteTable must be removed from the public ./router entry (packages/router/src/router.ts)',
  ).toEqual(false);
  expect(entry.RouteTable).toBeUndefined();
});

// ═══ 2. Shape — URLPatternRouter owns the public entry ════════════════════

test('URLPatternRouter is exported from the public ./router entry as a constructor', () => {
  expect(
    typeof entry.URLPatternRouter,
    'URLPatternRouter must be exported from the public ./router entry',
  ).toEqual('function');
});

test('URLPatternRouter accepts (routes), (routes, undefined, options) and (routes, Pattern, options)', () => {
  const Ctor = requireRouter();
  const routes: RouteRec[] = [
    { path: '/about', id: 'about' },
    { path: '/items/:id', id: 'item' },
  ];

  // (routes) — the bare spelling every existing consumer uses.
  const bare = new Ctor(routes);
  expect(bare.match('/about')?.id).toEqual('about');
  expect(bare.match('/items/7')?.id).toEqual('item');

  // (routes, undefined, options) — options without pinning the Pattern implementation.
  const withOptions = new Ctor(routes, undefined, { basePath: '/app' });
  expect(withOptions.match('/app/about')?.id).toEqual('about');
  expect(withOptions.match('/about')).toEqual(null);

  // (routes, Pattern, options) — the fully pinned spelling.
  const withPattern = new Ctor(routes, NativePattern, { trailingSlash: 'ignore' });
  expect(withPattern.match('/about')?.id).toEqual('about');
  expect(withPattern.match('/items/7')?.id).toEqual('item');
});

// ═══ 3. The core still works once the delegate is gone ════════════════════

test('URLPatternRouter still answers match / resolve / candidateCount for GET and 405', () => {
  const Ctor = requireRouter();
  const router = new Ctor([{ path: '/m', id: 'm', methods: ['GET'] }]);

  expect(router.match('/m')?.id).toEqual('m');
  expect(typeof router.candidateCount('/m')).toEqual('number');

  const get = router.resolve('/m', '', 'GET');
  expect(get.kind).toEqual('match');
  expect(get.kind === 'match' ? get.method : null).toEqual('GET');

  const post = router.resolve('/m', '', 'POST');
  expect(post.kind).toEqual('method-not-allowed');
  expect(post.kind === 'method-not-allowed' ? post.allow : null).toEqual(['GET', 'HEAD']);

  expect(router.resolve('/nope', '', 'GET').kind).toEqual('not-found');
});
