/**
 * @openelement/router/server-runtime — the thin WinterCG facade over Hono.
 *
 * Hono is the generated server entry's HTTP framework: `createWinterCgApp()`
 * owns a real `Hono` app that composes middleware, routes fn-form API mounts,
 * answers unmatched requests through its notFound terminal and contains
 * handler failures through its error handler. This module keeps only the
 * WinterCG authoring contract on top of it:
 *
 * - `_middleware.ts`, `middleware.use` and the generated CSP middleware keep
 *   the dialect-free `(request, next) => Response` shape; `.use()` adapts a
 *   WinterCG middleware into a Hono middleware.
 * - Built-in HTTP middleware (cors, secure headers, request id, logger) are
 *   registered through `.useHono()` and implemented upstream by Hono.
 * - Page/API route records still dispatch through the URLPattern-based
 *   `createHttpRouteMiddleware` (405/Allow, first-match order, middleware
 *   scopes), mounted as one Hono catch-all handler.
 * - `HEAD` is dispatched to Hono as a `GET` clone and the produced answer is
 *   disposed at the boundary: Hono's own HEAD shortcut drops the body without
 *   cancelling it, and cannot rebuild an opaque `Response.error()` answer.
 * - The per-request {@linkcode OpenElementRequestScope} is the request
 *   mechanics the generated handlers bind (`c` in the emitted wiring): the
 *   request view (`req.raw/path/param/header`), the response-header channel
 *   every framework-set header flows through, the runtime env/platform
 *   binding, the typed variable bag (the CSP nonce), and the response
 *   constructors (`html/text/json/redirect/body`). It never reaches author
 *   contracts: `_middleware.ts` and `middleware.use` see plain
 *   `(request, next)`, API route functions see
 *   `{ request, params, env, platform }`, and renderers see the same narrow
 *   `{ req, get, set }` view the SSG render path always handed them.
 */

import { Hono } from 'hono';
import type { Context, ExecutionContext, MiddlewareHandler } from 'hono';
import {
  createHttpRouteMiddleware,
  disposeHeadResponse,
  type HttpRouteMiddlewareOptions,
  type ServerRouteRecord,
} from '../../../internal/router/http-middleware.ts';
import { mergeChannelHeaders } from './response-channel.ts';

/** The dialect-free fetch middleware the WinterCG author contract speaks. */
export type WinterCgFetchMiddleware = (
  request: Request,
  next: () => Promise<Response>,
) => Promise<Response>;

/** The request view the generated wiring binds as `c.req`. */
export interface RequestScopeRequest {
  /** The underlying WinterCG request (replaceable — the body limit swaps in a buffered twin). */
  raw: Request;
  /** The full request URL string. */
  readonly url: string;
  /** The request pathname. */
  readonly path: string;
  /** The route-match path params (empty outside a match). */
  param(): Record<string, string>;
  /** One request header. */
  header(name: string): string | undefined;
}

/**
 * The per-request scope: one instance per dispatch, bound to its request
 * by the identity registry. Response headers written before the
 * response exists (`header()`) flow into every response the scope
 * constructs.
 */
export interface OpenElementRequestScope {
  readonly req: RequestScopeRequest;
  /**
   * The response-header channel. Headers the handler or the CSP middleware
   * write before a response exists (`Cache-Control`, `Vary`, the security
   * set) land here and merge into every response the scope builds.
   */
  readonly headers: Headers;
  /** The runtime env binding (`fetch(request, env)`). */
  readonly env: Record<string, unknown>;
  /** The host execution context; throws when the host passed none (call sites guard). */
  get executionCtx(): unknown;
  /** Writes one response header on the channel (set by default, append opt-in). */
  header(name: string, value: string, options?: { append?: boolean }): void;
  /** Reads one typed variable (e.g. `cspNonce`). */
  get(key: string): unknown;
  /** Writes one typed variable. */
  set(key: string, value: unknown): void;
  /** `application/json` response starting from the channel headers. */
  json(object: unknown, status?: number, headers?: Record<string, string>): Response;
  /** `text/plain; charset=UTF-8` response starting from the channel headers. */
  text(text: string, status?: number, headers?: Record<string, string>): Response;
  /** `text/html; charset=UTF-8` response starting from the channel headers. */
  html(html: string, status?: number, headers?: Record<string, string>): Response;
  /** Redirect response (`Location` + status, default 302). */
  redirect(location: string, status?: number): Response;
  /** Raw-body response starting from the channel headers. */
  body(data: BodyInit | null, status?: number, headers?: Record<string, string>): Response;
}

