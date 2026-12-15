import type { HttpHandler, HttpRouteContext, HttpRouteRecord } from '../../http.ts';
import { resolveRouteMethod, URLPatternRouter, type RouteOptions } from './url-pattern-router.ts';

function runHandlers(
  handlers: readonly HttpHandler[],
  request: Request,
  context: HttpRouteContext,
  next: () => Promise<Response>,
  index = 0,
): Promise<Response> {
  return index < handlers.length
    ? Promise.resolve(
        handlers[index](request, context, () =>
          runHandlers(handlers, request, context, next, index + 1),
        ),
      )
    : next();
}

/** Generated entries also register a function that receives every method. */
export type ServerRouteRecord =
  | HttpRouteRecord
  | (Omit<HttpRouteRecord, 'handlers'> & { handlers: HttpHandler });

export type HttpRouteMiddlewareOptions = RouteOptions & {
  methodNotAllowed?: (request: Request, allow: readonly string[]) => Response | Promise<Response>;
};

/**
 * The one HEAD disposal (RFC 9110 §9.3.2): a HEAD answer keeps the status,
 * statusText and headers and carries no body. Both dispatch paths of the
 * server runtime (the `route()` record layer and the fn-form `all()` mount)
 * delegate here — there is no second owner.
 *
 * An opaque answer (`status` 0 — `Response.error()` or an opaqueredirect) is
 * the one answer a HEAD dispatch cannot dispose: status 0 is outside the
 * `Response` constructor's range, so the rebuild throws `RangeError` and the
 * app's dispatch guard would turn the HEAD answer into a 500. It carries no
 * observable body and passes as the same object.
 */
export function disposeHeadResponse(response: Response): Response {
  if (response.status === 0) return response;
  // Start producer cleanup while the original body is still available.
  // Cleanup may reject or remain pending, so it cannot gate the HEAD answer.
  void response.body?.cancel().catch(() => {});
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export function createHttpRouteMiddleware(
  records: readonly ServerRouteRecord[],
  options: HttpRouteMiddlewareOptions = {},
): ((request: Request, next: () => Promise<Response>) => Promise<Response>) & {
  matchRouteId: (url: URL) => string | undefined;
} {
  const routes = records.map(({ handlers, ...record }) => {
    if (typeof handlers === 'function') return { ...record, handlers: [handlers] };
    const methods: string[] = [];
    const dispatch = new Map<string, HttpHandler[]>();
    for (const [name, handler] of Object.entries(handlers)) {
      const method = name.toUpperCase();
      if (dispatch.has(method)) {
        throw new TypeError(`Duplicate ${method} handler for ${record.id ?? record.path}`);
      }
      if (!/^[!#$%&'*+.^_`|~0-9A-Z-]+$/.test(method)) {
        throw new TypeError(`Invalid HTTP method: ${name}`);
      }
      methods.push(method);
      dispatch.set(method, typeof handler === 'function' ? [handler] : [...handler]);
      if (!dispatch.get(method)?.length) {
        throw new TypeError(`Empty ${method} handler for ${record.path}`);
      }
    }
    if (!methods.length) throw new TypeError(`No handlers for ${record.path}`);
    return { ...record, methods, dispatch };
  });
  const table = new URLPatternRouter(routes, undefined, options);
  const dispatch = async (request: Request, next: () => Promise<Response>): Promise<Response> => {
    const url = new URL(request.url);
    const match = table.match(url);
    if (!match) return next();
    const { route } = match;
    const finish = (response: Response) =>
      request.method === 'HEAD' ? disposeHeadResponse(response) : response;
    let handlers: readonly HttpHandler[];
    if ('handlers' in route) {
      handlers = route.handlers;
    } else {
      const resolution = resolveRouteMethod(match, request.method);
      if (resolution.kind === 'method-not-allowed') {
        return finish(
          options.methodNotAllowed
            ? await options.methodNotAllowed(request, resolution.allow)
            : new Response('Method Not Allowed', {
                status: 405,
                headers: {
                  'Content-Type': 'text/plain; charset=UTF-8',
                  Allow: resolution.allow.join(', '),
                },
              }),
        );
      }
      handlers = route.dispatch.get(resolution.method)!;
    }
    const context: HttpRouteContext = {
      params: match.params,
      searchParams: match.searchParams,
      url,
    };
    return finish(await runHandlers(handlers, request, context, next));
  };
  return Object.assign(dispatch, { matchRouteId: (url: URL) => table.match(url)?.id });
}
