/**
 * URLPattern `//` parity — the polyfill boundary and the router table.
 *
 * Native URLPattern keeps a leading `//` in the pathname: `{ pathname: '//:id' }`
 * matches `https://host//a`, `{ pathname: '*' }` captures `//a` whole,
 * `{ pathname: '/*' }` captures `/a`, and `{ pathname: '/' }` does not match
 * `https://host//a`. urlpattern-polyfill 10.1.0 collapses that input to `/`
 * (or to the tail after a pseudo-host), so the server-only boundary installs
 * `ServerURLPattern` on runtimes without native support. These tests pin the
 * repaired behaviour on both runtimes:
 *
 *   - direct `URLPattern` cases run against the runtime global AND against the
 *     exported `ServerURLPattern`, so the polyfill repair is asserted even on
 *     Node 24 where the global is native;
 *   - the router matrix exercises pathname-only tables (whose `matchPathname`
 *     calls `exec({ pathname })` with a dictionary input) and host-constrained
 *     tables (whose `match` calls `exec(url.href)`), with the polyfill class
 *     installed as the global so Node 24 runs the Node 22 path too;
 *   - every expected value here is native URLPattern behaviour, never the
 *     polyfill's collapsed answer.
 */
import { describe, expect, test } from 'vitest';
import { ServerURLPattern } from '../src/internal/router/url-pattern-init.ts';
import {
  URLPatternRouter,
  type RouteMatch,
  type RouteRecord,
} from '../src/internal/router/url-pattern-router.ts';

type PatternOptions = { ignoreCase?: boolean };
type PatternInitInput = Record<string, string | undefined>;
type ComponentResultLike = {
  readonly input: string;
  readonly groups: Record<string, string | undefined>;
};
type PatternResultLike = {
  readonly inputs: unknown[];
  readonly protocol: ComponentResultLike;
  readonly username: ComponentResultLike;
  readonly password: ComponentResultLike;
  readonly hostname: ComponentResultLike;
  readonly port: ComponentResultLike;
  readonly pathname: ComponentResultLike;
  readonly search: ComponentResultLike;
  readonly hash: ComponentResultLike;
};
type PatternInstance = {
  readonly pathname: string;
  test(input?: string | URL | PatternInitInput, baseURL?: string): boolean;
  exec(input?: string | URL | PatternInitInput, baseURL?: string): PatternResultLike | null;
};
type PatternConstructor = new (
  init?: string | URL | PatternInitInput,
  baseURLOrOptions?: string | PatternOptions,
  options?: PatternOptions,
) => PatternInstance;

const DIRECT_IMPLEMENTATIONS: readonly (readonly [string, () => PatternConstructor])[] = [
  ['global URLPattern', () => globalThis.URLPattern as unknown as PatternConstructor],
  [
    'ServerURLPattern (urlpattern-polyfill)',
    () => ServerURLPattern as unknown as PatternConstructor,
  ],
];

type ExpectedExec = {
  pathnameInput: string;
  groups: Record<string, string | undefined>;
  inputs: readonly unknown[];
  protocol?: string;
  hostname?: string;
  search?: string;
  hash?: string;
};

function expectExec(
  pattern: PatternInstance,
  input: string | URL | PatternInitInput,
  expected: ExpectedExec,
  baseURL?: string,
): void {
  const result = baseURL === undefined ? pattern.exec(input) : pattern.exec(input, baseURL);
  expect(result, 'exec must match').not.toBeNull();
  expect(result?.pathname.input, 'pathname.input').toBe(expected.pathnameInput);
  expect({ ...result?.pathname.groups }, 'pathname.groups').toEqual(expected.groups);
  expect(result?.inputs, 'inputs').toEqual([...expected.inputs]);
  if (expected.protocol !== undefined) expect(result?.protocol.input).toBe(expected.protocol);
  if (expected.hostname !== undefined) expect(result?.hostname.input).toBe(expected.hostname);
  if (expected.search !== undefined) expect(result?.search.input).toBe(expected.search);
  if (expected.hash !== undefined) expect(result?.hash.input).toBe(expected.hash);
}

// ─── Direct URLPattern ──────────────────────────────────────────────────────

