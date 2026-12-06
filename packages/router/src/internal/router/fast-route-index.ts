/**
 * Pure Web-Standard fast-path index and precomputed HTTP method policy for
 * `URLPatternRouter`.
 *
 * Contains zero platform-specific imports so the `./router` entry stays 100%
 * browser- and server-shareable.
 */
import type {
  RouteMatch,
  RoutePattern,
  RoutePatternComponentResult,
  RoutePatternComponents,
  RoutePatternResult,
  RouteRecord,
  RouteResolution,
} from './url-pattern-router.ts';

export interface MethodPolicy {
  /** Null denotes the default implicit `['GET']` policy. */
  readonly admitted: ReadonlySet<string> | null;
  readonly hasGet: boolean;
  readonly allow: readonly string[];
}

const DEFAULT_ALLOW: readonly string[] = Object.freeze(['GET', 'HEAD']);

export const DEFAULT_METHOD_POLICY: MethodPolicy = Object.freeze({
  admitted: null,
  hasGet: true,
  allow: DEFAULT_ALLOW,
});

export function compileMethodPolicy(methods: readonly string[] | undefined): MethodPolicy {
  if (!methods || methods.length === 0) return DEFAULT_METHOD_POLICY;
  const admitted = new Set<string>();
  for (let i = 0; i < methods.length; i++) {
    admitted.add(methods[i].toUpperCase());
  }
  const hasGet = admitted.has('GET');
  const allowSet = new Set(admitted);
  if (hasGet) allowSet.add('HEAD');
  return {
    admitted,
    hasGet,
    allow: Object.freeze([...allowSet].sort()),
  };
}

export function applyMethodPolicy<T extends RouteRecord>(
  winner: RouteMatch<T>,
  method: string,
  policy: MethodPolicy,
): Exclude<RouteResolution<T>, { kind: 'not-found' }> {
  const requested =
    method === 'GET' ||
    method === 'HEAD' ||
    method === 'POST' ||
    method === 'PUT' ||
    method === 'DELETE' ||
    method === 'PATCH' ||
    method === 'OPTIONS'
      ? method
      : method.toUpperCase();

  if (policy.admitted === null) {
    if (requested === 'GET' || requested === 'HEAD') {
      return { kind: 'match', ...winner, method: 'GET' };
    }
    return { kind: 'method-not-allowed', allow: ['GET', 'HEAD'] };
  }
  if (policy.admitted.has(requested)) {
    return { kind: 'match', ...winner, method: requested };
  }
  if (policy.hasGet && requested === 'HEAD') {
    return { kind: 'match', ...winner, method: 'GET' };
  }
  return { kind: 'method-not-allowed', allow: policy.allow.slice() };
}

