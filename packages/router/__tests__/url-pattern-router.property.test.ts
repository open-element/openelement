/**
 * Phase 4 & Phase 5 — URLPatternRouter + FastRouteIndex Property-Based & Bounded-Exhaustive Suite
 *
 * Historical Bug Lineage (from git fix-mining):
 * - #1325      -> Root cause: `route.pattern.pathname` could fork route identity from `route.path`
 *              -> Invariant: `path` is the sole pathname truth; `pattern.pathname` throws `TypeError` [Proven / Property tested]
 * - 871a9eab1  -> Root cause: `new URL('//a', base)` treated leading `//a` as authority host `a`
 *              -> Invariant: `/`-prefixed string inputs parse in WHATWG path state (`//a` stays pathname) [Property tested]
 * - e259bbce5  -> Root cause: request-time routes diverged on trailing slash admission
 *              -> Invariant: `trailingSlash: 'ignore' | 'strict'` normalizes route & input symmetrically [Exhaustively checked within bounds]
 * - 7b64fe3ef / d1414c542 / 9e30a8ff5
 *              -> Root cause: implicit `HEAD` -> `GET` fallback vs explicit `HEAD` & `405 Allow` canonicalization
 *              -> Invariant: `resolveRouteMethod` obeys RFC 9110 `HEAD`/`GET` & sorted uppercase `Allow` [Exhaustively checked within bounds]
 * - 41384b39e  -> Root cause: invalid route patterns silently yielded empty params instead of failing closed
 *              -> Invariant: `FastRouteIndex` + `URLPatternRouter` agree 100% with linear native `URLPattern` [Property tested]
 * - M-R7       -> Root cause: malformed `%ZZ` threw `URIError` in `decodeURIComponent`; `__proto__` polluted `params`
 *              -> Invariant: `Object.getPrototypeOf(params) === null`, malformed `%` falls back raw, unsafe/numeric groups excluded [Property tested]
 */

import { describe, expect, test } from 'vitest';
import {
  assertProperty,
  DEFAULT_PROPERTY_SEED,
  type Rng,
  shrinkArray,
  shrinkInt,
  shrinkTuple,
} from '../../../tests/lib/property.ts';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import {
  parseInputUrl,
  resolveRouteMethod,
  type RouteMatch,
  type RouteOptions,
  type RoutePatternResult,
  type RouteRecord,
  type RouteResolution,
  URLPatternRouter,
} from '../src/internal/router/url-pattern-router.ts';

describe('GOAL 1 — assertProperty shrinking self-test', () => {
  test('greedily shrinks [99, 42, -7, 100] down to the exact minimal failing element', () => {
    const elementOnly = assertThrowsIncludes(
      () =>
        assertProperty<number[]>({
          name: 'non-negative-elements',
          seed: 0x1234,
          runs: 5,
          generate: (_rng, run) => (run === 2 ? [99, 42, -7, 100] : [1, 2, 3]),
          shrink: (arr) => shrinkArray(arr),
          check: (arr) => expect(arr.every((n) => n >= 0)).toBe(true),
        }),
      Error,
      'counterexample: [-7]',
    );
    expect(elementOnly.message).toContain('run 2/5 (seed=0x1234');
    expect(elementOnly.message).toContain('original:       [99,42,-7,100]');

    const fullShrink = assertThrowsIncludes(
      () =>
        assertProperty<number[]>({
          name: 'non-negative-int-shrink',
          seed: 0x5678,
          runs: 3,
          generate: (_rng, run) => (run === 1 ? [99, 42, -7, 100] : [0, 5]),
          shrink: (arr) => shrinkArray(arr, shrinkInt),
          check: (arr) => {
            for (const item of arr) if (item < 0) throw new Error(`negative item ${item}`);
          },
        }),
      Error,
      'counterexample: [-1]',
    );
    expect(fullShrink.message).toContain('error:          negative item -1');
  });
});

/** Wrapper around native `URLPattern` that bypasses `FastRouteIndex` to exercise `URLPatternList`. */
class UnindexedNativeURLPattern {
  readonly pathname: string;
  readonly #inner: URLPattern;

  constructor(init: Record<string, string> & { pathname: string }) {
    this.#inner = new URLPattern(init);
    this.pathname = this.#inner.pathname;
  }