const TEXT_PLAIN = 'text/plain; charset=UTF-8';
const TEXT_HTML = 'text/html; charset=UTF-8';
const htmlEncoder = new TextEncoder();

type DocumentParts = { prefix: string; suffix: string };

// Finish rendering and document validation before committing headers. Explicit
// statuses belong to actions and error pages, which keep the channel's no-store.
export function documentResponse(
  scope: OpenElementRequestScope,
  html: string,
  parts: DocumentParts,
  status?: number,
): Response {
  const body = htmlBody(html, parts);
  if (status !== undefined) return scope.body(body, status, { 'Content-Type': TEXT_HTML });
  const response = scope.body(body, 200, {
    'Content-Type': TEXT_HTML,
    'Cache-Control': 'private, no-cache',
  });
  scope.header('Cache-Control', 'private, no-cache');
  return response;
}

// Byte streams have zero high water mark. Pull one bounded chunk per read so
// HEAD disposal and cancellation never encode the remaining document.
function htmlBody(html: string, parts?: DocumentParts): BodyInit {
  if (typeof html !== 'string') return parts ? parts.prefix + html + parts.suffix : html;
  const segments: string[] = [];
  if (parts?.prefix) segments.push(parts.prefix);
  if (html) segments.push(html);
  if (parts?.suffix) segments.push(parts.suffix);
  if (!segments.length) return '';
  return new ReadableStream({
    type: 'bytes',
    pull(controller) {
      const segment = segments[0]!;
      let end = 128 * 1024; // UTF-16 units, at most 384 KiB of UTF-8
      // Document boundaries are ASCII whitespace. Avoid splitting pairs inside a segment.
      if (end < segment.length && (segment.charCodeAt(end - 1) & 0xfc00) === 0xd800) end--;
      controller.enqueue(htmlEncoder.encode(segment.slice(0, end)));
      if (end < segment.length) segments[0] = segment.slice(end);
      else segments.shift();
      if (!segments.length) controller.close();
    },
  });
}

/**
 * Creates one per-request scope. Exported for the generated wiring's test
 * harnesses; {@linkcode WinterCgApp.fetch} creates and binds one per
 * dispatch.
 */
export function createRequestScope(
  request: Request,
  env: Record<string, unknown> = {},
  platform?: unknown,
): OpenElementRequestScope {
  const channel = new Headers();
  const variables = new Map<string, unknown>();
  const params: Record<string, string> = {};
  const scope: OpenElementRequestScope = {
    req: {
      raw: request,
      url: request.url,
      path: new URL(request.url).pathname,
      param: () => scopeParams.get(scope) ?? params,
      header: (name) => request.headers.get(name) ?? undefined,
    },
    headers: channel,
    env,
    get executionCtx() {
      if (platform === undefined) {
        throw new TypeError('This request has no execution context.');
      }
      return platform;
    },
    header: (name, value, options) => {
      if (value === undefined) channel.delete(name);
      else if (options?.append) channel.append(name, value);
      else channel.set(name, value);
    },
    get: (key) => variables.get(key),
    set: (key, value) => {
      variables.set(key, value);
    },
    json: (object, status = 200, headers) =>
      new Response(JSON.stringify(object) ?? '', {
        status,
        headers: withChannelHeaders(channel, { 'Content-Type': 'application/json' }, headers),
      }),
    text: (text, status = 200, headers) =>
      new Response(text, {
        status,
        headers: withChannelHeaders(channel, { 'Content-Type': TEXT_PLAIN }, headers),
      }),
    html: (html, status = 200, headers) =>
      new Response(htmlBody(html), {
        status,
        headers: withChannelHeaders(channel, { 'Content-Type': TEXT_HTML }, headers),
      }),
    redirect: (location, status = 302) =>
      new Response(null, {
        status,
        headers: withChannelHeaders(channel, { Location: location }),
      }),
    body: (data, status = 200, headers) =>
      new Response(data, { status, headers: withChannelHeaders(channel, undefined, headers) }),
  };
  return scope;
}