export function decodeComponent(value: string): string {
  if (!value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function isPositionalGroup(name: string): boolean {
  const len = name.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const code = name.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

export function isSafeParamName(name: string): boolean {
  return name !== '__proto__' && name !== 'prototype' && name !== 'constructor';
}

export function extractRouteParams(
  groups: Record<string, string | undefined>,
): Record<string, string> {
  const params: Record<string, string> = Object.create(null);
  for (const name in groups) {
    const value = groups[name];
    if (value !== undefined && !isPositionalGroup(name) && isSafeParamName(name)) {
      params[name] = decodeComponent(value);
    }
  }
  return params;
}

// Lookup tables for zero-allocation ASCII classification.
// SAFE_URL_PATH_ASCII: ASCII characters left 100% unchanged by WHATWG URL path state
// (excludes '?', '#', '\\', '%', space, '"', '<', '>', '^', '`', '{', '}', controls).
const SAFE_URL_PATH_ASCII = new Uint8Array(128);
for (const ch of "!$&'()*+,-./0123456789:;=@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz|~") {
  SAFE_URL_PATH_ASCII[ch.charCodeAt(0)] = 1;
}

// LITERAL_PATTERN_ASCII: characters with zero URLPattern operator/group meaning.
const LITERAL_PATTERN_ASCII = new Uint8Array(128);
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/_-.%~') {
  LITERAL_PATTERN_ASCII[ch.charCodeAt(0)] = 1;
}

export function isCleanAsciiPathname(input: string): boolean {
  const len = input.length;
  if (len === 0 || input.charCodeAt(0) !== 47) return false;
  let prev = 47;
  for (let i = 1; i < len; i++) {
    const code = input.charCodeAt(i);
    if (code >= 128 || SAFE_URL_PATH_ASCII[code] === 0 || (prev === 47 && code === 46)) {
      return false;
    }
    prev = code;
  }
  return true;
}

function isExactLiteralPattern(pathname: string): boolean {
  const len = pathname.length;
  if (len === 0 || pathname.charCodeAt(0) !== 47) return false;
  for (let i = 0; i < len; i++) {
    const code = pathname.charCodeAt(i);
    if (code >= 128 || LITERAL_PATTERN_ASCII[code] === 0) return false;
  }
  return true;
}

function isParamIdentifier(name: string): boolean {
  const len = name.length;
  if (len === 0) return false;
  const first = name.charCodeAt(0);
  if (!((first >= 65 && first <= 90) || (first >= 97 && first <= 122) || first === 95)) {
    return false;
  }
  for (let i = 1; i < len; i++) {
    const c = name.charCodeAt(i);
    if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95)) {
      return false;
    }
  }
  return true;
}

function isLiteralSegment(seg: string): boolean {
  const len = seg.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const code = seg.charCodeAt(i);
    if (code >= 128 || code === 47 || LITERAL_PATTERN_ASCII[code] === 0) return false;
  }
  return true;
}

function hasNonPathnameComponents(pattern: RoutePatternComponents | undefined): boolean {
  if (!pattern) return false;
  for (const key in pattern) {
    if (pattern[key as keyof RoutePatternComponents] !== undefined) return true;
  }
  return false;
}

interface ParamSpec {
  readonly name: string;
  readonly safe: boolean;
}

interface ComplexRouteEntry<T extends RouteRecord> {
  readonly entry: CompiledRouteEntry<T>;
  readonly prefix: string;
}

function complexLiteralPrefix(pathname: string): string {
  const len = pathname.length;
  let end = 0;
  while (end < len) {
    const code = pathname.charCodeAt(end);
    if (code >= 128 || LITERAL_PATTERN_ASCII[code] === 0) break;
    end++;
  }
  // A following '?', '*', or optional ':name*' / ':name?' can make the single
  // preceding character or '/' / '.' delimiter optional; trimming 1 char keeps
  // the prefix 100% sound under every URLPattern modifier.
  return end > 1 ? pathname.slice(0, end - 1) : '';
}
export interface CompiledRouteEntry<T extends RouteRecord> {
  readonly sequence: number;
  readonly route: T;
  readonly id: string;
  readonly policy: MethodPolicy;
  readonly pattern: RoutePattern;
}

interface ParamRouteLeaf<T extends RouteRecord> {
  readonly entry: CompiledRouteEntry<T>;
  readonly specs: readonly ParamSpec[];
}

class SegmentTrieNode<T extends RouteRecord> {
  minSequence = Infinity;
  literals: Map<string, SegmentTrieNode<T>> | null = null;
  param: SegmentTrieNode<T> | null = null;
  leaf: ParamRouteLeaf<T> | null = null;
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
  const search = url.search.length > 0 ? url.search.slice(1) : '';
  const hash = url.hash.length > 0 ? url.hash.slice(1) : '';
  return {
    inputs: [href],
    protocol: componentResult(protocol),
    username: componentResult(url.username),
    password: componentResult(url.password),
    hostname: componentResult(url.hostname),
    port: componentResult(url.port),
    pathname: { input: pathname, groups },
    search: componentResult(search),
    hash: componentResult(hash),
  };
}