type DictionaryCase = {
  pattern: string;
  input: { pathname: string };
  expected: { pathnameInput: string; groups: Record<string, string | undefined> } | null;
};

/** The dictionary shape `@openelement/url-pattern-list` uses in `matchPathname`. */
const DICTIONARY_CASES: readonly DictionaryCase[] = [
  {
    pattern: '//:id',
    input: { pathname: '//a' },
    expected: { pathnameInput: '//a', groups: { id: 'a' } },
  },
  { pattern: '//:id', input: { pathname: '//' }, expected: null },
  { pattern: '//:id', input: { pathname: '//a/b' }, expected: null },
  {
    pattern: '//*',
    input: { pathname: '//a' },
    expected: { pathnameInput: '//a', groups: { 0: 'a' } },
  },
  {
    pattern: '//*',
    input: { pathname: '//a/b' },
    expected: { pathnameInput: '//a/b', groups: { 0: 'a/b' } },
  },
  {
    pattern: '//*',
    input: { pathname: '//' },
    expected: { pathnameInput: '//', groups: { 0: '' } },
  },
  {
    pattern: '//docs/:slug*',
    input: { pathname: '//docs/x/y' },
    expected: { pathnameInput: '//docs/x/y', groups: { slug: 'x/y' } },
  },
  { pattern: '//docs/:slug*', input: { pathname: '//a' }, expected: null },
  {
    pattern: '/*',
    input: { pathname: '//' },
    expected: { pathnameInput: '//', groups: { 0: '/' } },
  },
  {
    pattern: '/*',
    input: { pathname: '//a' },
    expected: { pathnameInput: '//a', groups: { 0: '/a' } },
  },
  {
    pattern: '/*',
    input: { pathname: '//a/b' },
    expected: { pathnameInput: '//a/b', groups: { 0: '/a/b' } },
  },
  { pattern: '/', input: { pathname: '//a' }, expected: null },
  { pattern: '/', input: { pathname: '//' }, expected: null },
  { pattern: '/', input: { pathname: '/' }, expected: { pathnameInput: '/', groups: {} } },
  {
    pattern: '*',
    input: { pathname: '//a' },
    expected: { pathnameInput: '//a', groups: { 0: '//a' } },
  },
  {
    pattern: '*',
    input: { pathname: '//' },
    expected: { pathnameInput: '//', groups: { 0: '//' } },
  },
  { pattern: '//', input: { pathname: '//' }, expected: { pathnameInput: '//', groups: {} } },
  { pattern: '//', input: { pathname: '//a' }, expected: null },
];

type StringCase = {
  pattern: string;
  input: string;
  expected: { pathnameInput: string; groups: Record<string, string | undefined> } | null;
};

