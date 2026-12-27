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
 * It is deliberately dependency-light — two relative helper imports
 * (`route-pattern.ts`, `route-match.ts`) and one ordinary package import
 * (`@openelement/url-pattern-list`) — so the same module loads unchanged in a
 * browser bundle and in a server runtime. Nothing here reaches for a
 * platform-only module, a server framework, or a side-effect polyfill import:
 * this module never installs `globalThis.URLPattern` or mutates globals.
 * `URLPatternRouter` reads `globalThis.URLPattern` (or an explicitly injected
 * constructor) when a table is constructed; the server HTTP entry (`./http` via
 * `http-middleware.ts`) installs the polyfill there when native is absent.
 *
 * This module is the whole public matching surface: `URLPatternRouter` is the
 * only published constructor, so every behaviour it exposes is decided here,
 * once.
 */
import { URLPatternList } from '@openelement/url-pattern-list';
import {
  applyMethodPolicy,
  compileMethodPolicy,
  extractRouteParams,
  isCleanAsciiPathname,
  type MethodPolicy,
} from './route-match.ts';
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
export interface RouteOptions {
  basePath?: string;
  trailingSlash?: 'strict' | 'ignore';
}

/** Constructor shape of the native `URLPattern` implementation. */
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

const NON_PATH_COMPONENTS = [
  'protocol',
  'username',
  'password',
  'hostname',
  'port',
  'search',
  'hash',
] as const;

function pathnameOnlyPattern(pattern: RoutePattern): boolean {
  const components = pattern as unknown as Record<string, unknown>;
  return NON_PATH_COMPONENTS.every((component) => components[component] === '*');
}

function componentResult(value: string): RoutePatternComponentResult {
  return { input: value, groups: { '0': value } };
}

function syntheticPatternResult(
  href: string,
  pathname: string,
  groups: Record<string, string | undefined>,
): RoutePatternResult {
  return {
    inputs: [href],
    protocol: componentResult('https'),
    username: componentResult(''),
    password: componentResult(''),
    hostname: componentResult('localhost'),
    port: componentResult(''),
    pathname: { input: pathname, groups },
    search: componentResult(''),
    hash: componentResult(''),
  };
}

function urlPatternResultFromUrl(
  url: URL,
  href: string,
  pathname: string,
  groups: Record<string, string | undefined>,
): RoutePatternResult {
  const protocol = url.protocol.endsWith(':') ? url.protocol.slice(0, -1) : url.protocol;
  return {
    inputs: [href],
    protocol: componentResult(protocol),
    username: componentResult(url.username),
    password: componentResult(url.password),
    hostname: componentResult(url.hostname),
    port: componentResult(url.port),
    pathname: { input: pathname, groups },
    search: componentResult(url.search.length > 0 ? url.search.slice(1) : ''),
    hash: componentResult(url.hash.length > 0 ? url.hash.slice(1) : ''),
  };
}

/**
 * Parse a string route input consistently across browser and server entry points.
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
  if (base === SYNTHETIC_BASE) return new URL(SYNTHETIC_BASE + input);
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

const frozenMethodPolicies = new WeakMap<RouteRecord, MethodPolicy>();

/** Apply method policy to the path winner selected by the table. */
export function resolveRouteMethod<T extends RouteRecord>(
  winner: RouteMatch<T>,
  method: string,
): Exclude<RouteResolution<T>, { kind: 'not-found' }> {
  const route = winner.route;
  const cached = frozenMethodPolicies.get(route);
  if (cached !== undefined) {
    return applyMethodPolicy(winner, method, cached);
  }
  const policy = compileMethodPolicy(route.methods);
  if (Object.isFrozen(route) && (!route.methods || Object.isFrozen(route.methods))) {
    frozenMethodPolicies.set(route, policy);
  }
  return applyMethodPolicy(winner, method, policy);
}

