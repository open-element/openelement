/**
 * URLPatternRouter — the single pure routing core shared by browser and server.
 *
 * The project goal is one URLPattern-based routing core that both the browser
 * and the server can load, with `RouteTable` reduced to a thin compatibility
 * layer over it. This suite is the contract for that core, and it is written
 * in consumer form: everything is read through the PUBLIC `./router` entry
 * (`packages/router/src/router.ts`, the `"./router"` export in package.json),
 * never through `src/internal/router/route-table.ts`.
 *
 * Four things are pinned:
 *
 *   1. Existence + shape — `URLPatternRouter` is exported from the public
 *      entry and answers the same three operations the current core answers:
 *      `match(input, search?)`, `resolve(input, search?, method?)` and
 *      `candidateCount(input)`.
 *   2. Purity — the public entry and every module it reaches by relative
 *      import must not pull in `node:*`, `hono`, `@hono/*` or any other
 *      Node-only builtin. This is a structural guard over module SOURCE; the
 *      behavioural assertions below are what actually pin the semantics.
 *   3. Parity — `RouteTable` keeps its public API and, across a
 *      route × input × method matrix, produces results IDENTICAL to
 *      `URLPatternRouter` on observable values only (route id, params,
 *      searchParams, resolution kind, resolved method, allow list).
 *   4. Semantics — the matching rules that exist today must not move:
 *      static paths, `:param`, the Hono `:name{regex}` dialect, non-pathname
 *      `pattern` components, `basePath`, `trailingSlash: 'ignore'`, duplicate
 *      identity rejection, `pattern.pathname` rejection, method policy
 *      (implicit HEAD from GET, the 405 `allow` list), the `//a`
 *      pathname-vs-URL-reference rule, and `params` excluding numeric group
 *      names plus `__proto__` / `prototype` / `constructor`.
 *
 * The `RouteTable`-only block is deliberately separate from the core block:
 * it must stay green on its own, which proves every expectation below is the
 * behaviour the package already has rather than an invented one.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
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
const Compat = entry.RouteTable as RouterCtor;
const Core = entry.URLPatternRouter as RouterCtor | undefined;

/** Fail loudly and legibly when the pure core is missing from the public entry. */
function requireCore(): RouterCtor {
  if (typeof Core !== 'function') {
    throw new Error(
      'URLPatternRouter is not exported from the public ./router entry (packages/router/src/router.ts)',
    );
  }
  return Core;
}

const NativePattern = globalThis.URLPattern as unknown as PatternCtor;

// ─── Observable-result snapshots (never emitted text) ──────────────────────

