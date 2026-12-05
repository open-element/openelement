/**
 * The ONE pure routing core, shared by browser and server.
 *
 * This module owns the whole matching engine and nothing outside it: route
 * identity, pattern construction (Hono-dialect normalization plus the
 * `trailingSlash: 'ignore'` pathname stripping), the `URLPatternList` index,
 * input-URL parsing, base-path/trailing-slash normalization, param decoding
 * and the unsafe-name filter, HTTP method policy, and the three operations
 * `match` / `resolve` / `candidateCount`.
 *
 * It is deliberately dependency-light — one relative import (`route-pattern.ts`)
 * and one ordinary package import (`@openelement/url-pattern-list`) — so the
 * same module loads unchanged in a browser bundle and in a server runtime.
 * Nothing here reaches for a platform-only module or a server framework.
 *
 * This module is the whole public matching surface: `URLPatternRouter` is the
 * only published constructor, so every behaviour it exposes is decided here,
 * once.
 */
import { URLPatternList } from '@openelement/url-pattern-list';
import { normalizeRoutePatternForURLPattern } from './route-pattern.ts';

/**
 * Non-pathname URL components for explicit Route Mode (protocol, hostname,
 * port, search, hash, …). `path` is the single pathname truth: a record
 * whose pattern disagrees on pathname would fork route identity, so the
 * type omits it and the constructor rejects it at runtime (#1325).
 *
 * Router owns this structural contract instead of referencing the global
 * `URLPatternInit`: the Web Standard URLPattern types are missing from the
 * DOM lib of supported TypeScript consumers (e.g. 5.9), so a published
 * declaration that named them would not resolve without an undeclared global.
 * The native constructor is adapted at the one runtime boundary instead.
 */
export interface RoutePatternComponents {
  protocol?: string;
  username?: string;
  password?: string;
  hostname?: string;
  port?: string;
  search?: string;
  hash?: string;
  baseURL?: string;
}

/** One URL-component match group; mirrors the Web Standard shape structurally. */
export interface RoutePatternComponentResult {
  readonly input: string;
  readonly groups: Record<string, string | undefined>;
}

/** Router-owned structural result of a route pattern `exec()`. */
export interface RoutePatternResult {
  readonly inputs: readonly unknown[];
  readonly protocol: RoutePatternComponentResult;
  readonly username: RoutePatternComponentResult;
  readonly password: RoutePatternComponentResult;
  readonly hostname: RoutePatternComponentResult;
  readonly port: RoutePatternComponentResult;
  readonly pathname: RoutePatternComponentResult;
  readonly search: RoutePatternComponentResult;
  readonly hash: RoutePatternComponentResult;
}

/** Router-owned structural URLPattern instance (native and polyfill alike). */
export interface RoutePattern {
  readonly pathname: string;
  exec(input: string, baseURL?: string): RoutePatternResult | null;
}

/** One route as the table stores it: the pathname `path`, an optional stable `id` used in match results, optional non-pathname URL component patterns, and the admitted `methods`. */
export interface RouteRecord {
  path: string;
  id?: string;
  /** Full URL component patterns for explicit Route Mode, minus pathname. */
  pattern?: RoutePatternComponents;
  methods?: readonly string[];
}

/**
 * One URL matched against the table: the matched `route` record, the identity
 * reported for it, the decoded path `params`, the parsed `searchParams`, and
 * the raw URLPattern `patternResult` the match was derived from.
 */
export interface RouteMatch<T extends RouteRecord> {
  route: T;
  id: string;
  params: Record<string, string>;
  searchParams: URLSearchParams;
  patternResult: RoutePatternResult;
}

/**
 * The table's verdict for one request: a `match` (with the resolved method),
 * `method-not-allowed` (with the `allow` list the caller answers 405 with), or
 * `not-found` when no path in the table matches at all.
 */
export type RouteResolution<T extends RouteRecord> =
  | ({ kind: 'match'; method: string } & RouteMatch<T>)
  | { kind: 'method-not-allowed'; allow: string[] }
  | { kind: 'not-found' };

/** Construction options: a URL prefix every route is mounted under, and whether a trailing slash is significant. */
export interface RouteTableOptions {
  basePath?: string;
  trailingSlash?: 'strict' | 'ignore';
}

export type URLPatternConstructor = new (
  init: RoutePatternComponents & { pathname: string },
) => RoutePattern;
/**
 * Native Web Standard URLPattern. All supported targets (current Node and the
 * current Chromium/Firefox/WebKit releases) ship it, so there is no polyfill
 * fallback: a missing implementation fails closed with a locatable diagnostic
 * instead of silently diverging in route matching.
 */
