// Client-router matching: path/query decoding and URLPatternRouter <-> URLPattern parity.

import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import {
  compileRouteMatcher,
  matchRoute,
  type RouteConfig,
} from '../src/internal/router/client-router.ts';
import type { URLPatternConstructor } from '../src/internal/router/url-pattern-router.ts';
import { URLPatternRouter } from '../src/router.ts';
import {
  NativeURLPattern,
  concreteMatch,
  matcherEngines,
  routes,
  semanticRoutes,
  semanticCases,
} from './client-router-testlib.ts';

test('client router keeps decoded path parameters separate from query', () => {
  const match = matchRoute('/items/hello%20world', '?id=query&view=full', routes);
  expect(match?.params.id).toEqual('hello world');
  expect(match?.params.view).toEqual(undefined);
  expect(match?.searchParams.get('view')).toEqual('full');
});

test('client router decodes query components exactly once', () => {
  const cases = [
    ['?value=%25', '%'],
    ['?value=%2525', '%25'],
    ['?value=hello+world', 'hello world'],
    ['?value=%2B', '+'],
  ] as const;
  for (const [search, expected] of cases) {
    expect(matchRoute('/items/id', search, routes)?.searchParams.get('value')).toEqual(expected);
  }
});

test('client router preserves malformed query escapes without aborting matching', () => {
  const match = matchRoute('/items/id', '?bad=%&also=%2&key%=value%', routes);
  expect(match?.searchParams.get('bad')).toEqual('%');
  expect(match?.searchParams.get('also')).toEqual('%2');
  expect(match?.searchParams.get('key%')).toEqual('value%');
});

test('URLPatternRouter and URLPattern engines agree on the semantic corpus', () => {
  const engines = matcherEngines(semanticRoutes);
  const compiled = compileRouteMatcher(semanticRoutes);

  for (const testCase of semanticCases) {
    const results = engines.map(({ name, table }) => ({
      name,
      result: concreteMatch(table.match(testCase.pathname, testCase.search)),
    }));
    const canonical = results[0].result;
    expect(canonical, `${testCase.name}: native expected result`).toEqual(testCase.expected);
    for (const { name, result } of results) {
      expect(result, `${testCase.name}: ${name} differs from native`).toEqual(canonical);
    }

    const publicResult = concreteMatch(
      matchRoute(testCase.pathname, testCase.search, semanticRoutes),
    );
    const compiledResult = concreteMatch(compiled.match(testCase.pathname, testCase.search));
    expect(publicResult, `${testCase.name}: public matchRoute differs`).toEqual(canonical);
    expect(compiledResult, `${testCase.name}: compiled matcher differs`).toEqual(canonical);
  }
});

test('URLPatternRouter preserves the 5,000-route static candidate regression', () => {
  const largeRoutes = Array.from({ length: 5_000 }, (_, index) => ({
    path: `/catalog/${index}/details`,
    tagName: `catalog-${index}`,
  }));
  const table = new URLPatternRouter(largeRoutes, NativeURLPattern);
  const compiled = compileRouteMatcher(largeRoutes);

  const expected = { route: 'catalog-4999', params: {} };
  expect(concreteMatch(table.match('/catalog/4999/details', ''))).toEqual(expected);
  expect(concreteMatch(compiled.match('/catalog/4999/details', ''))).toEqual(expected);
  expect(table.candidateCount('/catalog/4999/details')).toEqual(1);
  expect(compiled.candidateCount('/catalog/4999/details')).toEqual(1);
});

test('URLPatternRouter keeps injected patterns on the public string exec contract', () => {
  class StringPattern {
    readonly #native: URLPattern;
    readonly protocol = '*';
    readonly username = '*';
    readonly password = '*';
    readonly hostname = '*';
    readonly port = '*';
    readonly search = '*';
    readonly hash = '*';

    constructor(init: URLPatternInit) {
      this.#native = new NativeURLPattern(init);
    }

    get pathname(): string {
      return this.#native.pathname;
    }

    exec(input: string, baseURL?: string): URLPatternResult | null {
      expect(typeof input).toBe('string');
      if (new URL(input, baseURL).hostname === 'skip.example') return null;
      const result = this.#native.exec(input, baseURL);
      return result && { ...result, inputs: [...result.inputs, 'injected result'] };
    }
  }

  const table = new URLPatternRouter([{ path: '/exact' }, { path: '/items/:id?' }], StringPattern, {
    basePath: '/api',
    trailingSlash: 'ignore',
  });

  expect(table.match('https://skip.example/api/exact', '')).toBeNull();
  expect(table.match('/api/exact', '?q=1')?.patternResult.inputs.at(-1)).toBe('injected result');
  expect(table.match('/api/items/a%20b/', '')?.params).toEqual({ id: 'a b' });
});

test('URLPatternRouter rejects malformed URLPattern patterns consistently', () => {
  const malformedPatterns = [
    '/foo/:',
    '/foo/bar?',
    '/foo/bar+',
    '/foo/(bar',
    '/foo/?bar',
    '/foo/:name{(?:a}',
  ];
  const constructors: Array<[string, URLPatternConstructor]> = [['native', NativeURLPattern]];

  for (const path of malformedPatterns) {
    for (const [, Pattern] of constructors) {
      assertThrowsIncludes(
        () => new URLPatternRouter([{ path, tagName: 'bad-page' }], Pattern),
        TypeError,
      );
    }
    const routes: RouteConfig[] = [{ path, tagName: 'bad-page' }];
    assertThrowsIncludes(() => compileRouteMatcher(routes), TypeError);
    assertThrowsIncludes(() => matchRoute('/foo/bar', '', routes), TypeError);
  }
});

test('URLPatternRouter classifies methods, HEAD, base paths, and trailing-slash policy', () => {
  type MethodRoute = RouteConfig & { methods: readonly string[] };
  const methodRoutes: MethodRoute[] = [
    { path: '/items/:id', tagName: 'item', methods: ['GET', 'POST'] },
  ];
  const tables = [
    new URLPatternRouter(methodRoutes, NativeURLPattern, {
      basePath: '/api',
      trailingSlash: 'ignore',
    }),
  ];

  const expected = [
    { kind: 'match', route: 'item', params: { id: 'a b' } },
    { kind: 'match', route: 'item', params: { id: 'a b' } },
    { kind: 'match', route: 'item', params: { id: 'a b' } },
    { kind: 'method-not-allowed', allow: ['GET', 'HEAD', 'POST'] },
    { kind: 'not-found' },
  ];
  for (const table of tables) {
    const actual = [
      table.resolve('/api/items/a%20b/', '', 'GET'),
      table.resolve('/api/items/a%20b/', '', 'HEAD'),
      table.resolve('/api/items/a%20b/', '', 'POST'),
      table.resolve('/api/items/a%20b/', '', 'DELETE'),
      table.resolve('/items/a%20b/', '', 'GET'),
    ].map((resolution) =>
      resolution.kind === 'match'
        ? {
            kind: resolution.kind,
            route: resolution.route.tagName,
            params: Object.fromEntries(Object.entries(resolution.params)),
          }
        : resolution,
    );
    expect(actual as unknown).toEqual(expected as unknown);
  }
});

test('static URLPatternRouter lookup preserves URLPattern Unicode normalization', () => {
  const unicodeRoutes: RouteConfig[] = [{ path: '/café', tagName: 'cafe-page' }];
  for (const { table } of matcherEngines(unicodeRoutes)) {
    expect(table.match('/café')?.route.tagName).toEqual('cafe-page');
    expect(table.match('/caf%C3%A9')?.route.tagName).toEqual('cafe-page');
  }
});