type RouteValue<T extends RouteRecord> = { route: T; id: string; policy: MethodPolicy };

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
  readonly #basePath: string;
  readonly #ignoreTrailingSlash: boolean;
  readonly #list: URLPatternList<RouteValue<T>> | null;
  readonly #injectedPatterns: readonly { pattern: RoutePattern; value: RouteValue<T> }[] | null;
  readonly #pathnameOnly: boolean;
  readonly routes: readonly T[];
  readonly options: RouteOptions;

  constructor(routes: readonly T[], Pattern?: URLPatternConstructor, options?: RouteOptions) {
    // Declared optional (not defaulted) so the published signature reports the
    // shape callers actually have; the defaults are applied here with an
    // explicit `undefined` test rather than `??`, because a default parameter
    // applies on `undefined` only and `??` would additionally swallow an
    // explicit `null`.
    const patternCtor = Pattern === undefined ? runtimeURLPattern() : Pattern;
    // An explicit reference to this realm's native constructor has the same
    // indexing contract as the default. Other constructors own their exec.
    const useNativeList = Pattern === undefined || Pattern === globalThis.URLPattern;
    const routeOptions = options === undefined ? {} : options;
    this.options = Object.freeze({ ...routeOptions });
    this.#basePath = normalizeBasePath(this.options.basePath);
    this.#ignoreTrailingSlash = routeOptions.trailingSlash === 'ignore';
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
    let pathnameOnly = useNativeList;
    const list = useNativeList ? new URLPatternList<RouteValue<T>>() : null;
    const injectedPatterns: { pattern: RoutePattern; value: RouteValue<T> }[] | null = useNativeList
      ? null
      : [];
    for (let index = 0; index < this.routes.length; index++) {
      const route = this.routes[index];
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
      if (this.#ignoreTrailingSlash && pathname.length > 1 && pathname.endsWith('/')) {
        pathname = pathname.slice(0, -1);
      }
      const pattern = new patternCtor({ ...route.pattern, pathname });
      if (pathnameOnly && (route.pattern !== undefined || !pathnameOnlyPattern(pattern))) {
        pathnameOnly = false;
      }
      const policy = compileMethodPolicy(route.methods);
      frozenMethodPolicies.set(route, policy);
      const value = { route, id, policy };
      if (injectedPatterns) {
        // Pattern.pathname does not reveal options such as ignoreCase. Only
        // exec() can decide a caller-supplied pattern's match and captures.
        injectedPatterns.push({ pattern, value });
      } else if (list) {
        // Keep the global URLPattern result type out of public declarations.
        list.addPattern(pattern as unknown as Parameters<typeof list.addPattern>[0], value);
      }
    }
    this.#list = list;
    this.#injectedPatterns = injectedPatterns;
    this.#pathnameOnly = pathnameOnly;
  }

  #normalizePathname(pathname: string): string | undefined {
    let path = pathname;
    const base = this.#basePath;
    if (base) {
      if (path !== base && (!path.startsWith(base) || path.charCodeAt(base.length) !== 47)) {
        return undefined;
      }
      path = path.slice(base.length) || '/';
    }
    if (this.#ignoreTrailingSlash && path.length > 1 && path.charCodeAt(path.length - 1) === 47) {
      path = path.slice(0, -1);
    }
    return path;
  }

  #url(input: string | URL, search: string): URL | undefined {
    const url = input instanceof URL ? new URL(input.href) : parseInputUrl(input);
    if (search) url.search = search;
    // HTTP(S) paths already went through the same special-URL parser as staticPathKey.
    // Other schemes can have an opaque path or treat backslashes as ordinary text.
    let path = url.pathname;
    if (url.protocol !== 'https:' && url.protocol !== 'http:') path = staticPathKey(path);
    const normalized = this.#normalizePathname(path);
    if (normalized === undefined) return undefined;
    if (normalized !== url.pathname) url.pathname = normalized;
    return url;
  }

  #execPatterns(url: URL): { result: RoutePatternResult; value: RouteValue<T> } | null {
    if (this.#list) return this.#list.match(url);
    if (!this.#injectedPatterns) return null;
    for (const { pattern, value } of this.#injectedPatterns) {
      const result = pattern.exec(url.href);
      if (result !== null) return { result, value };
    }
    return null;
  }

  #matchWithList(url: URL): { match: RouteMatch<T>; policy: MethodPolicy } | null {
    const winner = this.#execPatterns(url);
    if (!winner) return null;
    const { route, id, policy } = winner.value;
    return {
      match: {
        route,
        id,
        params: extractRouteParams(winner.result.pathname.groups),
        searchParams: url.searchParams,
        patternResult: winner.result,
      },
      policy,
    };
  }

  #matchPathname(
    list: URLPatternList<RouteValue<T>>,
    path: string,
    url: URL | null,
  ): { match: RouteMatch<T>; policy: MethodPolicy } | null {
    // The upstream list owns the ONE exact-literal classifier: the O(1)
    // answer is produced only when registration order makes the literal
    // authoritative, so the router keeps no second literal map of its own.
    const exact = list.matchExactLiteral(path);
    if (exact !== null) {
      const { route, id, policy } = exact.value;
      const fullHref = url === null ? SYNTHETIC_BASE + path : url.href;
      return {
        match: {
          route,
          id,
          params: Object.create(null),
          searchParams: url === null ? new URLSearchParams() : new URLSearchParams(url.search),
          patternResult:
            url === null
              ? syntheticPatternResult(fullHref, path, {})
              : urlPatternResultFromUrl(url, fullHref, path, {}),
        },
        policy,
      };
    }
    const winner = list.matchPathname(path);
    if (!winner) return null;
    const { route, id, policy } = winner.value;
    const fullHref = url === null ? SYNTHETIC_BASE + path : url.href;
    return {
      match: {
        route,
        id,
        params: extractRouteParams(winner.params),
        searchParams: url === null ? new URLSearchParams() : new URLSearchParams(url.search),
        patternResult:
          url === null
            ? syntheticPatternResult(fullHref, path, winner.params)
            : urlPatternResultFromUrl(url, fullHref, path, winner.params),
      },
      policy,
    };
  }

  #matchInternal(
    input: string | URL,
    search: string,
  ): { match: RouteMatch<T>; policy: MethodPolicy } | null {
    const list = this.#list;
    if (this.#pathnameOnly && list) {
      if (typeof input === 'string' && search === '' && isCleanAsciiPathname(input)) {
        const path = this.#normalizePathname(input);
        return path === undefined ? null : this.#matchPathname(list, path, null);
      }
      if (
        input instanceof URL &&
        search === '' &&
        (input.protocol === 'https:' || input.protocol === 'http:')
      ) {
        const path = this.#normalizePathname(input.pathname);
        if (path === undefined) return null;
        if (path === input.pathname) return this.#matchPathname(list, path, input);
        const mutated = new URL(input.href);
        mutated.pathname = path;
        return this.#matchPathname(list, path, mutated);
      }
      const url = this.#url(input, search);
      if (!url) return null;
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        return this.#matchPathname(list, url.pathname, url);
      }
      return this.#matchWithList(url);
    }
    const url = this.#url(input, search);
    return url ? this.#matchWithList(url) : null;
  }

  match(input: string | URL, search = ''): RouteMatch<T> | null {
    return this.#matchInternal(input, search)?.match ?? null;
  }

  resolve(input: string | URL, search = '', method = 'GET'): RouteResolution<T> {
    const hit = this.#matchInternal(input, search);
    if (!hit) return { kind: 'not-found' };
    return applyMethodPolicy(hit.match, method, hit.policy);
  }

  candidateCount(input: string | URL): number {
    const list = this.#list;
    if (!list) {
      return this.#url(input, '') ? (this.#injectedPatterns?.length ?? 0) : 0;
    }
    if (input instanceof URL && (input.protocol === 'https:' || input.protocol === 'http:')) {
      const path = this.#normalizePathname(input.pathname);
      if (path === undefined) return 0;
      if (path === input.pathname) return list.candidateCount(input);
    }
    const url = this.#url(input, '');
    return url ? list.candidateCount(url) : 0;
  }
}