const runtimeURLPattern = (): URLPatternConstructor => {
  const Pattern = globalThis.URLPattern as unknown as URLPatternConstructor | undefined;
  if (typeof Pattern !== 'function') {
    throw new TypeError(
      'OpenElement router requires the Web Standard URLPattern API, which is unavailable in this runtime.',
    );
  }
  return Pattern;
};

function staticPathKey(pathname: string): string {
  const url = new URL('https://openelement.invalid');
  url.pathname = pathname;
  return url.pathname;
}

/** The synthetic origin the table parses its own string inputs against. */
const SYNTHETIC_BASE = 'https://localhost';

/**
 * The URL a string input denotes — the single owner of "a pathname is parsed
 * as a path" (docs/architecture/seams.md, Cross-entry URL → route identity).
 *
 * A string that begins with `/` is a PATHNAME: `path` is the table's only
 * pathname truth, and the pathname of `https://shop.example//a` really is
 * `//a` — a route registered for exactly that path owns the URL. Resolving
 * such a string as a URL *reference* instead hands its first segment to the
 * authority (`new URL('//a', base)` is `https://a/`) and collapses the path to
 * `/`, so the `//a` route silently answers as the root route and an unrelated
 * host is conjured out of a path segment.
 *
 * The pathname form is therefore parsed as an absolute URL with the origin of
 * `base` already in place — the same WHATWG parser, entered in the state that
 * keeps `//a` a path. Every other input (an absolute URL, a relative
 * reference) resolves against `base` exactly as before, and a pathname's own
 * `?query`/`#fragment` still parses as such.
 *
 * `base` is a parameter so the client router reads the very same rule against
 * the live document (`location.href`) and keeps the real origin instead of a
 * fabricated one; the table itself always passes the synthetic default. The
 * origin prefix is taken from `base` with path/query/fragment cleared rather
 * than from `URL.origin`, so a real host, port and credentials survive and an
 * opaque origin (`file:`) cannot turn the prefix into the unparseable `"null"`.
 */
export function parseInputUrl(input: string, base: string = SYNTHETIC_BASE): URL {
  if (!input.startsWith('/')) return new URL(input, base);
  const origin = new URL(base);
  origin.pathname = '/';
  origin.search = '';
  origin.hash = '';
  return new URL(origin.href.replace(/\/$/, '') + input);
}

function normalizeBasePath(basePath: string | undefined): string {
  if (!basePath || basePath === '/') return '';
  const normalized = staticPathKey(basePath);
  return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
}

