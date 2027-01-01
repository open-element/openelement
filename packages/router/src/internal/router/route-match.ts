/**
 * Pure Web-Standard method policy and route-parameter helpers for
 * `URLPatternRouter`. Matching itself lives in `URLPatternList`.
 *
 * Contains zero platform-specific imports so the `./router` entry stays 100%
 * browser- and server-shareable.
 */
import type { RouteMatch, RouteRecord, RouteResolution } from './url-pattern-router.ts';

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
    allow: Object.freeze(Array.from(allowSet).toSorted()),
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
