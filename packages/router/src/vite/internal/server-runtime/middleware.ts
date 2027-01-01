/**
 * Built-in middleware for the generated WinterCG server runtime.
 *
 * Pure WinterCG `(request, next) => Promise<Response>` middleware with no HTTP
 * framework dependency. Every built-in post-response header write goes through
 * `withMutableHeaders` so immutable (`Response.redirect()`, proxied `fetch()`)
 * and opaque (`Response.error()`, status 0) answers are preserved.
 */

import { OpenElementError } from '@openelement/protocol/errors';
import { withMutableHeaders } from './response-channel.ts';
import { boundRequestScope } from './wintercg.ts';
import type { WinterCgFetchMiddleware } from './wintercg.ts';

// ── request-id ────────────────────────────────────────────────────────────

/** Options for {@linkcode createRequestIdMiddleware}. */
export interface RequestIdOptions {
  /** Maximum accepted inbound id length; longer ids regenerate. Default 255. */
  limitLength?: number;
  /** The response header carrying the id. Default `X-Request-Id`. */
  headerName?: string;
  /** The id generator. Default `crypto.randomUUID()`. */
  generator?: (request: Request) => string;
}

const SAFE_REQUEST_ID = /^[\w\-=]+$/;

/**
 * Request id middleware: honors a well-formed inbound id (bounded by
 * `limitLength` and `[\\w\\-=]+`), otherwise generates one; exposes the id as
 * the `requestId` scope variable and sets the response header when absent.
 */
export function createRequestIdMiddleware(options: RequestIdOptions = {}): WinterCgFetchMiddleware {
  const headerName = options.headerName ?? 'X-Request-Id';
  const limitLength = options.limitLength ?? 255;
  return async (request, next) => {
    const inbound = headerName ? request.headers.get(headerName) : null;
    const valid =
      inbound !== null && inbound.length <= limitLength && SAFE_REQUEST_ID.test(inbound);
    const id = valid ? inbound : (options.generator?.(request) ?? globalThis.crypto.randomUUID());
    const scope = boundRequestScope(request);
    if (scope) scope.set('requestId', id);
    const response = await next();
    if (!headerName) return response;
    return withMutableHeaders(response, (headers) => {
      if (!headers.has(headerName)) headers.set(headerName, id);
    });
  };
}

// ── logger ────────────────────────────────────────────────────────────────

/** Options for {@linkcode createLoggerMiddleware}. */
export interface LoggerOptions {
  /** The print function. Default `console.log`. */
  print?: (line: string) => void;
}

function formatElapsed(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

/**
 * Two-line uncolored request logger: `<-- METHOD /path` before `next()`,
 * `--> METHOD /path STATUS elapsed` after. Query strings are never logged by
 * default because they can carry sensitive tokens.
 */
export function createLoggerMiddleware(options: LoggerOptions = {}): WinterCgFetchMiddleware {
  const print = options.print ?? ((line: string) => console.log(line));
  return async (request, next) => {
    const start = performance.now();
    const url = new URL(request.url);
    const target = url.pathname;
    print(`<-- ${request.method} ${target}`);
    try {
      const response = await next();
      print(
        `--> ${request.method} ${target} ${response.status} ${formatElapsed(performance.now() - start)}`,
      );
      return response;
    } catch (error) {
      print(`--> ${request.method} ${target} 500 ${formatElapsed(performance.now() - start)}`);
      throw error;
    }
  };
}

// ── cors ──────────────────────────────────────────────────────────────────

/** Options for {@linkcode createCorsMiddleware} — the surface the generated entry emits. */
export interface CorsOptions {
  /** The `Access-Control-Allow-Origin` value: one origin, a list, or a resolver returning an origin or undefined. */
  origin?: string | string[] | ((origin: string) => string | undefined | null);
  /** The `Access-Control-Allow-Methods` list. */
  allowMethods?: string[];
  /** The `Access-Control-Allow-Headers` list. */
  allowHeaders?: string[];
  /** The `Access-Control-Expose-Headers` list. */
  exposeHeaders?: string[];
  /** Emits `Access-Control-Allow-Credentials: true`. */
  credentials?: boolean;
  /** Emits `Access-Control-Max-Age` on preflights. */
  maxAge?: number;
}

function appendVary(headers: Headers, ...tokens: readonly string[]): void {
  const current = headers.get('Vary');
  if (current && current.split(',').some((token) => token.trim() === '*')) return;
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const part of [...(current ? current.split(',') : []), ...tokens]) {
    const token = part.trim();
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(token);
  }
  if (merged.length) headers.set('Vary', merged.join(', '));
}

