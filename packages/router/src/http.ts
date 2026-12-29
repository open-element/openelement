/**
 * WinterCG HTTP routing entry: standard `Request`/`Response` route records and
 * route middleware. This boundary is framework-neutral and imports no server
 * framework; hosts adapt it by passing `(request, next)` directly.
 *
 * `./http` serves server runtimes without native `URLPattern` (e.g. Node
 * 22.12) because its route middleware loads `./internal/router/url-pattern-init.ts`
 * before any routing table is constructed. The pure native-URLPattern matching
 * core it shares with `./client` lives in `./router.ts` (internal).
 */
import { createHttpRouteMiddleware } from './internal/router/http-middleware.ts';
import type { HttpRouteMiddlewareOptions } from './internal/router/http-middleware.ts';
import type { CsrfOptions } from './internal/router/csrf.ts';
import type { RouteRecord } from './internal/router/url-pattern-router.ts';
export { URLPatternRouter, normalizeRoutePatternForURLPattern } from './router.ts';
export type {
  RouteMatch,
  RouteOptions,
  RoutePattern,
  RoutePatternComponentResult,
  RoutePatternComponents,
  RoutePatternResult,
  RouteRecord,
  RouteResolution,
  URLPatternConstructor,
} from './router.ts';
export type { HttpRouteMiddlewareOptions } from './internal/router/http-middleware.ts';
export type { CsrfOptions } from './internal/router/csrf.ts';

/**
 * Route-scoped request context handed to every {@link HttpHandler}.
 *
 * `url` is the public request URL (`new URL(request.url)`): when a deployment
 * base is configured, the base is stripped for route matching only, so
 * `url`, `searchParams` and `params` describe the request the client actually
 * made while matching stays route-relative.
 */
export interface HttpRouteContext {
  params: Record<string, string>;
  searchParams: URLSearchParams;
  /** Public request URL, including any configured deployment base and query. */
  url: URL;
}

/**
 * Dialect-free WinterCG route handler: return a Response to short-circuit, or
 * `next()` to pass control down the method's handler chain; the last handler's
 * `next` is the host middleware chain's own next.
 */
export type HttpHandler = (
  request: Request,
  context: HttpRouteContext,
  next: () => Promise<Response>,
) => Response | Promise<Response>;

/**
 * A route record for the WinterCG middleware ({@link createRouteMiddleware}):
 * the matching fields of a {@link RouteRecord} plus a per-method handler (or
 * handler chain) map, so one path can answer each HTTP method differently.
 */
export interface HttpRouteRecord extends Omit<RouteRecord, 'methods'> {
  handlers: Readonly<Record<string, HttpHandler | readonly HttpHandler[]>>;
  /**
   * Route-level CSRF policy for non-safe methods: `false` explicitly exempts
   * this route (for example a webhook that authenticates its own credentials);
   * a `CsrfOptions` object replaces the middleware-level `csrf` options here.
   * When present on the matched record, this field wins over both
   * `options.csrfForRoute` and `options.csrf`.
   */
  csrf?: false | CsrfOptions;
}

/**
 * Mount in any WinterCG `fetch(Request)` host middleware chain; unmatched URLs
 * and host-owned paths continue to `next()` untouched. On a matched route:
 *
 * - Explicit method handlers win; `HEAD` without an explicit handler reuses
 *   `GET` and disposes the response body while keeping status and headers;
 * - An explicit `OPTIONS` handler wins, otherwise `OPTIONS` answers 204 with an
 *   `Allow` header listing the route's methods (including `HEAD` when `GET` is
 *   admitted) plus `OPTIONS`;
 * - Other unsupported methods answer 405 with `Allow` (or `methodNotAllowed`);
 * - Non-safe methods are checked against the CSRF policy AFTER route and method
 *   resolution and BEFORE handlers run. Policy precedence is
 *   `record.csrf` > `options.csrfForRoute(...)` result > `options.csrf` >
 *   default same-origin policy; `false` at the winning level exempts the route.
 * - CSRF rejections answer 403 `application/problem+json` (RFC 9457).
 */
export function createRouteMiddleware(
  records: readonly HttpRouteRecord[],
  options: HttpRouteMiddlewareOptions = {},
): (request: Request, next: () => Promise<Response>) => Promise<Response> {
  return createHttpRouteMiddleware(records, options);
}