function paramEntries(params: Record<string, string> | undefined): Array<[string, string]> {
  return Object.entries(params ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function searchEntries(searchParams: URLSearchParams | undefined): Array<[string, string]> {
  return [...(searchParams ?? new URLSearchParams()).entries()];
}

function snapshotMatch(match: MatchLike | null) {
  if (!match) return null;
  return {
    id: match.id,
    routePath: match.route?.path ?? null,
    params: paramEntries(match.params),
    searchParams: searchEntries(match.searchParams),
  };
}

function snapshotResolution(resolution: ResolutionLike) {
  if (resolution.kind === 'not-found') return { kind: 'not-found' as const };
  if (resolution.kind === 'method-not-allowed') {
    return { kind: resolution.kind, allow: [...resolution.allow] };
  }
  return {
    kind: resolution.kind,
    method: resolution.method,
    ...snapshotMatch(resolution),
  };
}

// ─── Purity guard: module source, walked from the public entry ─────────────

const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const ENTRY = new URL('../src/router.ts', import.meta.url);

const NODE_BUILTINS = new Set([
  'assert',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'os',
  'path',
  'path/posix',
  'path/win32',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'repl',
  'stream',
  'stream/consumers',
  'stream/promises',
  'stream/web',
  'string_decoder',
  'sys',
  'timers',
  'timers/promises',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
]);

function isNodeOrHonoSpecifier(specifier: string): boolean {
  if (specifier.startsWith('node:')) return true;
  if (specifier === 'hono' || specifier.startsWith('hono/')) return true;
  if (specifier.startsWith('@hono/')) return true;
  return NODE_BUILTINS.has(specifier);
}

/** Comment stripping keeps the specifier scan from reading prose as an import. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

function importSpecifiers(source: string): string[] {
  const text = stripComments(source);
  const found = new Set<string>();
  const patterns = [
    /(?:^|[\s;}])(?:import|export)\s[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /(?:^|[\s;}])import\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
}

async function readModule(file: URL): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** Every module the public entry reaches through relative (in-package) imports. */
async function entryClosure(entryFile: URL): Promise<Map<string, string>> {
  const modules = new Map<string, string>();
  const queue: URL[] = [entryFile];
  while (queue.length > 0) {
    const file = queue.shift() as URL;
    if (modules.has(file.href)) continue;
    const source = await readModule(file);
    if (source === null) continue;
    modules.set(file.href, source);
    for (const specifier of importSpecifiers(source)) {
      if (!specifier.startsWith('.')) continue;
      queue.push(new URL(specifier, file));
    }
  }
  return modules;
}

function relativeLabel(href: string): string {
  return fileURLToPath(href).replace(SRC_DIR, 'src/');
}

function declaresExport(source: string, name: string): boolean {
  return (
    new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|var|class)\\s+${name}\\b`).test(
      source,
    ) || new RegExp(`export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`).test(source)
  );
}

// ─── The route × input × method matrix ─────────────────────────────────────

const ORIGIN = 'https://shop.example';

const ROUTE_SETS: Array<{ name: string; routes: RouteRec[]; options?: RouteOptions }> = [
  {
    name: 'static',
    routes: [
      { path: '/', id: 'root' },
      { path: '/about', id: 'about' },
    ],
  },
  { name: 'param', routes: [{ path: '/items/:id', id: 'item' }] },
  { name: 'hono-regex-dialect', routes: [{ path: '/n/:num{\\d+}', id: 'num' }] },
  {
    name: 'non-pathname-pattern',
    routes: [
      {
        path: '/items/:id',
        id: 'secure',
        pattern: { hostname: 'shop.example', protocol: 'https' },
      },
    ],
  },
  {
    name: 'numeric-and-unsafe-groups',
    routes: [
      { path: '/w/*', id: 'wild' },
      { path: '/mix/:id/*', id: 'mix' },
      { path: '/g/:__proto__', id: 'proto' },
      { path: '/c/:constructor', id: 'ctor' },
      { path: '/p/:prototype', id: 'pro' },
    ],
  },
  {
    name: 'double-slash',
    routes: [
      { path: '//a', id: 'double' },
      { path: '/', id: 'root' },
    ],
  },
  {
    name: 'base-path',
    routes: [
      { path: '/', id: 'root' },
      { path: '/items/:id', id: 'item' },
    ],
    options: { basePath: '/app' },
  },
  {
    name: 'trailing-slash-ignore',
    routes: [{ path: '/trailing/', id: 'tr' }],
    options: { trailingSlash: 'ignore' },
  },
  { name: 'trailing-slash-strict', routes: [{ path: '/trailing/', id: 'tr' }] },
  {
    name: 'methods',
    routes: [
      { path: '/m', id: 'm', methods: ['GET'] },
      { path: '/p', id: 'p', methods: ['POST'] },
      { path: '/a', id: 'a', methods: ['GET', 'POST'] },
      { path: '/h', id: 'h', methods: ['GET', 'HEAD'] },
      { path: '/lower', id: 'lower', methods: ['get'] },
    ],
  },
];

const INPUTS: Array<[string, string | URL, string]> = [
  ['pathname-root', '/', ''],
  ['pathname-about', '/about', ''],
  ['pathname-item', '/items/a%2Fb', '?id=query&view=&view=full'],
  ['pathname-item-encoded', '/items/hello%20world', ''],
  ['pathname-item-inline-query', '/items/7?q=1#top', ''],
  ['pathname-num', '/n/42', ''],
  ['pathname-num-bad', '/n/abc', ''],
  ['pathname-wild', '/w/a/b', ''],
  ['pathname-mix', '/mix/7/x/y', ''],
  ['pathname-proto', '/g/x', ''],
  ['pathname-ctor', '/c/y', ''],
  ['pathname-prototype', '/p/z', ''],
  ['pathname-double', '//a', '?q=1'],
  ['pathname-double-slash-tail', '//a/', ''],
  ['pathname-double-other', '//b', ''],
  ['pathname-single-a', '/a', ''],
  ['pathname-trailing', '/trailing/', ''],
  ['pathname-trailing-bare', '/trailing', ''],
  ['pathname-app', '/app', ''],
  ['pathname-app-slash', '/app/', ''],
  ['pathname-app-items', '/app/items/3', ''],
  ['pathname-other', '/other', ''],
  ['pathname-m', '/m', ''],
  ['pathname-p', '/p', ''],
  ['pathname-a', '/a', ''],
  ['pathname-h', '/h', ''],
  ['pathname-lower', '/lower', ''],
  ['url-shop-double', new URL(`${ORIGIN}//a?q=1`), ''],
  ['url-shop-items', new URL(`${ORIGIN}/items/7`), ''],
  ['url-shop-about', new URL(`${ORIGIN}/about`), ''],
  ['url-other-items', new URL('https://other.example/items/7'), ''],
  ['string-absolute-url', `${ORIGIN}/items/7`, ''],
  ['string-absolute-url-other-host', 'https://other.example/items/7', ''],
];

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'get', 'head', 'post'];

/** An injectable Pattern that records construction, to pin the `Pattern` parameter. */
class CountingPattern implements PatternLike {
  static constructions: string[] = [];
  readonly #inner: PatternLike;
  readonly pathname: string;

  constructor(init: PatternInit) {
    this.#inner = new NativePattern(init);
    this.pathname = init.pathname;
    CountingPattern.constructions.push(init.pathname);
  }

  exec(input: string, baseURL?: string): PatternResultLike | null {
    return this.#inner.exec(input, baseURL);
  }
}

// ═══ 1. Existence + shape ═════════════════════════════════════════════════

test('URLPatternRouter is exported from the public ./router entry as a constructor', () => {
  expect(
    typeof entry.URLPatternRouter,
    'URLPatternRouter must be exported from the public ./router entry',
  ).toBe('function');
});

test('URLPatternRouter is constructible from a route list and answers the three operations', () => {
  const Router = requireCore();
  const core = new Router([{ path: '/about', id: 'about' }]);

  expect(typeof core.match).toEqual('function');
  expect(typeof core.resolve).toEqual('function');
  expect(typeof core.candidateCount).toEqual('function');

  expect(snapshotMatch(core.match('/about'))).toEqual({
    id: 'about',
    routePath: '/about',
    params: [],
    searchParams: [],
  });
  expect(snapshotResolution(core.resolve('/about', '', 'GET'))).toEqual({
    kind: 'match',
    method: 'GET',
    id: 'about',
    routePath: '/about',
    params: [],
    searchParams: [],
  });
  expect(typeof core.candidateCount('/about')).toEqual('number');
  expect(core.match('/nope')).toEqual(null);
  expect(core.resolve('/nope', '', 'GET').kind).toEqual('not-found');
});

test('URLPatternRouter takes the same (routes, Pattern?, options?) shape as RouteTable', () => {
  const Router = requireCore();
  const routes: RouteRec[] = [
    { path: '/a', id: 'a' },
    { path: '/b/:x', id: 'b' },
  ];

  CountingPattern.constructions = [];
  const compat = new Compat(routes, CountingPattern, {});
  const compatConstructions = [...CountingPattern.constructions];

  CountingPattern.constructions = [];
  const core = new Router(routes, CountingPattern, {});
  expect([...CountingPattern.constructions]).toEqual(compatConstructions);
  expect([...CountingPattern.constructions]).toEqual(['/a', '/b/:x']);

  expect(snapshotMatch(core.match('/b/1'))).toEqual(snapshotMatch(compat.match('/b/1')));
});

// ═══ 2. Purity — browser-shareable module source ══════════════════════════

test('the public ./router entry closure imports no node:, hono, @hono/* or Node-only module', async () => {
  const modules = await entryClosure(ENTRY);
  expect(modules.size, 'closure of packages/router/src/router.ts').toBeGreaterThan(0);

  const offenders: string[] = [];
  for (const [href, source] of modules) {
    for (const specifier of importSpecifiers(source)) {
      if (isNodeOrHonoSpecifier(specifier)) offenders.push(`${relativeLabel(href)} → ${specifier}`);
    }
  }
  expect(offenders).toEqual([]);
});

test('the pure routing core URLPatternRouter is declared inside the public entry closure', async () => {
  const modules = await entryClosure(ENTRY);
  const declarers = [...modules.entries()]
    .filter(([, source]) => declaresExport(source, 'URLPatternRouter'))
    .map(([href]) => relativeLabel(href));
  expect(
    declarers.length,
    `no module reachable from the public ./router entry exports URLPatternRouter (scanned: ${[
      ...modules.keys(),
    ]
      .map(relativeLabel)
      .join(', ')})`,
  ).toBeGreaterThan(0);

  // The declaring module must itself stay browser-shareable.
  const offenders: string[] = [];
  for (const [href, source] of modules) {
    if (!declarers.includes(relativeLabel(href))) continue;
    for (const specifier of importSpecifiers(source)) {
      if (isNodeOrHonoSpecifier(specifier)) offenders.push(`${relativeLabel(href)} → ${specifier}`);
    }
  }
  expect(offenders).toEqual([]);
});

test('the public entry closure still exports the parseInputUrl / resolveRouteMethod helpers', async () => {
  const modules = await entryClosure(ENTRY);
  const sources = [...modules.values()];
  expect(
    sources.some((source) => declaresExport(source, 'parseInputUrl')),
    'parseInputUrl is exported by a module the public ./router entry reaches',
  ).toEqual(true);
  expect(
    sources.some((source) => declaresExport(source, 'resolveRouteMethod')),
    'resolveRouteMethod is exported by a module the public ./router entry reaches',
  ).toEqual(true);
});

// ═══ 3. Parity — RouteTable stays a thin layer over the same verdicts ══════

test('RouteTable remains exported from the public ./router entry with its compat surface', () => {
  expect(typeof entry.RouteTable).toEqual('function');
  expect(typeof entry.normalizeRoutePatternForURLPattern).toEqual('function');

  const table = new Compat([{ path: '/about', id: 'about' }]);
  expect(typeof table.match).toEqual('function');
  expect(typeof table.resolve).toEqual('function');
  expect(typeof table.candidateCount).toEqual('function');
  expect(table.match('/about')?.id).toEqual('about');
});

test('RouteTable and URLPatternRouter answer identically across the route × input × method matrix', () => {
  const Router = requireCore();

  for (const set of ROUTE_SETS) {
    const options = set.options ?? {};
    const compat = new Compat(set.routes, NativePattern, options);
    const core = new Router(set.routes, NativePattern, options);

    for (const [label, input, search] of INPUTS) {
      const where = `${set.name} / ${label}`;
      expect(snapshotMatch(core.match(input, search)), `match ${where}`).toEqual(
        snapshotMatch(compat.match(input, search)),
      );
      expect(core.candidateCount(input), `candidateCount ${where}`).toEqual(
        compat.candidateCount(input),
      );
      for (const method of METHODS) {
        expect(
          snapshotResolution(core.resolve(input, search, method)),
          `resolve ${where} [${method}]`,
        ).toEqual(snapshotResolution(compat.resolve(input, search, method)));
      }
    }
  }
});

test('RouteTable and URLPatternRouter reject the same construction errors', () => {
  const Router = requireCore();

  expect(
    () =>
      new Router([
        { path: '/a', id: 'x' },
        { path: '/b', id: 'x' },
      ]),
  ).toThrow(TypeError);
  expect(
    () =>
      new Router([
        { path: '/a', id: 'x' },
        { path: '/b', id: 'x' },
      ]),
  ).toThrow(/Duplicate route identity/);

  const pathnameOwning = [
    { path: '/u/:id', pattern: { pathname: '/p/:slug', hostname: 'e.com' } },
  ] as unknown as RouteRec[];
  expect(() => new Router(pathnameOwning)).toThrow(TypeError);
  expect(() => new Router(pathnameOwning)).toThrow(/only pathname truth/);
});

// ═══ 4. Semantics — RouteTable's own behaviour must not move (green today) ═

test('static paths and :param segments match as they do today', () => {
  const table = new Compat([
    { path: '/', id: 'root' },
    { path: '/about', id: 'about' },
    { path: '/items/:id', id: 'item' },
  ]);
  expect(table.match('/')?.id).toEqual('root');
  expect(table.match('/about')?.id).toEqual('about');
  expect(paramEntries(table.match('/items/a%2Fb')?.params)).toEqual([['id', 'a/b']]);
  expect(table.match('/missing')).toEqual(null);
});

test('the Hono :name{regex} dialect still matches and still rejects', () => {
  const table = new Compat([{ path: '/n/:num{\\d+}', id: 'num' }]);
  expect(paramEntries(table.match('/n/42')?.params)).toEqual([['num', '42']]);
  expect(table.match('/n/abc')).toEqual(null);
});

test('a non-pathname pattern component still gates the match', () => {
  const table = new Compat([
    {
      path: '/items/:id',
      id: 'secure',
      pattern: { hostname: 'shop.example', protocol: 'https' },
    },
  ]);
  expect(table.match(new URL(`${ORIGIN}/items/7`))?.id).toEqual('secure');
  expect(paramEntries(table.match(new URL(`${ORIGIN}/items/7`))?.params)).toEqual([['id', '7']]);
  expect(table.match(new URL('https://other.example/items/7'))).toEqual(null);
  expect(table.match('/items/7')).toEqual(null);
});

test('basePath still mounts prefix-free routes under the prefix', () => {
  const table = new Compat(
    [
      { path: '/', id: 'root' },
      { path: '/items/:id', id: 'item' },
    ],
    NativePattern,
    { basePath: '/app' },
  );
  expect(table.match('/app')?.id).toEqual('root');
  expect(table.match('/app/items/3')?.id).toEqual('item');
  expect(table.match('/other')).toEqual(null);
});

test("trailingSlash: 'ignore' still matches both spellings; strict still matches one", () => {
  const ignore = new Compat([{ path: '/trailing/', id: 'tr' }], NativePattern, {
    trailingSlash: 'ignore',
  });
  expect(ignore.match('/trailing/')?.id).toEqual('tr');
  expect(ignore.match('/trailing')?.id).toEqual('tr');

  const strict = new Compat([{ path: '/trailing/', id: 'tr' }]);
  expect(strict.match('/trailing/')?.id).toEqual('tr');
  expect(strict.match('/trailing')).toEqual(null);
});

test('duplicate route identity is still a TypeError; positional identities never collide', () => {
  expect(
    () =>
      new Compat([
        { path: '/a', id: 'x' },
        { path: '/b', id: 'x' },
      ]),
  ).toThrow(TypeError);
  expect(
    () =>
      new Compat([
        { path: '/a', id: 'x' },
        { path: '/b', id: 'x' },
      ]),
  ).toThrow(/Duplicate route identity/);
  expect(new Compat([{ path: '/a' }, { path: '/a' }]).match('/a')?.id).toEqual('0');
});

test('pattern.pathname is still rejected as a second pathname owner', () => {
  const pathnameOwning = [
    { path: '/u/:id', pattern: { pathname: '/p/:slug', hostname: 'e.com' } },
  ] as unknown as RouteRec[];
  expect(() => new Compat(pathnameOwning)).toThrow(TypeError);
  expect(() => new Compat(pathnameOwning)).toThrow(/only pathname truth/);
});

test('method policy still resolves implicit HEAD from GET and still answers 405 with allow', () => {
  const table = new Compat([
    { path: '/m', id: 'm', methods: ['GET'] },
    { path: '/p', id: 'p', methods: ['POST'] },
    { path: '/h', id: 'h', methods: ['GET', 'HEAD'] },
  ]);

  const get = table.resolve('/m', '', 'GET');
  expect(get.kind).toEqual('match');
  expect(get.kind === 'match' ? get.method : null).toEqual('GET');

  const implicitHead = table.resolve('/m', '', 'HEAD');
  expect(implicitHead.kind).toEqual('match');
  expect(implicitHead.kind === 'match' ? implicitHead.method : null).toEqual('GET');

  const post = table.resolve('/m', '', 'POST');
  expect(post.kind).toEqual('method-not-allowed');
  expect(post.kind === 'method-not-allowed' ? post.allow : null).toEqual(['GET', 'HEAD']);

  const explicitHead = table.resolve('/h', '', 'HEAD');
  expect(explicitHead.kind === 'match' ? explicitHead.method : null).toEqual('HEAD');

  const postOnly = table.resolve('/p', '', 'GET');
  expect(postOnly.kind).toEqual('method-not-allowed');
  expect(postOnly.kind === 'method-not-allowed' ? postOnly.allow : null).toEqual(['POST']);

  expect(table.resolve('/p', '', 'post').kind).toEqual('match');
  expect(table.resolve('/nope', '', 'GET').kind).toEqual('not-found');
});

test('the //a pathname is still a path, never a URL reference', () => {
  const table = new Compat([
    { path: '//a', id: 'double' },
    { path: '/', id: 'root' },
  ]);
  expect(table.match('//a')?.id).toEqual('double');
  expect(table.match('//a', '?q=1')?.id).toEqual('double');
  expect(table.match(new URL(`${ORIGIN}//a?q=1`))?.id).toEqual('double');
  expect(table.resolve('//a', '', 'GET').kind).toEqual('match');
  expect(table.candidateCount('//a')).toEqual(1);

  expect(table.match('/a')).toEqual(null);
  expect(table.match('//b')).toEqual(null);
  expect(table.match('//a/')).toEqual(null);
  expect(table.match('/')?.id).toEqual('root');
});

test('params still exclude numeric group names and __proto__ / prototype / constructor', () => {
  const table = new Compat([
    { path: '/w/*', id: 'wild' },
    { path: '/mix/:id/*', id: 'mix' },
    { path: '/g/:__proto__', id: 'proto' },
    { path: '/c/:constructor', id: 'ctor' },
    { path: '/p/:prototype', id: 'pro' },
  ]);

  const wild = table.match('/w/a/b');
  expect(wild?.id).toEqual('wild');
  expect(paramEntries(wild?.params)).toEqual([]);

  const mix = table.match('/mix/7/x/y');
  expect(mix?.id).toEqual('mix');
  expect(paramEntries(mix?.params)).toEqual([['id', '7']]);

  for (const [pathname, id] of [
    ['/g/x', 'proto'],
    ['/c/y', 'ctor'],
    ['/p/z', 'pro'],
  ] as const) {
    const match = table.match(pathname);
    expect(match?.id, pathname).toEqual(id);
    expect(paramEntries(match?.params), pathname).toEqual([]);
    expect(Object.hasOwn(match?.params ?? {}, '__proto__'), pathname).toEqual(false);
    expect(Object.hasOwn(match?.params ?? {}, 'constructor'), pathname).toEqual(false);
    expect(Object.hasOwn(match?.params ?? {}, 'prototype'), pathname).toEqual(false);
  }
});

test('searchParams and query handling are unchanged', () => {
  const table = new Compat([{ path: '/items/:id', id: 'item' }]);

  const explicitSearch = table.match('/items/a%252Fb', '?id=query&view=&view=full');
  expect(paramEntries(explicitSearch?.params)).toEqual([['id', 'a%2Fb']]);
  expect(searchEntries(explicitSearch?.searchParams)).toEqual([
    ['id', 'query'],
    ['view', ''],
    ['view', 'full'],
  ]);

  const inlineQuery = table.match('/items/7?q=1#top');
  expect(inlineQuery?.id).toEqual('item');
  expect(inlineQuery?.searchParams.get('q')).toEqual('1');
});

// ═══ 4b. The same semantics, pinned on the pure core ══════════════════════

test('URLPatternRouter keeps every matching semantic RouteTable has today', () => {
  const Router = requireCore();

  const dialect = new Router([{ path: '/n/:num{\\d+}', id: 'num' }]);
  expect(paramEntries(dialect.match('/n/42')?.params)).toEqual([['num', '42']]);
  expect(dialect.match('/n/abc')).toEqual(null);

  const hosted = new Router([
    { path: '/items/:id', id: 'secure', pattern: { hostname: 'shop.example', protocol: 'https' } },
  ]);
  expect(hosted.match(new URL(`${ORIGIN}/items/7`))?.id).toEqual('secure');
  expect(hosted.match(new URL('https://other.example/items/7'))).toEqual(null);

  const based = new Router(
    [
      { path: '/', id: 'root' },
      { path: '/items/:id', id: 'item' },
    ],
    NativePattern,
    { basePath: '/app' },
  );
  expect(based.match('/app')?.id).toEqual('root');
  expect(based.match('/app/items/3')?.id).toEqual('item');
  expect(based.match('/other')).toEqual(null);

  const ignoring = new Router([{ path: '/trailing/', id: 'tr' }], NativePattern, {
    trailingSlash: 'ignore',
  });
  expect(ignoring.match('/trailing/')?.id).toEqual('tr');
  expect(ignoring.match('/trailing')?.id).toEqual('tr');

  const double = new Router([
    { path: '//a', id: 'double' },
    { path: '/', id: 'root' },
  ]);
  expect(double.match('//a')?.id).toEqual('double');
  expect(double.match(new URL(`${ORIGIN}//a?q=1`))?.id).toEqual('double');
  expect(double.candidateCount('//a')).toEqual(1);
  expect(double.match('/a')).toEqual(null);

  const methods = new Router([
    { path: '/m', id: 'm', methods: ['GET'] },
    { path: '/p', id: 'p', methods: ['POST'] },
  ]);
  const head = methods.resolve('/m', '', 'HEAD');
  expect(head.kind === 'match' ? head.method : null).toEqual('GET');
  const post = methods.resolve('/m', '', 'POST');
  expect(post.kind).toEqual('method-not-allowed');
  expect(post.kind === 'method-not-allowed' ? post.allow : null).toEqual(['GET', 'HEAD']);

  const unsafe = new Router([
    { path: '/w/*', id: 'wild' },
    { path: '/mix/:id/*', id: 'mix' },
    { path: '/g/:__proto__', id: 'proto' },
  ]);
  expect(paramEntries(unsafe.match('/w/a/b')?.params)).toEqual([]);
  expect(paramEntries(unsafe.match('/mix/7/x/y')?.params)).toEqual([['id', '7']]);
  expect(paramEntries(unsafe.match('/g/x')?.params)).toEqual([]);
});