/**
 * CORS middleware: reflects allowed origins, answers preflight OPTIONS with
 * 204 (403 for disallowed origins), delegates non-preflight OPTIONS, and
 * appends Vary. Credentials with a wildcard origin throw at construction.
 */
export function createCorsMiddleware(options: CorsOptions = {}): WinterCgFetchMiddleware {
  const originOption = options.origin ?? '*';
  const wildcardOrigin =
    originOption === '*' || (Array.isArray(originOption) && originOption.includes('*'));
  if (options.credentials && wildcardOrigin) {
    throw new OpenElementError(
      'Credentialed CORS requires explicit origins and cannot use wildcard "*"',
      {
        code: 'OE_CORS_CREDENTIALS_WILDCARD',
        phase: 'validation',
        severity: 'error',
        recoverable: false,
      },
    );
  }
  const allowMethods = (
    options.allowMethods ?? ['GET', 'HEAD', 'PUT', 'POST', 'DELETE', 'PATCH']
  ).join(',');
  const resolveAllowOrigin = (originHeader: string | null): string | undefined => {
    if (typeof originOption === 'function') {
      return originHeader ? (originOption(originHeader) ?? undefined) : undefined;
    }
    if (Array.isArray(originOption)) {
      return originHeader && originOption.includes(originHeader) ? originHeader : undefined;
    }
    if (originOption === '*') return '*';
    if (originHeader === null) return undefined;
    return originOption;
  };

  const wildcardOnly = originOption === '*';

  return async (request, next) => {
    const originHeader = request.headers.get('origin');
    const allowOrigin = resolveAllowOrigin(originHeader);
    const isPreflight =
      request.method.toUpperCase() === 'OPTIONS' &&
      request.headers.has('Access-Control-Request-Method');

    if (isPreflight) {
      if (allowOrigin === undefined) {
        return new Response('Forbidden', {
          status: 403,
          headers: {
            Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
          },
        });
      }
      const headers = new Headers();
      if (allowOrigin) headers.set('Access-Control-Allow-Origin', allowOrigin);
      headers.set('Access-Control-Allow-Methods', allowMethods);
      if (options.allowHeaders && options.allowHeaders.length > 0) {
        headers.set('Access-Control-Allow-Headers', options.allowHeaders.join(','));
      } else {
        const requested = request.headers.get('Access-Control-Request-Headers');
        if (requested) headers.set('Access-Control-Allow-Headers', requested);
      }
      if (options.maxAge !== undefined) {
        headers.set('Access-Control-Max-Age', String(options.maxAge));
      }
      if (options.credentials && allowOrigin) {
        headers.set('Access-Control-Allow-Credentials', 'true');
      }
      if (options.exposeHeaders && options.exposeHeaders.length > 0) {
        headers.set('Access-Control-Expose-Headers', options.exposeHeaders.join(','));
      }
      if (!wildcardOnly) appendVary(headers, 'Origin');
      appendVary(headers, 'Access-Control-Request-Headers');
      return new Response(null, { status: 204, statusText: 'No Content', headers });
    }

    const response = await next();
    return withMutableHeaders(response, (headers) => {
      if (allowOrigin) headers.set('Access-Control-Allow-Origin', allowOrigin);
      if (options.credentials && allowOrigin) {
        headers.set('Access-Control-Allow-Credentials', 'true');
      }
      if (options.exposeHeaders && options.exposeHeaders.length > 0) {
        headers.set('Access-Control-Expose-Headers', options.exposeHeaders.join(','));
      }
      if (!wildcardOnly) appendVary(headers, 'Origin');
    });
  };
}

// ── secure-headers ────────────────────────────────────────────────────────

const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Origin-Agent-Cluster': '?1',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=15552000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'X-Download-Options': 'noopen',
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'X-XSS-Protection': '0',
};

/** Baseline security headers applied post-response; strips `X-Powered-By`, leaves COEP off. */
export function createSecureHeadersMiddleware(): WinterCgFetchMiddleware {
  return async (_request, next) => {
    const response = await next();
    return withMutableHeaders(response, (headers) => {
      headers.delete('X-Powered-By');
      for (const [name, value] of Object.entries(DEFAULT_SECURITY_HEADERS)) {
        if (!headers.has(name)) headers.set(name, value);
      }
    });
  };
}