const STRING_CASES: readonly StringCase[] = [
  {
    pattern: '//:id',
    input: 'https://host//a',
    expected: { pathnameInput: '//a', groups: { id: 'a' } },
  },
  { pattern: '//:id', input: 'https://host//a/b', expected: null },
  { pattern: '//:id', input: 'https://host//', expected: null },
  {
    pattern: '//*',
    input: 'https://host//a',
    expected: { pathnameInput: '//a', groups: { 0: 'a' } },
  },
  {
    pattern: '//*',
    input: 'https://host//a/b',
    expected: { pathnameInput: '//a/b', groups: { 0: 'a/b' } },
  },
  { pattern: '//*', input: 'https://host//', expected: { pathnameInput: '//', groups: { 0: '' } } },
  {
    pattern: '//*',
    input: 'https://host//a/',
    expected: { pathnameInput: '//a/', groups: { 0: 'a/' } },
  },
  {
    pattern: '//docs/:slug*',
    input: 'https://host//docs/x/y',
    expected: { pathnameInput: '//docs/x/y', groups: { slug: 'x/y' } },
  },
  {
    pattern: '//docs/:slug*',
    input: 'https://host//docs/x',
    expected: { pathnameInput: '//docs/x', groups: { slug: 'x' } },
  },
  { pattern: '//docs/:slug*', input: 'https://host//docs/', expected: null },
  { pattern: '//docs/:slug*', input: 'https://host//a', expected: null },
  {
    pattern: '/*',
    input: 'https://host//a',
    expected: { pathnameInput: '//a', groups: { 0: '/a' } },
  },
  {
    pattern: '/*',
    input: 'https://host//a/b',
    expected: { pathnameInput: '//a/b', groups: { 0: '/a/b' } },
  },
  { pattern: '/*', input: 'https://host//', expected: { pathnameInput: '//', groups: { 0: '/' } } },
  {
    pattern: '/*',
    input: 'https://host//a/',
    expected: { pathnameInput: '//a/', groups: { 0: '/a/' } },
  },
  { pattern: '/*', input: 'https://host/', expected: { pathnameInput: '/', groups: { 0: '' } } },
  {
    pattern: '/*',
    input: 'https://host/other',
    expected: { pathnameInput: '/other', groups: { 0: 'other' } },
  },
  { pattern: '/', input: 'https://host//a', expected: null },
  { pattern: '/', input: 'https://host//', expected: null },
  { pattern: '/', input: 'https://host//a/', expected: null },
  { pattern: '/', input: 'https://host/', expected: { pathnameInput: '/', groups: {} } },
  { pattern: '/', input: 'https://host/other', expected: null },
  {
    pattern: '*',
    input: 'https://host//a',
    expected: { pathnameInput: '//a', groups: { 0: '//a' } },
  },
  {
    pattern: '*',
    input: 'https://host//a/b',
    expected: { pathnameInput: '//a/b', groups: { 0: '//a/b' } },
  },
  { pattern: '*', input: 'https://host//', expected: { pathnameInput: '//', groups: { 0: '//' } } },
  {
    pattern: '*',
    input: 'https://host//a/',
    expected: { pathnameInput: '//a/', groups: { 0: '//a/' } },
  },
  { pattern: '*', input: 'https://host/', expected: { pathnameInput: '/', groups: { 0: '/' } } },
  {
    pattern: '//double',
    input: 'https://host//double',
    expected: { pathnameInput: '//double', groups: {} },
  },
  { pattern: '//double', input: 'https://host//a', expected: null },
  { pattern: '//double', input: 'https://host//double/', expected: null },
];

