import { URLPattern as PolyfillURLPattern } from 'urlpattern-polyfill/urlpattern';
import { isForbiddenPropKey } from '@openelement/protocol/security';

/** HTTP methods supported by route records. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

/** WinterCG route handler receiving the request and matched path parameters. */
export type HttpHandler = (
  request: Request,
  params: Record<string, string>,
) => Response | Promise<Response>;

/** One path record with per-method handlers. */
export interface HttpRoute {
  path: string;
  handlers: Partial<Record<HttpMethod, HttpHandler>>;
}

/** Route middleware returned by {@link createRouteMiddleware}. */
export type RouteMiddleware = (
  request: Request,
  next?: () => Response | Promise<Response>,
) => Promise<Response>;

interface PatternGroups {
  readonly pathname?: { readonly groups?: Record<string, string | undefined> };
}

interface PatternLike {
  exec(input: string): PatternGroups | null;
}

type PatternCtor = new (init: { pathname: string }) => PatternLike;

function patternCtor(): PatternCtor {
  const native = (globalThis as unknown as { URLPattern?: unknown }).URLPattern;
  if (typeof native === 'function') return native as PatternCtor;
  return PolyfillURLPattern as unknown as PatternCtor;
}

function normalizePath(path: string): string {
  if (path.trim() === '*') return '/*';
  return path;
}

function routeScore(path: string): number {
  const segments = path.split('/').filter((segment) => segment.length > 0);
  let score = segments.length;
  for (const segment of segments) {
    if (segment === '*' || segment.includes('*')) score -= 100;
    else if (segment.startsWith(':')) score += 10;
    else score += 100;
  }
  return score;
}

const INVALID_HOST_CHARS = /[/\\@?#\s]/;

function isSafeHostHeader(value: string): boolean {
  if (value.length === 0 || value.length > 255 || INVALID_HOST_CHARS.test(value)) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return false;
  }
  return true;
}

function hasRequestControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Build a request URL from a Node raw URL and Host header without allowing
 * protocol-relative URLs to replace the authority. Returns null on bad input.
 */
export function toSafeRequestUrl(
  rawUrl: string,
  hostHeader: string | readonly string[] | undefined,
  fallbackHost: string = 'localhost',
): URL | null {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/') || hasRequestControlChars(rawUrl)) {
    return null;
  }
  const rawHost = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  const candidate =
    typeof rawHost === 'string' && isSafeHostHeader(rawHost) ? rawHost : fallbackHost;
  if (typeof candidate !== 'string' || !isSafeHostHeader(candidate)) return null;
  try {
    const url = new URL(`http://${candidate}${rawUrl}`);
    if (url.origin === 'null') return null;
    return url;
  } catch {
    return null;
  }
}

function paramDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function matchParams(result: PatternGroups): Record<string, string> {
  const groups = result.pathname?.groups ?? {};
  const params: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const key of Object.keys(groups)) {
    const value = groups[key];
    if (value === undefined) continue;
    if (/^\d+$/.test(key) || isForbiddenPropKey(key)) continue;
    params[key] = paramDecode(value);
  }
  return params;
}

function disposeHead(response: Response): Response {
  if (response.status === 0) return response;
  void response.body?.cancel().catch(() => {});
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function defaultNext(): Promise<Response> {
  return Promise.resolve(
    new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    }),
  );
}

/**
 * Match WinterCG requests against a route table and dispatch per-method handlers.
 * Unmatched requests pass through `next()`; matched paths without a method
 * handler answer `405 Method Not Allowed` with an `Allow` header.
 */
export function createRouteMiddleware(routes: readonly HttpRoute[]): RouteMiddleware {
  const prepared = routes
    .map((route, index) => {
      const path = normalizePath(route.path);
      const handlers = new Map<string, HttpHandler>();
      for (const [methodName, handler] of Object.entries(route.handlers)) {
        if (typeof handler !== 'function') continue;
        const method = methodName.toUpperCase();
        if (!/^[A-Z]+$/.test(method)) {
          throw new TypeError(`Invalid HTTP method "${methodName}" on route ${path}`);
        }
        if (handlers.has(method)) {
          throw new TypeError(`Duplicate ${method} handler for route ${path}`);
        }
        handlers.set(method, handler);
      }
      if (handlers.size === 0) {
        throw new TypeError(`No handlers for route ${path}`);
      }
      const allow = [...handlers.keys()];
      if (handlers.has('GET') && !handlers.has('HEAD')) allow.push('HEAD');
      if (!handlers.has('OPTIONS')) allow.push('OPTIONS');
      return {
        path,
        index,
        score: routeScore(path),
        handlers,
        allow: allow.join(', '),
        pattern: new (patternCtor())({ pathname: path }),
      };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);

  return async (request, next = defaultNext) => {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    for (const route of prepared) {
      const match = route.pattern.exec(url.href);
      if (!match) continue;
      const params = matchParams(match);
      const explicit = route.handlers.get(method);
      const handler = explicit ?? (method === 'HEAD' ? route.handlers.get('GET') : undefined);
      if (!handler) {
        if (method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: { Allow: route.allow } });
        }
        return new Response('Method Not Allowed', {
          status: 405,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            Allow: route.allow,
          },
        });
      }
      const response = await handler(request, params);
      if (method === 'HEAD') return disposeHead(response);
      return response;
    }
    return next();
  };
}