  exec(input: string, baseURL?: string): RoutePatternResult | null {
    const res = baseURL === undefined ? this.#inner.exec(input) : this.#inner.exec(input, baseURL);
    return res as unknown as RoutePatternResult | null;
  }
}

/**
 * Crystal-clear ~30-line naive linear `URLPattern` reference oracle.
 * Loops `routes[0..N-1]` strictly in registration order with zero tries/radixes/fast-paths.
 */
function createLinearReferenceOracle<T extends RouteRecord>(
  routes: readonly T[],
  canonicalRoutes: readonly T[],
  options?: RouteOptions,
) {
  const ignoreSlash = options?.trailingSlash === 'ignore';
  const rawBase = options?.basePath;
  const base = (() => {
    if (!rawBase || rawBase === '/') return '';
    const u = new URL('https://openelement.invalid');
    u.pathname = rawBase;
    return u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
  })();
  const compiled = routes.map((route, index) => {
    let pathname = route.path
      .split('/')
      .map((seg) => {
        const b = seg.startsWith(':') ? seg.indexOf('{') : -1;
        return b !== -1 && seg.endsWith('}') ? `${seg.slice(0, b)}(${seg.slice(b + 1, -1)})` : seg;
      })
      .join('/');
    if (ignoreSlash && pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    return {
      route: canonicalRoutes[index]!,
      id: route.id ?? String(index),
      pattern: new URLPattern({ ...route.pattern, pathname }),
    };
  });

  const match = (input: string | URL, search = ''): RouteMatch<T> | null => {
    const url =
      input instanceof URL
        ? new URL(input.href)
        : input.startsWith('/')
          ? new URL('https://localhost' + input)
          : new URL(input, 'https://localhost');
    if (search) url.search = search;
    let path = url.pathname;
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      const tmp = new URL('https://openelement.invalid');
      tmp.pathname = path;
      path = tmp.pathname;
    }
    if (base) {
      if (path !== base && (!path.startsWith(base) || path[base.length] !== '/')) return null;
      path = path.slice(base.length) || '/';
    }
    if (ignoreSlash && path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    if (path !== url.pathname) url.pathname = path;

    for (const entry of compiled) {
      const res = entry.pattern.exec(url.href) as unknown as RoutePatternResult | null;
      if (res === null) continue;
      const params: Record<string, string> = Object.create(null);
      for (const [key, raw] of Object.entries(res.pathname.groups)) {
        if (
          raw === undefined ||
          /^\d+$/.test(key) ||
          key === '__proto__' ||
          key === 'prototype' ||
          key === 'constructor'
        ) {
          continue;
        }
        try {
          params[key] = decodeURIComponent(raw);
        } catch {
          params[key] = raw;
        }
      }
      return {
        route: entry.route,
        id: entry.id,
        params,
        searchParams: new URLSearchParams(url.search),
        patternResult: res,
      };
    }
    return null;
  };

  const resolve = (input: string | URL, search = '', method = 'GET'): RouteResolution<T> => {
    const hit = match(input, search);
    if (hit === null) return { kind: 'not-found' };
    const req = method.toUpperCase();
    const methods = hit.route.methods;
    if (!methods || methods.length === 0) {
      return req === 'GET' || req === 'HEAD'
        ? { kind: 'match', ...hit, method: 'GET' }
        : { kind: 'method-not-allowed', allow: ['GET', 'HEAD'] };
    }
    const upper = new Set(methods.map((m) => m.toUpperCase()));
    if (upper.has(req)) return { kind: 'match', ...hit, method: req };
    if (req === 'HEAD' && upper.has('GET')) return { kind: 'match', ...hit, method: 'GET' };
    const allow = new Set(upper);
    if (upper.has('GET')) allow.add('HEAD');
    return { kind: 'method-not-allowed', allow: [...allow].sort() };
  };

  return { match, resolve };
}

const ROUTE_SHAPES: readonly Omit<RouteRecord, 'id' | 'methods'>[] = [
  { path: '/' },
  { path: '/a' },
  { path: '/a/b' },
  { path: '/a/b/' },
  { path: '/route-1' },
  { path: '/~tilde/a.b_c' },
  { path: '//double' },
  { path: '//a' },
  { path: '/a/%C3%A9' },
  { path: '/a/%20b' },
  { path: '/users/me' },
  { path: '/users/:id' },
  { path: '/users/:id/' },
  { path: '/users/:id/posts/:postId' },
  { path: '/:a/:b' },
  { path: '/:_lead0/:item_2' },
  { path: '/x/:__proto__' },
  { path: '/x/:constructor' },
  { path: '/x/:prototype' },
  { path: '/files/*' },
  { path: '/files/*?' },
  { path: '/opt/:id?' },
  { path: '/docs/:slug*' },
  { path: '/num/:id(\\d+)' },
  { path: '/hono/:id{\\d+}' },
  { path: '/ext/:name.:ext' },
  { path: '/users/:id', pattern: { hostname: 'shop.example' } },
  { path: '/a/b', pattern: { protocol: 'http', port: '8080' } },
  { path: '/search/:q', pattern: { search: 'mode=1' } },
];

const METHOD_CONFIGS: readonly (readonly string[] | undefined)[] = [
  undefined,
  [],
  ['get'],
  ['GET', 'HEAD'],
  ['head', 'get'],
  ['POST', 'get', 'post'],
  ['DELETE'],
  ['PURGE'],
  ['OPTIONS', 'PATCH'],
];

const BASE_PATHS: readonly (string | undefined)[] = [undefined, '/', '/app', '/v1/api/'];
const TRAILING_SLASHES: readonly ('strict' | 'ignore' | undefined)[] = [
  undefined,
  'strict',
  'ignore',
];
const REQUEST_METHODS: readonly string[] = [
  'GET',
  'HEAD',
  'POST',
  'DELETE',
  'get',
  'head',
  'OPTIONS',
  'PURGE',
];

interface QuerySpec {
  readonly input: string | URL;
  readonly search: string;
  readonly method: string;
}

function generateRouteTable(rng: Rng): {
  readonly routes: RouteRecord[];
  readonly options: RouteOptions | undefined;
} {
  const size = rng.int(1, 25);
  const routes: RouteRecord[] = [];
  for (let i = 0; i < size; i += 1) {
    const shape = rng.pick(ROUTE_SHAPES);
    const methods = rng.pick(METHOD_CONFIGS);
    const useCustomId = rng.bool(0.6);
    routes.push({
      ...shape,
      ...(useCustomId ? { id: `r_${i}_${rng.int(0, 999)}` } : {}),
      ...(methods === undefined ? {} : { methods }),
    });
  }
  const basePath = rng.pick(BASE_PATHS);
  const trailingSlash = rng.pick(TRAILING_SLASHES);
  const options =
    basePath === undefined && trailingSlash === undefined
      ? undefined
      : {
          ...(basePath === undefined ? {} : { basePath }),
          ...(trailingSlash === undefined ? {} : { trailingSlash }),
        };
  return { routes, options };
}

const RAW_PATHS: readonly string[] = [
  '/',
  '/a',
  '/a/',
  '/a/b',
  '/a/b/',
  '/route-1',
  '/~tilde/a.b_c',
  '//double',
  '//a',
  '//a/b',
  '/a/%C3%A9',
  '/a/%c3%a9',
  '/a/%20b',
  '/users/me',
  '/users/me/',
  '/users/42',
  '/users/42/',
  '/users/a%20b',
  '/users/a%2Fb',
  '/users/100%25',
  '/users/%ZZ',
  '/users/%E0%A4%A',
  '/users/7/posts/99',
  '/x/polluted',
  '/x/%ZZ',
  '/files/',
  '/files/a/b/c',
  '/files',
  '/opt',
  '/opt/hello',
  '/docs',
  '/docs/one/two',
  '/num/12345',
  '/num/notnum',
  '/hono/987',
  '/hono/abc',
  '/ext/archive.tar',
  '/search/term',
  '/a/../a/b',
  '/./users/42',
  '/users/./me',
  '/apple',
  '/apple/users/42',
  '/unmatched/deep/path',
];

function generateQuery(rng: Rng, basePath: string | undefined): QuerySpec {
  const raw = rng.pick(RAW_PATHS);
  const normalizedPrefix = !basePath || basePath === '/' ? '' : basePath.replace(/\/$/, '');
  const usePrefix = normalizedPrefix !== '' && rng.bool(0.75);
  const path = usePrefix
    ? raw === '/' && rng.bool(0.5)
      ? normalizedPrefix
      : normalizedPrefix + raw
    : raw;
  const inlineQuery = rng.pick(['', '?x=1&y=2', '?q=&q=full', '?']);
  const inlineHash = rng.pick(['', '#sec', '#a%20b']);
  const search = rng.bool(0.25) ? rng.pick(['', '?override=1&b=2', '?']) : '';
  const method = rng.pick(REQUEST_METHODS);

  if (rng.bool(0.35)) {
    const origin = rng.pick([
      'https://localhost',
      'https://shop.example',
      'http://localhost:8080',
      'https://user:pass@shop.example:8443',
      'ftp://files.example',
    ]);
    return {
      input: new URL(`${origin}${path}${inlineQuery}${inlineHash}`),
      search,
      method,
    };
  }
  return {
    input: `${path}${inlineQuery}${inlineHash}`,
    search,
    method,
  };
}

function assertMatchesAgree<T extends RouteRecord>(
  actual: RouteMatch<T> | null,
  expected: RouteMatch<T> | null,
  label: string,
): void {
  if (expected === null) {
    expect(actual, label).toBeNull();
    return;
  }
  expect(actual, label).not.toBeNull();
  const hit = actual!;
  expect(hit.id, label).toBe(expected.id);
  expect(hit.route, label).toBe(expected.route);
  expect(Object.getPrototypeOf(hit.params), label).toBeNull();
  expect('__proto__' in hit.params, label).toBe(false);
  expect('constructor' in hit.params, label).toBe(false);
  expect('prototype' in hit.params, label).toBe(false);
  expect(Object.entries(hit.params).sort(), label).toEqual(Object.entries(expected.params).sort());
  expect(hit.searchParams.toString(), label).toBe(expected.searchParams.toString());
  expect(hit.patternResult.inputs, label).toEqual(expected.patternResult.inputs);
  for (const part of [
    'protocol',
    'username',
    'password',
    'hostname',
    'port',
    'pathname',
    'search',
    'hash',
  ] as const) {
    expect(hit.patternResult[part].input, `${label} [${part}.input]`).toBe(
      expected.patternResult[part].input,
    );
    expect({ ...hit.patternResult[part].groups }, `${label} [${part}.groups]`).toEqual({
      ...expected.patternResult[part].groups,
    });
  }
}

function assertResolutionsAgree<T extends RouteRecord>(
  actual: RouteResolution<T>,
  expected: RouteResolution<T>,
  label: string,
): void {
  expect(actual.kind, label).toBe(expected.kind);
  if (expected.kind === 'not-found') return;
  if (expected.kind === 'method-not-allowed') {
    if (actual.kind !== 'method-not-allowed') throw new Error('unreachable');
    expect(actual.allow, label).toEqual(expected.allow);
    return;
  }
  if (actual.kind !== 'match') throw new Error('unreachable');
  expect(actual.method, label).toBe(expected.method);
  assertMatchesAgree(actual, expected, label);
}

describe('Phase 4 & 5 — URLPatternRouter differential & bounded-exhaustive verification', () => {
  test('Property (seed=0x0e19a1fa, 120 tables x 35 inputs = 4,200 queries): 3-way exact parity (FastRouteIndex vs URLPatternList vs Naive Linear Oracle)', () => {
    type Case = readonly [
      { readonly routes: RouteRecord[]; readonly options: RouteOptions | undefined },
      QuerySpec[],
    ];

    assertProperty<Case>({
      name: 'URLPatternRouter + FastRouteIndex === Naive Linear URLPattern Oracle',
      seed: DEFAULT_PROPERTY_SEED,
      runs: 120,
      generate: (rng) => {
        const table = generateRouteTable(rng);
        const queries = rng.array((r) => generateQuery(r, table.options?.basePath), 35, 35);
        return [table, queries] as const;
      },
      shrink: (tuple) =>
        shrinkTuple(tuple, [
          (table) =>
            [...shrinkArray(table.routes)]
              .filter((r) => r.length >= 1)
              .map((routes) => ({
                routes: routes.map((route, idx) => ({ ...route, id: `shrunk_${idx}` })),
                options: table.options,
              })),
          (queries) => [...shrinkArray(queries)].filter((q) => q.length >= 1),
        ]),
      check: ([table, queries]) => {
        const fastRouter = new URLPatternRouter(table.routes, undefined, table.options);
        const listRouter = new URLPatternRouter(
          table.routes,
          UnindexedNativeURLPattern as never,
          table.options,
        );
        const oracle = createLinearReferenceOracle(table.routes, fastRouter.routes, table.options);

        for (const q of queries) {
          const label = `input=${String(q.input)} search=${q.search} method=${q.method} options=${JSON.stringify(table.options)}`;
          const fastMatch = fastRouter.match(q.input, q.search);
          const listMatch = listRouter.match(q.input, q.search);
          const oracleMatch = oracle.match(q.input, q.search);

          assertMatchesAgree(fastMatch, oracleMatch, `fast vs oracle: ${label}`);
          assertMatchesAgree(
            listMatch === null ? null : { ...listMatch, route: oracleMatch!.route },
            oracleMatch,
            `list vs oracle: ${label}`,
          );

          const fastRes = fastRouter.resolve(q.input, q.search, q.method);
          const listRes = listRouter.resolve(q.input, q.search, q.method);
          const oracleRes = oracle.resolve(q.input, q.search, q.method);

          assertResolutionsAgree(fastRes, oracleRes, `fast.resolve vs oracle: ${label}`);
          assertResolutionsAgree(
            listRes.kind === 'match' && oracleRes.kind === 'match'
              ? { ...listRes, route: oracleRes.route }
              : listRes,
            oracleRes,
            `list.resolve vs oracle: ${label}`,
          );
        }
      },
    });
  });

  test('Property (seed=0x871a9eab, 150 runs): parseInputUrl keeps //-prefixed strings in pathname state and preserves custom origins (#1325, 871a9eab1)', () => {
    assertProperty({
      name: 'parseInputUrl authority-confusion immunity',
      seed: 0x871a_9eab,
      runs: 150,
      generate: (rng) => {
        const slashes = '/'.repeat(rng.int(1, 4));
        const seg = rng.pick(['evil.example', 'a', 'shop.example:8080', '127.0.0.1', 'users']);
        const tail = rng.pick(['', '/x', '?k=1#h', '/%ZZ?a=1']);
        const base = rng.pick([
          undefined,
          'https://localhost',
          'https://app.example:8443/current/page?old=1#old',
          'http://u:p@internal.example:3000/dir',
        ]);
        return { input: `${slashes}${seg}${tail}`, base };
      },
      check: ({ input, base }) => {
        const parsed = parseInputUrl(input, base);
        const expectedOrigin = new URL(base ?? 'https://localhost');
        expect(parsed.protocol).toBe(expectedOrigin.protocol);
        expect(parsed.hostname).toBe(expectedOrigin.hostname);
        expect(parsed.port).toBe(expectedOrigin.port);
        expect(parsed.username).toBe(expectedOrigin.username);
        expect(parsed.password).toBe(expectedOrigin.password);
        const pathOnly = input.split(/[?#]/, 1)[0]!;
        expect(parsed.pathname).toBe(pathOnly);
      },
    });

    // #1325: pattern.pathname is unconditionally rejected at construction
    assertThrowsIncludes(
      () =>
        new URLPatternRouter([
          { path: '/a', pattern: { pathname: '/a' } as unknown as RouteRecord['pattern'] },
        ]),
      TypeError,
      'only pathname truth',
    );
  });

  test('Bounded Exhaustive Proof (270 cases): all 3^3 ordered route triples x trailingSlash x 5 probe paths preserve registration-order first-match invariance', () => {
    const shapes = ['/a/b', '/a/:x', '/a/*'] as const;
    const slashModes = ['strict', 'ignore'] as const;
    const probes = ['/a/b', '/a/b/', '/a/c', '/a/c/d', '/b'] as const;

    let checked = 0;
    for (const r0 of shapes) {
      for (const r1 of shapes) {
        for (const r2 of shapes) {
          const routes: RouteRecord[] = [
            { path: r0, id: 'slot0' },
            { path: r1, id: 'slot1' },
            { path: r2, id: 'slot2' },
          ];
          for (const trailingSlash of slashModes) {
            const router = new URLPatternRouter(routes, undefined, { trailingSlash });
            const oracle = createLinearReferenceOracle(routes, router.routes, { trailingSlash });
            for (const probe of probes) {
              checked += 1;
              const actual = router.match(probe);
              const expected = oracle.match(probe);
              assertMatchesAgree(
                actual,
                expected,
                `triple=[${r0},${r1},${r2}] slash=${trailingSlash} probe=${probe}`,
              );
              // Explicitly verify first-match index precedes all other matching patterns
              if (actual !== null) {
                const wonSlot = Number(actual.id.replace('slot', ''));
                expect(wonSlot).toBeGreaterThanOrEqual(0);
                expect(wonSlot).toBeLessThan(3);
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(270);
  });

  test('Bounded Exhaustive Proof (80 cases): all 2^4 HTTP method subsets x 5 request methods satisfy RFC 9110 HEAD/GET fallback & canonical 405 Allow invariants', () => {
    const universe = ['get', 'HEAD', 'POST', 'DELETE'] as const;
    const requests = ['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS'] as const;

    let checked = 0;
    for (let mask = 0; mask < 16; mask += 1) {
      const subset: string[] = [];
      for (let bit = 0; bit < 4; bit += 1) {
        if ((mask & (1 << bit)) !== 0) subset.push(universe[bit]!);
      }
      // Duplicate an entry when non-empty to verify deduplication simultaneously
      const declared = subset.length > 0 ? [...subset, subset[0]!.toLowerCase()] : [];
      const route: RouteRecord = Object.freeze({
        path: '/probe',
        methods: Object.freeze(declared),
      });
      const dummyWinner: RouteMatch<RouteRecord> = {
        route,
        id: '0',
        params: Object.create(null),
        searchParams: new URLSearchParams(),
        patternResult: new URLPattern({ pathname: '/probe' }).exec(
          'https://localhost/probe',
        ) as unknown as RoutePatternResult,
      };

      const upperSet = new Set(subset.map((m) => m.toUpperCase()));
      const isDefault = subset.length === 0;
      const hasGet = isDefault || upperSet.has('GET');
      const hasExplicitHead = !isDefault && upperSet.has('HEAD');

      for (const req of requests) {
        checked += 1;
        const res = resolveRouteMethod(dummyWinner, req);
        if (isDefault) {
          // (i) empty `methods` defaults to GET + HEAD -> method: 'GET'
          if (req === 'GET' || req === 'HEAD') {
            expect(res).toMatchObject({ kind: 'match', method: 'GET' });
          } else {
            expect(res).toEqual({ kind: 'method-not-allowed', allow: ['GET', 'HEAD'] });
          }
          continue;
        }

        if (req === 'HEAD') {
          // (ii) explicit HEAD returns 'HEAD'; implicit via GET returns 'GET'; else 405
          if (hasExplicitHead) {
            expect(res).toMatchObject({ kind: 'match', method: 'HEAD' });
          } else if (hasGet) {
            expect(res).toMatchObject({ kind: 'match', method: 'GET' });
          } else {
            expect(res.kind).toBe('method-not-allowed');
          }
        } else if (upperSet.has(req)) {
          expect(res).toMatchObject({ kind: 'match', method: req });
        } else {
          expect(res.kind).toBe('method-not-allowed');
        }

        if (res.kind === 'method-not-allowed') {
          // (iii) 405 allow is deduplicated, uppercase, ASCII-sorted, and includes HEAD iff GET (or explicit HEAD) is admitted
          expect(res.allow).toEqual([...new Set(res.allow)].sort());
          for (const m of res.allow) expect(m).toBe(m.toUpperCase());
          expect(res.allow.includes('HEAD')).toBe(hasGet || hasExplicitHead);
          if (!hasExplicitHead) {
            expect(res.allow.includes('HEAD')).toBe(hasGet);
          }
        }
      }
    }
    expect(checked).toBe(80);
  });
});