for (const [implementationName, getConstructor] of DIRECT_IMPLEMENTATIONS) {
  describe(`direct URLPattern // parity — ${implementationName}`, () => {
    test('dictionary inputs (URLPatternList.matchPathname shape) keep verdicts and captures', () => {
      const Ctor = getConstructor();
      for (const testCase of DICTIONARY_CASES) {
        const pattern = new Ctor({ pathname: testCase.pattern });
        const label = `${testCase.pattern} ${JSON.stringify(testCase.input)}`;
        expect(pattern.test(testCase.input), label).toBe(testCase.expected !== null);
        if (testCase.expected === null) {
          expect(pattern.exec(testCase.input), label).toBeNull();
          continue;
        }
        expectExec(pattern, testCase.input, {
          pathnameInput: testCase.expected.pathnameInput,
          groups: testCase.expected.groups,
          inputs: [testCase.input],
        });
      }
    });

    test('string inputs under https://host// keep verdicts, captures and inputs', () => {
      const Ctor = getConstructor();
      for (const testCase of STRING_CASES) {
        const pattern = new Ctor({ pathname: testCase.pattern });
        const label = `${testCase.pattern} ${testCase.input}`;
        expect(pattern.test(testCase.input), label).toBe(testCase.expected !== null);
        if (testCase.expected === null) {
          expect(pattern.exec(testCase.input), label).toBeNull();
          continue;
        }
        expectExec(pattern, testCase.input, {
          pathnameInput: testCase.expected.pathnameInput,
          groups: testCase.expected.groups,
          inputs: [testCase.input],
        });
      }
    });

    test('dictionary inputs keep baseURL, inherited components and other component overrides', () => {
      const Ctor = getConstructor();

      const hostPinned = new Ctor({ pathname: '//:id', hostname: 'shop.example' });
      expect(hostPinned.test({ pathname: '//a', hostname: 'shop.example' })).toBe(true);
      expect(hostPinned.test({ pathname: '//a', hostname: 'other.example' })).toBe(false);
      expectExec(
        hostPinned,
        { pathname: '//a', hostname: 'shop.example' },
        {
          pathnameInput: '//a',
          groups: { id: 'a' },
          inputs: [{ pathname: '//a', hostname: 'shop.example' }],
          hostname: 'shop.example',
        },
      );

      const catchAll = new Ctor({ pathname: '/*' });
      expectExec(
        catchAll,
        { pathname: 'x', baseURL: 'https://host//dir/' },
        {
          pathnameInput: '//dir/x',
          groups: { 0: '/dir/x' },
          inputs: [{ pathname: 'x', baseURL: 'https://host//dir/' }],
          protocol: 'https',
          hostname: 'host',
        },
      );
      expectExec(
        catchAll,
        { baseURL: 'https://host//dir/' },
        {
          pathnameInput: '//dir/',
          groups: { 0: '/dir/' },
          inputs: [{ baseURL: 'https://host//dir/' }],
          protocol: 'https',
          hostname: 'host',
        },
      );
      expectExec(
        catchAll,
        { pathname: '//a', baseURL: 'https://host//dir/' },
        {
          pathnameInput: '//a',
          groups: { 0: '/a' },
          inputs: [{ pathname: '//a', baseURL: 'https://host//dir/' }],
          protocol: 'https',
          hostname: 'host',
        },
      );

      const constrained = new Ctor({
        pathname: '/*',
        protocol: 'https',
        hostname: 'shop.example',
        search: 'x=1',
        hash: 'h',
      });
      expect(
        constrained.test({
          pathname: '//a',
          protocol: 'https',
          hostname: 'shop.example',
          search: 'x=1',
          hash: 'h',
        }),
      ).toBe(true);
      expect(
        constrained.test({
          pathname: '//a',
          protocol: 'https',
          hostname: 'other.example',
          search: 'x=1',
          hash: 'h',
        }),
      ).toBe(false);
      expect(
        constrained.test({
          pathname: '//a',
          protocol: 'http',
          hostname: 'shop.example',
          search: 'x=1',
          hash: 'h',
        }),
      ).toBe(false);
      expect(
        constrained.test({
          pathname: '//a',
          protocol: 'https',
          hostname: 'shop.example',
          search: 'x=2',
          hash: 'h',
        }),
      ).toBe(false);
      expect(
        constrained.test({
          pathname: '//a',
          protocol: 'https',
          hostname: 'shop.example',
          search: 'x=1',
          hash: 'other',
        }),
      ).toBe(false);
    });

    test('string, URL and baseURL pattern initializers preserve every component constraint', () => {
      const Ctor = getConstructor();

      const hostString = new Ctor('https://shop.example/*');
      expect(hostString.test('https://shop.example//a')).toBe(true);
      expect(hostString.test('https://other.example//a')).toBe(false);
      expect(hostString.test('http://shop.example//a')).toBe(false);
      expect(hostString.test('https://shop.example/')).toBe(true);
      expectExec(hostString, 'https://shop.example//a', {
        pathnameInput: '//a',
        groups: { 0: '/a' },
        inputs: ['https://shop.example//a'],
        protocol: 'https',
        hostname: 'shop.example',
      });

      const hashString = new Ctor('https://shop.example/*#h');
      expect(hashString.test('https://shop.example//a#h')).toBe(true);
      expect(hashString.test('https://shop.example//a#other')).toBe(false);
      expect(hashString.test('https://shop.example//a')).toBe(false);
      expectExec(hashString, 'https://shop.example//a#h', {
        pathnameInput: '//a',
        groups: { 0: '/a' },
        inputs: ['https://shop.example//a#h'],
        protocol: 'https',
        hostname: 'shop.example',
        hash: 'h',
      });

      const urlHost = new Ctor(new URL('https://shop.example/*'));
      expect(urlHost.test('https://shop.example//a')).toBe(true);
      expect(urlHost.test('https://other.example//a')).toBe(false);
      expect(urlHost.test('http://shop.example//a')).toBe(false);

      const baseString = new Ctor('/*', 'https://shop.example');
      expect(baseString.test('https://shop.example//a')).toBe(true);
      expect(baseString.test('https://other.example//a')).toBe(false);
      expect(baseString.test('http://shop.example//a')).toBe(false);
      expectExec(baseString, 'https://shop.example//a', {
        pathnameInput: '//a',
        groups: { 0: '/a' },
        inputs: ['https://shop.example//a'],
        protocol: 'https',
        hostname: 'shop.example',
      });

      const urlConstrained = new Ctor(new URL('https://shop.example/*?x=1#h'));
      expect(urlConstrained.test('https://shop.example//a?x=1#h')).toBe(true);
      expect(urlConstrained.test('https://other.example//a?x=1#h')).toBe(false);
      expect(urlConstrained.test('http://shop.example//a?x=1#h')).toBe(false);
      expect(urlConstrained.test('https://shop.example//a?x=2#h')).toBe(false);
      expect(urlConstrained.test('https://shop.example//a?x=1#other')).toBe(false);
      expectExec(urlConstrained, 'https://shop.example//a?x=1#h', {
        pathnameInput: '//a',
        groups: { 0: '/a' },
        inputs: ['https://shop.example//a?x=1#h'],
        protocol: 'https',
        hostname: 'shop.example',
        search: 'x=1',
        hash: 'h',
      });

      const baseObject = new Ctor({ pathname: '//a', baseURL: 'https://shop.example' });
      expect(baseObject.test('https://shop.example//a')).toBe(true);
      expect(baseObject.test('https://other.example//a')).toBe(false);
      expectExec(baseObject, 'https://shop.example//a', {
        pathnameInput: '//a',
        groups: {},
        inputs: ['https://shop.example//a'],
        protocol: 'https',
        hostname: 'shop.example',
      });
    });

    test('ignoreCase survives both constructor option forms and // handling', () => {
      const Ctor = getConstructor();

      const objectOptions = new Ctor({ pathname: '//Products' }, { ignoreCase: true });
      expect(objectOptions.test('https://host//products')).toBe(true);
      expect(objectOptions.test('https://host//Products')).toBe(true);
      expect(objectOptions.test('https://host//other')).toBe(false);

      const catchOptions = new Ctor({ pathname: '/*Products' }, { ignoreCase: true });
      expect(catchOptions.test('https://shop.example//products')).toBe(true);

      const urlOptions = new Ctor(new URL('https://shop.example/*Products'), {
        ignoreCase: true,
      });
      expect(urlOptions.test('https://shop.example//products')).toBe(true);

      const stringOptions = new Ctor('/*Products', 'https://shop.example', { ignoreCase: true });
      expect(stringOptions.test('https://shop.example//products')).toBe(true);
      expect(stringOptions.test('https://shop.example//other')).toBe(false);
      expect(stringOptions.test('https://other.example//products')).toBe(false);

      const singleSlash = new Ctor('/Products', 'https://host', { ignoreCase: true });
      expect(singleSlash.test('https://host/products')).toBe(true);
      expect(singleSlash.test('https://host//products')).toBe(false);

      const sensitive = new Ctor({ pathname: '//Products' });
      expect(sensitive.test('https://host//products')).toBe(false);
      expect(sensitive.test('https://host//Products')).toBe(true);
    });

    test('* matches // pathnames whole and preserves its capture group', () => {
      const Ctor = getConstructor();
      const any = new Ctor({ pathname: '*' });
      for (const input of [
        'https://host//a',
        'https://host//a/b',
        'https://host//',
        'https://host//a/',
        'https://host/',
      ]) {
        const pathname = new URL(input).pathname;
        expect(any.test(input), input).toBe(true);
        expectExec(any, input, {
          pathnameInput: pathname,
          groups: { 0: pathname },
          inputs: [input],
        });
      }
      expectExec(
        any,
        { pathname: '//a' },
        {
          pathnameInput: '//a',
          groups: { 0: '//a' },
          inputs: [{ pathname: '//a' }],
        },
      );
      expectExec(
        any,
        { pathname: '//' },
        {
          pathnameInput: '//',
          groups: { 0: '//' },
          inputs: [{ pathname: '//' }],
        },
      );
    });

    test('pattern shape beyond / and * keeps // capture groups and verdicts', () => {
      const Ctor = getConstructor();
      const named = new Ctor({ pathname: ':rest(.*)' });
      expectExec(named, 'https://host//a', {
        pathnameInput: '//a',
        groups: { rest: '//a' },
        inputs: ['https://host//a'],
      });
      expectExec(named, 'https://host//', {
        pathnameInput: '//',
        groups: { rest: '//' },
        inputs: ['https://host//'],
      });
      expect(named.test('https://host//')).toBe(true);
      expectExec(
        named,
        { pathname: '//a/b' },
        {
          pathnameInput: '//a/b',
          groups: { rest: '//a/b' },
          inputs: [{ pathname: '//a/b' }],
        },
      );

      // Alternation at the start must not let the polyfill collapse the input
      // or mis-match a longer pathname.
      const alternation = new Ctor({ pathname: '(//a|/b)' });
      expect(alternation.test('https://host//a')).toBe(true);
      expect(alternation.test('https://host//a/b')).toBe(false);
      expectExec(
        alternation,
        { pathname: '//a' },
        {
          pathnameInput: '//a',
          groups: { 0: '//a' },
          inputs: [{ pathname: '//a' }],
        },
      );

      // A leading optional group captures the whole // pathname, not `/`.
      const optional = new Ctor({ pathname: '{*}?' });
      expectExec(optional, 'https://host//a', {
        pathnameInput: '//a',
        groups: { 0: '//a' },
        inputs: ['https://host//a'],
      });

      // Non-special URL schemes keep their own pathname canonicalization.
      const dataUrl = new Ctor({ pathname: ':rest(.*)', protocol: 'data' });
      expect(dataUrl.test('data://x//y')).toBe(true);
      expectExec(dataUrl, 'data://x//y', {
        pathnameInput: '//y',
        groups: { rest: '//y' },
        inputs: ['data://x//y'],
      });
    });

    test('exec keeps baseURL inputs and aligns URL-object inputs with native', () => {
      const Ctor = getConstructor();

      const catchAll = new Ctor({ pathname: '/*' });
      expectExec(
        catchAll,
        'products',
        {
          pathnameInput: '//dir/products',
          groups: { 0: '/dir/products' },
          inputs: ['products', 'https://host//dir/'],
        },
        'https://host//dir/',
      );
      expectExec(catchAll, 'https://host//a', {
        pathnameInput: '//a',
        groups: { 0: '/a' },
        inputs: ['https://host//a'],
      });

      const doubleWild = new Ctor({ pathname: '//*' });
      expectExec(
        doubleWild,
        'products',
        {
          pathnameInput: '//dir/products',
          groups: { 0: 'dir/products' },
          inputs: ['products', 'https://host//dir/'],
        },
        'https://host//dir/',
      );

      const doubleLiteral = new Ctor({ pathname: '//products' });
      expectExec(doubleLiteral, new URL('https://host//products'), {
        pathnameInput: '//products',
        groups: {},
        inputs: [
          {
            protocol: 'https:',
            username: '',
            password: '',
            hostname: 'host',
            port: '',
            pathname: '//products',
            search: '',
            hash: '',
          },
        ],
      });

      const catchUrl = new Ctor({ pathname: '/*' });
      const fullUrl = new URL('https://u:p@host:8080//a/b?q=1#frag');
      expectExec(catchUrl, fullUrl, {
        pathnameInput: '//a/b',
        groups: { 0: '/a/b' },
        inputs: [
          {
            protocol: 'https:',
            username: 'u',
            password: 'p',
            hostname: 'host',
            port: '8080',
            pathname: '//a/b',
            search: '?q=1',
            hash: '#frag',
          },
        ],
        protocol: 'https',
        hostname: 'host',
        search: 'q=1',
        hash: 'frag',
      });

      // Object inputs outside the // sentinel path still normalize to the
      // native URLPatternInit snapshot shape and order.
      const single = new Ctor({ pathname: '/a' });
      expectExec(single, new URL('https://host/a'), {
        pathnameInput: '/a',
        groups: {},
        inputs: [
          {
            protocol: 'https:',
            username: '',
            password: '',
            hostname: 'host',
            port: '',
            pathname: '/a',
            search: '',
            hash: '',
          },
        ],
      });
      expectExec(
        single,
        { pathname: '/a', hostname: 'host' },
        {
          pathnameInput: '/a',
          groups: {},
          inputs: [{ hostname: 'host', pathname: '/a' }],
        },
      );
    });
  });
}