/**
 * Builds one response Headers instance: a copy of the channel, overlaid by
 * the constructor default (content type) and then the explicit per-call
 * headers — the explicit call wins, the channel supplies everything the
 * call did not set.
 */
function withChannelHeaders(
  channel: Headers,
  defaults: Record<string, string> | undefined,
  explicit?: Record<string, string>,
): Headers {
  const headers = new Headers(channel);
  if (defaults) for (const [name, value] of Object.entries(defaults)) headers.set(name, value);
  if (explicit) for (const [name, value] of Object.entries(explicit)) headers.set(name, value);
  return headers;
}

/** A fn-form API handler: the `(ctx) => Response` form an API route module default-exports. */
export type ApiRouteFunction = (
  request: Request,
  scope: OpenElementRequestScope,
) => Response | Promise<Response>;

/** The internal WinterCG app: the composition surface the generated entry wires. */
export interface WinterCgApp {
  /** Registers a WinterCG middleware, optionally path-scoped (`'*'`, `'/p/*'`, or a bare `'/p'`). */
  use(pattern: string, middleware: WinterCgFetchMiddleware): void;
  /**
   * Registers Hono middleware directly on the app (the built-in HTTP
   * middleware: `cors`, `secureHeaders`, `requestId`, `logger`). Same path
   * scope semantics as {@linkcode use}.
   */
  useHono(pattern: string, ...middleware: MiddlewareHandler[]): void;
  /** Registers the route layer after direct mounts and before the terminal. */
  route(middleware: WinterCgFetchMiddleware): void;
  /**
   * Registers the ordered route records as the app's one strict route layer
   * (the URLPattern matcher owns 405/Allow and first-match order). Returns
   * the build-time route lookup the SSG entry exports.
   */
  route(
    records: readonly ServerRouteRecord[],
    options?: HttpRouteMiddlewareOptions,
  ): ((url: URL) => string | undefined) | undefined;
  /** Mounts a fn-form API handler at a path — every method reaches it, params resolve from the match. */
  all(path: string, handler: ApiRouteFunction): void;
  /** The 404 terminal: invoked when no middleware or mount produced a response. */
  notFound(
    handler: (request: Request, scope: OpenElementRequestScope) => Response | Promise<Response>,
  ): void;
  /** The dispatch: the Hono-composed chain over one request. Never rejects. */
  fetch(request: Request, env?: Record<string, unknown>, platform?: unknown): Promise<Response>;
  /** `Request`-convenience dispatch (the SSG prerender and test harnesses). */
  request(
    input: string | URL | Request,
    init?: RequestInit,
    env?: Record<string, unknown>,
  ): Promise<Response>;
  /** The per-request scope accessor the generated handlers bind (`__requestScope`). */
  requestScope(request: Request): OpenElementRequestScope | undefined;
  /** The fn-form mounts (the SSG prerender's page-discovery exclusion set). */
  readonly routes: ReadonlyArray<{ method: 'ALL'; path: string }>;
}

/**
 * The per-request scope registry: one binding per dispatch, keyed by
 * request identity. The app's dispatch binds; the generated handlers and
 * the built-in middleware read. A Request body can be read once, so one
 * scope per request object is sound.
 */
