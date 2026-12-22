/**
 * Optional thin WinterCG fetch middleware for Route Mode; the pure matching
 * entry is ./router.
 *
 * Hono is the default HTTP framework for explicit HTTP applications (`httpApp`
 * with `createPageHandler`). This subpath is for applications that skip Hono
 * or compose on another host; it imports no framework and stays pure fetch.
 */
import { createHttpRouteMiddleware } from './internal/router/http-middleware.ts';
import type { RouteOptions, RouteRecord } from './router.ts';

/** Route-scoped request context handed to every {@link HttpHandler}. */
export interface HttpRouteContext {
  params: Record<string, string>;
  searchParams: URLSearchParams;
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
}

/**
 * Mount after host middleware/routes; unmatched URLs continue to the host.
 * Optional: a Hono app normally uses Hono's own routes and middleware.
 */
export function createRouteMiddleware(
  records: readonly HttpRouteRecord[],
  options: RouteOptions & {
    methodNotAllowed?: (request: Request, allow: readonly string[]) => Response | Promise<Response>;
  } = {},
): (request: Request, next: () => Promise<Response>) => Promise<Response> {
  return createHttpRouteMiddleware(records, options);
}