// ─── URLPatternRouter ───────────────────────────────────────────────────────

type RouteHit = {
  params: Record<string, string>;
  groups: Record<string, string | undefined>;
};
type RouterRouteCase = {
  path: string;
  id: string;
  hits: Readonly<Record<string, RouteHit>>;
};

const ROUTER_PATHNAMES = ['//a', '//a/b', '//', '//double', '//docs/x', '//docs/x/y', '/'] as const;

const ROUTER_ROUTE_CASES: readonly RouterRouteCase[] = [
  {
    path: '//:id',
    id: 'double-param',
    hits: {
      '//a': { params: { id: 'a' }, groups: { id: 'a' } },
      '//double': { params: { id: 'double' }, groups: { id: 'double' } },
    },
  },
  {
    path: '//*',
    id: 'double-wild',
    hits: {
      '//a': { params: {}, groups: { 0: 'a' } },
      '//a/b': { params: {}, groups: { 0: 'a/b' } },
      '//': { params: {}, groups: { 0: '' } },
      '//double': { params: {}, groups: { 0: 'double' } },
      '//docs/x': { params: {}, groups: { 0: 'docs/x' } },
      '//docs/x/y': { params: {}, groups: { 0: 'docs/x/y' } },
    },
  },
  {
    path: '//docs/:slug*',
    id: 'docs',
    hits: {
      '//docs/x': { params: { slug: 'x' }, groups: { slug: 'x' } },
      '//docs/x/y': { params: { slug: 'x/y' }, groups: { slug: 'x/y' } },
    },
  },
  {
    path: '/*',
    id: 'catch-all',
    hits: {
      '//a': { params: {}, groups: { 0: '/a' } },
      '//a/b': { params: {}, groups: { 0: '/a/b' } },
      '//': { params: {}, groups: { 0: '/' } },
      '//double': { params: {}, groups: { 0: '/double' } },
      '//docs/x': { params: {}, groups: { 0: '/docs/x' } },
      '//docs/x/y': { params: {}, groups: { 0: '/docs/x/y' } },
      '/': { params: {}, groups: { 0: '' } },
    },
  },
  {
    path: '//double',
    id: 'double-literal',
    hits: {
      '//double': { params: {}, groups: {} },
    },
  },
  {
    path: '*',
    id: 'any',
    hits: {
      '//a': { params: {}, groups: { 0: '//a' } },
      '//a/b': { params: {}, groups: { 0: '//a/b' } },
      '//': { params: {}, groups: { 0: '//' } },
      '//double': { params: {}, groups: { 0: '//double' } },
      '//docs/x': { params: {}, groups: { 0: '//docs/x' } },
      '//docs/x/y': { params: {}, groups: { 0: '//docs/x/y' } },
      '/': { params: {}, groups: { 0: '/' } },
    },
  },
  {
    path: '/',
    id: 'root',
    hits: {
      '/': { params: {}, groups: {} },
    },
  },
];