function setGroupValue(
  groups: Record<string, string | undefined>,
  name: string,
  value: string,
): void {
  if (name === '__proto__') {
    Object.defineProperty(groups, '__proto__', {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else {
    groups[name] = value;
  }
}

export interface FastMatchResult<T extends RouteRecord> {
  readonly match: RouteMatch<T>;
  readonly policy: MethodPolicy;
}

interface ParamHit<T extends RouteRecord> {
  leaf: ParamRouteLeaf<T>;
  values: string[];
}

export class FastRouteIndex<T extends RouteRecord> {
  readonly #exact = new Map<string, CompiledRouteEntry<T>>();
  readonly #byDepth = new Map<number, SegmentTrieNode<T>>();
  readonly #complex: ComplexRouteEntry<T>[] = [];
  readonly #hasParamRoutes: boolean;

  constructor(entries: readonly CompiledRouteEntry<T>[]) {
    let hasParam = false;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (hasNonPathnameComponents(entry.route.pattern)) {
        this.#complex.push({ entry, prefix: complexLiteralPrefix(entry.pattern.pathname) });
        continue;
      }
      const pathname = entry.pattern.pathname;
      if (isExactLiteralPattern(pathname)) {
        if (!this.#exact.has(pathname)) {
          this.#exact.set(pathname, entry);
        }
        continue;
      }
      const parsed = this.#tryAddParamRoute(pathname, entry);
      if (parsed) {
        hasParam = true;
      } else {
        this.#complex.push({ entry, prefix: complexLiteralPrefix(pathname) });
      }
    }
    this.#hasParamRoutes = hasParam;
  }

  #tryAddParamRoute(pathname: string, entry: CompiledRouteEntry<T>): boolean {
    if (
      pathname.length <= 1 ||
      pathname.charCodeAt(0) !== 47 ||
      pathname.charCodeAt(pathname.length - 1) === 47
    ) {
      return false;
    }
    const segments = pathname.slice(1).split('/');
    const specs: ParamSpec[] = [];
    const isParamSeg: boolean[] = [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.length > 1 && seg.charCodeAt(0) === 58) {
        const name = seg.slice(1);
        if (!isParamIdentifier(name)) return false;
        specs.push({ name, safe: isSafeParamName(name) });
        isParamSeg.push(true);
      } else if (isLiteralSegment(seg)) {
        isParamSeg.push(false);
      } else {
        return false;
      }
    }
    if (specs.length === 0) return false;

    const depth = segments.length;
    let node = this.#byDepth.get(depth);
    if (!node) {
      node = new SegmentTrieNode<T>();
      this.#byDepth.set(depth, node);
    }
    if (entry.sequence < node.minSequence) node.minSequence = entry.sequence;
    let current: SegmentTrieNode<T> = node;
    for (let i = 0; i < depth; i++) {
      if (isParamSeg[i]) {
        let next = current.param;
        if (!next) {
          next = new SegmentTrieNode<T>();
          current.param = next;
        }
        current = next;
      } else {
        let map = current.literals;
        if (!map) {
          map = new Map<string, SegmentTrieNode<T>>();
          current.literals = map;
        }
        const seg = segments[i];
        let next = map.get(seg);
        if (!next) {
          next = new SegmentTrieNode<T>();
          map.set(seg, next);
        }
        current = next;
      }
      if (entry.sequence < current.minSequence) current.minSequence = entry.sequence;
    }
    if (!current.leaf) {
      current.leaf = { entry, specs };
    }
    return true;
  }

  #matchParamTrie(pathname: string, maxSeq: number): ParamHit<T> | null {
    const len = pathname.length;
    if (len <= 1 || pathname.charCodeAt(0) !== 47 || pathname.charCodeAt(len - 1) === 47) {
      return null;
    }
    let depth = 1;
    for (let i = 1; i < len; i++) {
      if (pathname.charCodeAt(i) === 47) {
        if (pathname.charCodeAt(i - 1) === 47) return null;
        depth++;
      }
    }
    const root = this.#byDepth.get(depth);
    if (!root || root.minSequence >= maxSeq) return null;

    let bestLeaf: ParamRouteLeaf<T> | null = null;
    let bestValues: string[] | null = null;
    let bestSeq = maxSeq;
    const scratch: string[] = [];

    const visit = (node: SegmentTrieNode<T>, pos: number): void => {
      if (node.minSequence >= bestSeq) return;
      if (pos >= len) {
        const leaf = node.leaf;
        if (leaf && leaf.entry.sequence < bestSeq) {
          bestSeq = leaf.entry.sequence;
          bestLeaf = leaf;
          bestValues = scratch.slice();
        }
        return;
      }
      const nextSlash = pathname.indexOf('/', pos);
      const seg = nextSlash === -1 ? pathname.slice(pos) : pathname.slice(pos, nextSlash);
      const nextPos = nextSlash === -1 ? len : nextSlash + 1;

      const litChild = node.literals?.get(seg);
      if (litChild && litChild.minSequence < bestSeq) {
        visit(litChild, nextPos);
      }
      const paramChild = node.param;
      if (paramChild && paramChild.minSequence < bestSeq) {
        scratch.push(seg);
        visit(paramChild, nextPos);
        scratch.pop();
      }
    };

    visit(root, 1);
    return bestLeaf && bestValues ? { leaf: bestLeaf, values: bestValues } : null;
  }

  matchCleanPathname(pathname: string): FastMatchResult<T> | null {
    return this.#match(pathname, null, undefined);
  }

  matchHttpUrl(url: URL, href: string, pathname: string): FastMatchResult<T> | null {
    return this.#match(pathname, url, href);
  }

  #match(
    pathname: string,
    url: URL | null,
    providedHref: string | undefined,
  ): FastMatchResult<T> | null {
    const exact = this.#exact.get(pathname);
    let bestSeq = exact ? exact.sequence : Infinity;
    const paramHit = this.#hasParamRoutes ? this.#matchParamTrie(pathname, bestSeq) : null;
    if (paramHit) bestSeq = paramHit.leaf.entry.sequence;

    let href = providedHref;
    if (this.#complex.length > 0) {
      for (let i = 0; i < this.#complex.length; i++) {
        const { entry: candidate, prefix } = this.#complex[i];
        if (candidate.sequence >= bestSeq) break;
        if (prefix && !pathname.startsWith(prefix)) continue;
        href ??= 'https://localhost' + pathname;
        const res = candidate.pattern.exec(href);
        if (res !== null) {
          const searchStr = url?.search ?? '';
          return {
            match: {
              route: candidate.route,
              id: candidate.id,
              params: extractRouteParams(res.pathname.groups),
              searchParams: searchStr ? new URLSearchParams(searchStr) : new URLSearchParams(),
              patternResult: res,
            },
            policy: candidate.policy,
          };
        }
      }
    }

    if (paramHit) {
      const { entry, specs } = paramHit.leaf;
      const values = paramHit.values;
      const params: Record<string, string> = Object.create(null);
      const groups: Record<string, string | undefined> = {};
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        const raw = values[i];
        setGroupValue(groups, spec.name, raw);
        if (spec.safe) params[spec.name] = url === null ? raw : decodeComponent(raw);
      }
      const fullHref = href ?? 'https://localhost' + pathname;
      const searchStr = url?.search ?? '';
      return {
        match: {
          route: entry.route,
          id: entry.id,
          params,
          searchParams: searchStr ? new URLSearchParams(searchStr) : new URLSearchParams(),
          patternResult:
            url === null
              ? syntheticPatternResult(fullHref, pathname, groups)
              : urlPatternResultFromUrl(url, fullHref, pathname, groups),
        },
        policy: entry.policy,
      };
    }

    if (exact) {
      const fullHref = href ?? 'https://localhost' + pathname;
      const searchStr = url?.search ?? '';
      return {
        match: {
          route: exact.route,
          id: exact.id,
          params: Object.create(null),
          searchParams: searchStr ? new URLSearchParams(searchStr) : new URLSearchParams(),
          patternResult:
            url === null
              ? syntheticPatternResult(fullHref, pathname, {})
              : urlPatternResultFromUrl(url, fullHref, pathname, {}),
        },
        policy: exact.policy,
      };
    }

    return null;
  }
}