const boundScopes = new WeakMap<Request, OpenElementRequestScope>();

/** The scope accessor the generated handlers and built-in middleware share. */
export function boundRequestScope(request: Request): OpenElementRequestScope | undefined {
  return boundScopes.get(request);
}

/**
 * Route-match path params, bound per scope: the fn-form mount layer sets
 * them from its Hono route match right before the handler runs; every other
 * request reads the empty record.
 */
const scopeParams = new WeakMap<object, Record<string, string>>();

/**
 * Creates the WinterCG app facade one generated entry assembles. A real Hono
 * app owns composition: registrations land on Hono as they happen, in
 * registration order, and Hono's notFound/error handlers own the terminal
 * and the contained 500.
 */
export function createWinterCgApp(): WinterCgApp {
  const hono = new Hono();
  const mounts: Array<{ method: 'ALL'; path: string }> = [];
  let routeLayer: WinterCgFetchMiddleware | undefined;
  let routeMounts: ReadonlyArray<{ method: 'ALL'; path: string }> = [];
  let routeRegistered = false;

  // Maps the request Hono dispatches to the caller's request: HEAD runs
  // through Hono as a GET clone (so Hono neither drops the body uncancelled
  // nor tries to rebuild an opaque answer) while author code still receives
  // the original HEAD request.
  const routedOriginals = new WeakMap<Request, Request>();
  const originalRequest = (request: Request): Request => routedOriginals.get(request) ?? request;
  const scopeOf = (request: Request): OpenElementRequestScope | undefined =>
    boundScopes.get(request) ?? boundScopes.get(originalRequest(request));

  // Hono's compose ignores a returned Response once the context is finalized
  // (after next()); assigning c.res makes a replaced or short-circuited
  // WinterCG answer win. An answer returned unchanged after next() keeps the
  // response identity Hono already holds.
  const finishAdapted = (context: Context, response: Response | undefined): void => {
    if (response === undefined) return;
    if (!context.finalized) {
      context.res = response;
      return;
    }
    if (response !== context.res) context.res = response;
  };

  /** Adapts one WinterCG `(request, next)` middleware into a Hono middleware. */
  const adaptMiddleware = (middleware: WinterCgFetchMiddleware): MiddlewareHandler => {
    return async (c, next) => {
      const request = originalRequest(c.req.raw);
      const response = await middleware(request, async () => {
        await next();
        return c.res;
      });
      finishAdapted(c, response);
    };
  };

  /** Adapts one fn-form API mount into a Hono every-method handler. */
  const adaptMount = (handler: ApiRouteFunction): MiddlewareHandler => {
    return async (c) => {
      const request = originalRequest(c.req.raw);
      const scope = scopeOf(request);
      if (!scope) return internalError();
      scopeParams.set(scope, c.req.param());
      return await handler(request, scope);
    };
  };

  // The route layer is mounted once as a Hono catch-all; later route()
  // calls replace the layer (the app owns exactly one strict route layer).
  const routeCatchAll: MiddlewareHandler = async (c, next) => {
    const layer = routeLayer;
    if (!layer) {
      await next();
      return;
    }
    const request = originalRequest(c.req.raw);
    const response = await layer(request, async () => {
      await next();
      return c.res;
    });
    finishAdapted(c, response);
  };

  // Hono's error handler owns the contained 500: the host never sees a
  // rejected fetch, and the channel merge at the boundary still applies.
  hono.onError((error, c) => {
    const request = originalRequest(c.req.raw);
    const scope = scopeOf(request);
    const path = scope?.req.path ?? new URL(c.req.url).pathname;
    console.error('[openElement] Unhandled request failure for ' + path + ':', error);
    return new Response('Internal Server Error', {
      status: 500,
      headers: { 'Content-Type': TEXT_PLAIN },
    });
  });

  return {
    use(pattern, middleware) {
      hono.use(pattern, adaptMiddleware(middleware));
    },
    useHono(pattern, ...middleware) {
      hono.use(pattern, ...middleware);
    },
    route(
      layer: WinterCgFetchMiddleware | readonly ServerRouteRecord[],
      options?: HttpRouteMiddlewareOptions,
    ) {
      if (!routeRegistered) {
        routeRegistered = true;
        hono.all('*', routeCatchAll);
      }
      if (typeof layer === 'function') {
        routeMounts = [];
        routeLayer = layer;
        return;
      }
      const dispatchRoutes = createHttpRouteMiddleware(layer, options);
      routeLayer = dispatchRoutes;
      routeMounts = layer
        .filter(({ handlers }) => typeof handlers === 'function')
        .map(({ path }) => ({ method: 'ALL' as const, path }));
      return dispatchRoutes.matchRouteId;
    },
    all(path, handler) {
      mounts.push({ method: 'ALL', path });
      hono.all(path, adaptMount(handler));
    },
    notFound(handler) {
      hono.notFound(async (c) => {
        const request = originalRequest(c.req.raw);
        const scope = scopeOf(request);
        return scope ? await handler(request, scope) : internalError();
      });
    },
    get routes() {
      return [...mounts, ...routeMounts];
    },
    requestScope: boundRequestScope,
    async fetch(request, env = {}, platform) {
      const scope = createRequestScope(request, env, platform);
      boundScopes.set(request, scope);
      let dispatchRequest = request;
      if (request.method === 'HEAD') {
        // Build a fresh Request instead of `new Request(request, ...)`: a host
        // such as Nitro's Node adapter may hand us a request wrapper/proxy whose
        // private Request brand makes the cloning constructor throw. A HEAD
        // request has no body, so URL + headers carry all the dispatch needs.
        let signal: AbortSignal | undefined;
        try {
          signal = request.signal;
        } catch {
          // A host wrapper may not expose a native signal; HEAD can proceed without it.
        }
        dispatchRequest = new Request(request.url, {
          method: 'GET',
          headers: request.headers,
          signal,
        });
        boundScopes.set(dispatchRequest, scope);
      }
      routedOriginals.set(dispatchRequest, request);
      // Hono owns the dispatch; the boundary merges the channel into the
      // answer and disposes a HEAD answer (cancelling its body). An
      // unexpected rejection outside Hono's own error handler is still
      // contained as a plain-text 500 carrying the channel headers.
      try {
        const response = await hono.fetch(
          dispatchRequest,
          env,
          platform as ExecutionContext | undefined,
        );
        const merged = applyChannelHeaders(response, scope.headers);
        return request.method === 'HEAD' ? disposeHeadResponse(merged) : merged;
      } catch (error) {
        console.error('[openElement] Unhandled request failure for ' + scope.req.path + ':', error);
        const fallback = new Response('Internal Server Error', {
          status: 500,
          headers: { 'Content-Type': TEXT_PLAIN },
        });
        const merged = applyChannelHeaders(fallback, scope.headers);
        return request.method === 'HEAD' ? disposeHeadResponse(merged) : merged;
      }
    },
    request(input, init, env = {}) {
      // Relative paths resolve against http://localhost — the previous
      // composition's convenience form.
      const source = typeof input === 'string' ? new URL(input, 'http://localhost').href : input;
      const request = new Request(source, init);
      return this.fetch(request, env);
    },
  };
}

/** The contained 500 a missing request scope would indicate (an integration bug). */
function internalError(): Response {
  return new Response('Internal Server Error', {
    status: 500,
    headers: { 'Content-Type': TEXT_PLAIN },
  });
}

/**
 * The response-boundary channel merge: the channel wins on every header
 * except content-type (the handler's media type stands), and multi-value
 * set-cookie accumulates. It is the ONE shared merge (`mergeChannelHeaders`)
 * with the boundary's conflict policy.
 */
function applyChannelHeaders(response: Response, channel: Headers): Response {
  return mergeChannelHeaders(response, channel, 'channel-wins');
}