const ORDERED_ROUTES = [
  { path: '//docs/:slug*', id: 'docs' },
  { path: '//double', id: 'double' },
  { path: '//:id', id: 'double-param' },
  { path: '//*', id: 'double-wild' },
  { path: '/*', id: 'catch-all' },
  { path: '*', id: 'any' },
] as const;

const ORDERED_HITS: readonly { input: string; id: string; params: Record<string, string> }[] = [
  { input: 'https://host//docs/x/y', id: 'docs', params: { slug: 'x/y' } },
  { input: 'https://host//docs/x', id: 'docs', params: { slug: 'x' } },
  { input: 'https://host//double', id: 'double', params: {} },
  { input: 'https://host//a', id: 'double-param', params: { id: 'a' } },
  { input: 'https://host//a/b', id: 'double-wild', params: {} },
  { input: 'https://host//', id: 'double-wild', params: {} },
  { input: 'https://host/', id: 'catch-all', params: {} },
  { input: 'https://host/other', id: 'catch-all', params: {} },
];

function expectRouterHit<T extends RouteRecord>(
  match: RouteMatch<T> | null,
  expected: RouteHit | undefined,
  routeId: string,
  pathname: string,
  inputs: readonly unknown[],
  label: string,
): void {
  if (expected === undefined) {
    expect(match, label).toBeNull();
    return;
  }
  expect(match, label).not.toBeNull();
  expect(match?.id, `${label} id`).toBe(routeId);
  expect(Object.fromEntries(Object.entries(match?.params ?? {})), `${label} params`).toEqual(
    expected.params,
  );
  expect(match?.patternResult.pathname.input, `${label} pathname.input`).toBe(pathname);
  expect({ ...match?.patternResult.pathname.groups }, `${label} groups`).toEqual(expected.groups);
  expect(match?.patternResult.inputs, `${label} inputs`).toEqual([...inputs]);
}