function routePathname(pathname: string, options: RouteTableOptions): string | undefined {
  let normalized = staticPathKey(pathname);
  const base = normalizeBasePath(options.basePath);
  if (base) {
    if (normalized !== base && !normalized.startsWith(base + '/')) return undefined;
    normalized = normalized.slice(base.length) || '/';
  }
  if (options.trailingSlash === 'ignore' && normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function methodsFor(route: RouteRecord): string[] {
  const methods = [
    ...new Set((route.methods?.length ? route.methods : ['GET']).map((m) => m.toUpperCase())),
  ];
  if (methods.includes('GET') && !methods.includes('HEAD')) methods.push('HEAD');
  return methods.sort();
}

/** Apply method policy to the path winner selected by the table. */
export function resolveRouteMethod<T extends RouteRecord>(
  winner: RouteMatch<T>,
  method: string,
): Exclude<RouteResolution<T>, { kind: 'not-found' }> {
  const requested = method.toUpperCase();
  const allow = methodsFor(winner.route);
  if (!allow.includes(requested)) return { kind: 'method-not-allowed', allow };
  const explicit = winner.route.methods?.map((m) => m.toUpperCase()) ?? ['GET'];
  return {
    kind: 'match',
    ...winner,
    method: requested === 'HEAD' && !explicit.includes('HEAD') ? 'GET' : requested,
  };
}

function decodeComponent(value: string, plusAsSpace = false): string {
  const normalized = plusAsSpace ? value.replace(/\+/g, ' ') : value;
  try {
    return decodeURIComponent(normalized);
  } catch {
    // Raw fallback is deliberate and layer-scoped (M-R7): match() is a pure
    // value matcher shared with the SPA router, which has no HTTP status to
    // answer with. At the HTTP edge the canonical dispatch (static-serve
    // dispatchRequest) 400s malformed pathnames before matching, so wires
    // agree while in-app matching never throws.
    return normalized;
  }
}

function isSafeParamName(name: string): boolean {
  return name !== '__proto__' && name !== 'prototype' && name !== 'constructor';
}

/**
 * Immutable route matcher built once from a route list: it freezes every
 * record, rejects duplicate identities and pathname-owning patterns at
 * construction, and answers {@link URLPatternRouter.resolve} with a
 * {@link RouteResolution}. `Pattern` is injectable so callers can pin the
 * URLPattern implementation.
 *
 * This class is the single routing core: the browser client router, the HTTP
 * middleware and every generated entry compile to it, and it is the only
 * published spelling of that core.
 */
export class URLPatternRouter<T extends RouteRecord> {
  readonly #list: URLPatternList<{ route: T; id: string }>;
  readonly routes: readonly T[];
  readonly options: RouteTableOptions;

  constructor(routes: readonly T[], Pattern?: URLPatternConstructor, options?: RouteTableOptions) {
    // Declared optional (not defaulted) so the published signature reports the
    // shape callers actually have; the defaults are applied here with an
    // explicit `undefined` test rather than `??`, because a default parameter
    // applies on `undefined` only and `??` would additionally swallow an
    // explicit `null`.
    const patternCtor = Pattern === undefined ? runtimeURLPattern() : Pattern;
    const routeOptions = options === undefined ? {} : options;
    this.options = Object.freeze({ ...routeOptions });
    this.routes = Object.freeze(
      routes.map((route) =>
        Object.freeze({
          ...route,
          ...(route.methods ? { methods: Object.freeze([...route.methods]) } : {}),
          ...(route.pattern ? { pattern: Object.freeze({ ...route.pattern }) } : {}),
        }),
      ),
    );
    const ids = new Set<string>();
    const entries = this.routes.map((route, index) => {
      const id = route.id ?? String(index);
      if (ids.has(id)) throw new TypeError(`Duplicate route identity: ${id}`);
      ids.add(id);
      // JS callers bypass the Omit type; pathname must never have a second
      // owner, so reject it at runtime rather than silently overriding.
      if (route.pattern && Object.hasOwn(route.pattern, 'pathname')) {
        throw new TypeError(
          `Route "${route.path}": pattern.pathname is not allowed; \`path\` is the only pathname truth`,
        );
      }
      let pathname = normalizeRoutePatternForURLPattern(route.path);
      if (
        routeOptions.trailingSlash === 'ignore' &&
        pathname.length > 1 &&
        pathname.endsWith('/')
      ) {
        pathname = pathname.slice(0, -1);
      }
      return [new patternCtor({ ...route.pattern, pathname }), { route, id }] as const;
    });
    const list = new URLPatternList<{ route: T; id: string }>();
    for (const [pattern, value] of entries) {
      // The list only stores/execs patterns; Router's structural contract is
      // the public one, so adapt at this single internal boundary rather than
      // leaking the global URLPattern result type into declarations.
      list.addPattern(pattern as unknown as Parameters<typeof list.addPattern>[0], value);
    }
    this.#list = list;
  }

  #url(input: string | URL, search: string): URL | undefined {
    const url = input instanceof URL ? new URL(input.href) : parseInputUrl(input);
    if (search) url.search = search;
    const pathname = routePathname(url.pathname, this.options);
    if (pathname === undefined) return undefined;
    url.pathname = pathname;
    return url;
  }

  match(input: string | URL, search = ''): RouteMatch<T> | null {
    const url = this.#url(input, search);
    if (!url) return null;
    const winner = this.#list.match(url);
    if (!winner) return null;
    const params: Record<string, string> = Object.create(null);
    for (const [name, value] of Object.entries(winner.result.pathname.groups)) {
      if (value !== undefined && !/^\d+$/.test(name) && isSafeParamName(name)) {
        params[name] = decodeComponent(value);
      }
    }
    return {
      ...winner.value,
      params,
      searchParams: url.searchParams,
      patternResult: winner.result,
    };
  }

  resolve(input: string | URL, search = '', method = 'GET'): RouteResolution<T> {
    const winner = this.match(input, search);
    if (!winner) return { kind: 'not-found' };
    return resolveRouteMethod(winner, method);
  }

  candidateCount(input: string | URL): number {
    const url = this.#url(input, '');
    return url ? this.#list.candidateCount(url) : 0;
  }
}
