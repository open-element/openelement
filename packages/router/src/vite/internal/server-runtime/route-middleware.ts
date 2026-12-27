/**
 * Route-level middleware composition for generated entries (Beta 3, spec 01).
 *
 * Reuses `composeMiddleware` from `@openelement/router/middleware` (`src/middleware.ts`)
 * so page handlers and API route handlers share one onion/short-circuit/double-next
 * implementation. Page handlers invoke `composeRouteMiddleware` INSIDE their `try`
 * block, so a middleware exception enters the route's error-boundary channel.
 */

import { composeMiddleware } from '../../../middleware.ts';
import type { FetchMiddleware } from '../../../middleware.ts';
import type { HttpHandler, HttpRouteContext } from '../../../http.ts';

/** Keep only callable middleware entries from a `Middleware` or `Middleware[]` export. */
export function normalizeRouteMiddleware(value: unknown): FetchMiddleware[] {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return list.filter((entry): entry is FetchMiddleware => typeof entry === 'function');
}

/**
 * Compose global -> outer-to-inner layout -> page middleware around the page's
 * terminal handler. Short-circuit responses return directly; thrown errors reject
 * unchanged into the caller's `catch` (the route error boundary).
 */
export function composeRouteMiddleware(
  middlewares: readonly unknown[],
  terminal: (request: Request) => Promise<Response>,
): (request: Request) => Promise<Response> {
  const list = normalizeRouteMiddleware(middlewares);
  if (list.length === 0) return terminal;
  return composeMiddleware(list, terminal);
}

/**
 * Wrap an API route's method-handler map so `app/middleware.ts` global middleware
 * runs before every method handler (preserving the inner handler chain and the
 * host `next`). Record-level CSRF in the HTTP dispatcher still runs independently.
 */
export function wrapHttpRouteHandlers(
  handlers: Readonly<Record<string, unknown>>,
  globalMiddleware: unknown,
): Record<string, HttpHandler> {
  const globalList = normalizeRouteMiddleware(globalMiddleware);
  const wrapped: Record<string, HttpHandler> = {};
  for (const [method, value] of Object.entries(handlers)) {
    const chain = (Array.isArray(value) ? value : [value]).filter(
      (entry): entry is HttpHandler => typeof entry === 'function',
    );
    wrapped[method] = (request, context, next) => {
      const runChain = (index: number, req: Request): Promise<Response> => {
        if (index >= chain.length) return next();
        return Promise.resolve(
          chain[index](req, context as HttpRouteContext, () => runChain(index + 1, req)),
        );
      };
      if (globalList.length === 0) return runChain(0, request);
      return composeMiddleware(globalList, (req) => runChain(0, req))(request);
    };
  }
  return wrapped;
}

/**
 * Wrap a `(ctx) => Response` API default-export handler so global middleware
 * runs before it without altering the `(request, context)` call signature the
 * HTTP dispatcher expects for function-valued `handlers` records.
 */
export function wrapHttpRouteFunction(
  handler: (request: Request, context?: unknown) => Response | Promise<Response>,
  globalMiddleware: unknown,
): (request: Request, context?: unknown) => Promise<Response> {
  const globalList = normalizeRouteMiddleware(globalMiddleware);
  return (request, context) => {
    const terminal = (req: Request): Promise<Response> => Promise.resolve(handler(req, context));
    if (globalList.length === 0) return terminal(request);
    return composeMiddleware(globalList, terminal)(request);
  };
}