/**
 * The full router matrix, run once against the runtime global and once with
 * `ServerURLPattern` installed as the global. On Node 22 the runtime global is
 * already the polyfill boundary; on Node 24 the second run forces that path.
 */
function verifyRouterMatrix(): void {
  for (const routeCase of ROUTER_ROUTE_CASES) {
    const pathnameOnly = new URLPatternRouter([{ path: routeCase.path, id: routeCase.id }]);
    const hostConstrained = new URLPatternRouter([
      { path: routeCase.path, id: routeCase.id, pattern: { hostname: 'host' } },
    ]);

    for (const pathname of ROUTER_PATHNAMES) {
      const expected = Object.hasOwn(routeCase.hits, pathname)
        ? routeCase.hits[pathname]
        : undefined;
      const href = `https://host${pathname}`;
      const label = `${routeCase.path} ← ${pathname}`;

      expectRouterHit(
        pathnameOnly.match(href),
        expected,
        routeCase.id,
        pathname,
        [href],
        `pathname-only string ${label}`,
      );
      expectRouterHit(
        pathnameOnly.match(new URL(href)),
        expected,
        routeCase.id,
        pathname,
        [href],
        `pathname-only URL ${label}`,
      );
      expectRouterHit(
        pathnameOnly.match(pathname),
        expected,
        routeCase.id,
        pathname,
        [`https://localhost${pathname}`],
        `pathname-only pathname ${label}`,
      );

      expectRouterHit(
        hostConstrained.match(href),
        expected,
        routeCase.id,
        pathname,
        [href],
        `host-constrained string ${label}`,
      );
      expectRouterHit(
        hostConstrained.match(new URL(href)),
        expected,
        routeCase.id,
        pathname,
        [href],
        `host-constrained URL ${label}`,
      );
      expect(
        hostConstrained.match(`https://other${pathname}`),
        `host-constrained other ${label}`,
      ).toBeNull();
      expect(hostConstrained.match(pathname), `host-constrained pathname-only ${label}`).toBeNull();
    }
  }

  const orderedPathnameOnly = new URLPatternRouter(ORDERED_ROUTES.map((route) => ({ ...route })));
  const orderedHostConstrained = new URLPatternRouter(
    ORDERED_ROUTES.map((route) => ({
      ...route,
      pattern: { hostname: 'host' },
    })),
  );
  for (const { input, id, params } of ORDERED_HITS) {
    for (const [tableName, table] of [
      ['made of pathname-only routes', orderedPathnameOnly],
      ['made of host-constrained routes', orderedHostConstrained],
    ] as const) {
      const match = table.match(input);
      expect(match, `${tableName}: ${input}`).not.toBeNull();
      expect(match?.id, `${tableName}: ${input} id`).toBe(id);
      expect(
        Object.fromEntries(Object.entries(match?.params ?? {})),
        `${tableName}: ${input} params`,
      ).toEqual(params);
    }
    expect(
      orderedHostConstrained.match(input.replace('https://host', 'https://other')),
      `host-constrained other host: ${input}`,
    ).toBeNull();
  }
}

/** Make one constructor the runtime global for the duration of `run`. */
function withGlobalURLPattern<T>(pattern: unknown, run: () => T): T {
  const original = globalThis.URLPattern;
  (globalThis as unknown as { URLPattern: unknown }).URLPattern = pattern;
  try {
    return run();
  } finally {
    (globalThis as unknown as { URLPattern: unknown }).URLPattern = original;
  }
}

describe('URLPatternRouter // route matrix', () => {
  test('pathname-only and host-constrained tables both follow native // verdicts', () => {
    verifyRouterMatrix();
  });

  test('the matrix holds with ServerURLPattern installed as the global (Node 22 polyfill path)', () => {
    withGlobalURLPattern(ServerURLPattern, verifyRouterMatrix);
  });
});
