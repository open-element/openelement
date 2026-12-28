/**
 * Internal WinterCG fetch composition for generated server entries.
 *
 * Hono is the default composition engine inside the WinterCG runtime: it is
 * on by default and encapsulated behind this facade. Authors and generated
 * wiring only see the WinterCG `Request` → `Response` contract; no Hono
 * `Context`, middleware type, or app object crosses this boundary:
 * - `middleware.use`, route `export const middleware`, `app/middleware.ts` and the
 *   generated CSP middleware speak the `(request, next) => Promise<Response>` shape natively.
 * - Layers (`.use`, `.all`, the `.route` layer) execute in registration order, and
 *   built-in middleware (`cors`, `secureHeaders`, `requestId`, `logger`) are plain
 *   WinterCG middleware mounted via `.use`.
 * - Page/API route records dispatch through `createHttpRouteMiddleware`
 *   (405/Allow, first-match order, middleware scopes).
 * - `HEAD` flows through the chain as HEAD (author code sees the real method) and
 *   the boundary disposes the body, preserving status, statusText and headers.
 * - `OpenElementRequestScope` is the per-request view generated handlers bind
 *   (`req.raw/path/param/header`), the response-header channel merged at the
 *   boundary, the runtime env/platform binding, the typed variable bag (CSP
 *   nonce), and the response constructors (`html/text/json/redirect/body`).
 */

import { Hono } from 'hono';
import {
  createHttpRouteMiddleware,
  disposeHeadResponse,
  type HttpRouteMiddlewareOptions,
  type ServerRouteRecord,
} from '../../../internal/router/http-middleware.ts';
import { deploymentBasePath, stripDeploymentBase } from '../../../internal/deployment-base.ts';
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
  base?: string,
): OpenElementRequestScope {
  const channel = new Headers();
  const variables = new Map<string, unknown>();
  const params: Record<string, string> = {};
  const pathname = stripDeploymentBase(new URL(request.url).pathname, deploymentBasePath(base));
  const scope: OpenElementRequestScope = {
    req: {
      raw: request,
      url: request.url,
      // Route-relative path even when the public request URL carries the
      // deployment base: locale derivation and route context stay base-free
      // while the raw Request keeps the public URL for loaders/middleware.
      path: pathname,
      param: () => scopeParams.get(scope) ?? params,
      header: (name) => scope.req.raw.headers.get(name) ?? undefined,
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

/** A fn-form API handler: the `(request, scope) => Response` form mounted via `app.all`. */
export type ApiRouteFunction = (
  request: Request,
  scope: OpenElementRequestScope,
) => Response | Promise<Response>;

/** The internal WinterCG app: the composition surface the generated entry wires. */
export interface WinterCgApp {
  /** Registers a WinterCG middleware, optionally path-scoped (`'*'`, `'/p/*'`, or a bare `'/p'`). */
  use(pattern: string, middleware: WinterCgFetchMiddleware): void;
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
  /** The dispatch: the composed WinterCG chain over one request. Never rejects. */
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
 * the built-in middleware read.
 */
const boundScopes = new WeakMap<Request, OpenElementRequestScope>();

/** The scope accessor the generated handlers and built-in middleware share. */
export function boundRequestScope(request: Request): OpenElementRequestScope | undefined {
  return boundScopes.get(request);
}

/** Route-match path params, bound per scope from the matching mount layer. */
const scopeParams = new WeakMap<object, Record<string, string>>();

/** `*` and `/*` match everything; `/p/*` matches `/p` and below; a bare path is exact. */
function middlewarePatternMatches(pattern: string, pathname: string): boolean {
  if (pattern === '*' || pattern === '/*') return true;
  if (pattern.endsWith('/*')) {
    const base = pattern.slice(0, -2);
    return base === '' || pathname === base || pathname.startsWith(`${base}/`);
  }
  return pathname === pattern;
}

/** Match an `app.all` path pattern (`/api/hello`, `/api/:id`, `/api/:rest{.+}`, `*`) and extract params. */
function matchMountPath(pattern: string, pathname: string): Record<string, string> | null {
  if (pattern === '*' || pattern === '/*') return {};
  // Empty segments are significant: `//a` is a different path from `/a`, and
  // `/a//b` differs from `/a/b` (the URLPattern identity the other entries
  // keep). Splitting without filtering keeps the leading empty segment of
  // every absolute path on both sides, so literals compare segment-for-segment.
  const patternParts = pattern.split('/');
  const pathParts = pathname.split('/');
  const params: Record<string, string> = {};
  let index = 0;
  for (const token of patternParts) {
    if (token === '*' || token === '**') {
      params['0'] = pathParts.slice(index).map(decodeSegment).join('/');
      return params;
    }
    if (index >= pathParts.length) return null;
    if (token.startsWith(':')) {
      const brace = token.indexOf('{');
      const name = token.slice(1, brace === -1 ? undefined : brace);
      const restPattern = brace !== -1 ? token.slice(brace) : '';
      if (restPattern.includes('.+') || restPattern.includes('.*')) {
        const rest = pathParts.slice(index).map(decodeSegment).join('/');
        if (restPattern.includes('.+') && rest === '') return null;
        params[name] = rest;
        return params;
      }
      // A named parameter never captures an empty segment (`/:id` does not
      // match `//`), matching URLPattern.
      if (pathParts[index] === '') return null;
      params[name] = decodeSegment(pathParts[index]!);
    } else if (token !== pathParts[index]) {
      return null;
    }
    index++;
  }
  return index === pathParts.length ? params : null;
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Creates the WinterCG app facade one generated entry assembles. Hono owns
 * composition inside the facade: `.use` and `.all` entries run in registration
 * order, and `notFound` owns the 404 terminal.
 */
export function createWinterCgApp(base?: string): WinterCgApp {
  const deploymentBase = deploymentBasePath(base);
  const routePathOf = (request: Request): string =>
    stripDeploymentBase(new URL(request.url).pathname, deploymentBase);
  // Hono composes the layers in registration order; each OE layer is adapted
  // into one Hono middleware that either answers or calls the guarded next.
  const hono = new Hono();
  const mounts: Array<{ method: 'ALL'; path: string }> = [];
  let routeLayer: WinterCgFetchMiddleware | undefined;
  let routeLayerRegistered = false;
  let routeMounts: ReadonlyArray<{ method: 'ALL'; path: string }> = [];
  let notFoundHandler:
    | ((request: Request, scope: OpenElementRequestScope) => Response | Promise<Response>)
    | undefined;

  const scopeOf = (request: Request): OpenElementRequestScope | undefined =>
    boundScopes.get(request);

  function guardedNext(request: Request, next: () => Promise<void>): () => Promise<Response> {
    let called = false;
    let pending: Promise<Response> | undefined;
    return () => {
      if (called) return Promise.reject(new Error('next() called multiple times'));
      called = true;
      pending = (async () => {
        await next();
        const response = downstreamResponse.get(request);
        if (!response) throw new Error('next() produced no response');
        return response;
      })();
      return pending;
    };
  }

  // The response produced downstream of the current dispatch, handed back
  // through guardedNext so WinterCG middleware sees a real Response.
  const downstreamResponse = new WeakMap<Request, Response>();

  const adapt =
    (layer: (request: Request, next: () => Promise<Response>) => Response | Promise<Response>) =>
    async (c: { req: { raw: Request } }, next: () => Promise<void>): Promise<Response> => {
      const request = c.req.raw;
      const response = await layer(request, guardedNext(request, next));
      downstreamResponse.set(request, response);
      return response;
    };

  hono.onError((error) => {
    throw error;
  });
  hono.notFound(async (c) => {
    const request = c.req.raw;
    const scope = scopeOf(request);
    if (notFoundHandler && scope) {
      const response = await notFoundHandler(request, scope);
      downstreamResponse.set(request, response);
      return response;
    }
    const response = new Response('404 Not Found', {
      status: 404,
      headers: { 'Content-Type': TEXT_PLAIN },
    });
    // Record the terminal answer like every other layer: an upstream
    // middleware awaiting next() must receive this 404 as its downstream
    // response, not fail with 'next() produced no response' (a 500).
    downstreamResponse.set(request, response);
    return response;
  });

  const app: WinterCgApp = {
    use(pattern, middleware) {
      hono.use(
        '*',
        adapt((request, next) => {
          if (!middlewarePatternMatches(pattern, routePathOf(request))) return next();
          return middleware(request, next);
        }),
      );
    },
    route(
      layer: WinterCgFetchMiddleware | readonly ServerRouteRecord[],
      options?: HttpRouteMiddlewareOptions,
    ) {
      if (!routeLayerRegistered) {
        routeLayerRegistered = true;
        hono.use(
          '*',
          adapt((request, next) => {
            if (!routeLayer) return next();
            return routeLayer(request, next);
          }),
        );
      }
      if (typeof layer === 'function') {
        routeMounts = [];
        routeLayer = layer;
        return;
      }
      // Route records and middleware patterns stay route-relative; the
      // optional deployment base is stripped for matching only, so handlers
      // and middleware keep the public Request URL.
      const dispatchRoutes = createHttpRouteMiddleware(layer, {
        ...(options ?? {}),
        deploymentBase,
      });
      routeLayer = (request, next) => dispatchRoutes(request, next);
      routeMounts = layer
        .filter(({ handlers }) => typeof handlers === 'function')
        .map(({ path }) => ({ method: 'ALL' as const, path }));
      return dispatchRoutes.matchRouteId;
    },
    all(path, handler) {
      mounts.push({ method: 'ALL', path });
      hono.use(
        '*',
        adapt((request, next) => {
          const params = matchMountPath(path, routePathOf(request));
          if (params === null) return next();
          const scope = scopeOf(request);
          if (!scope) return internalError();
          scopeParams.set(scope, params);
          return handler(request, scope);
        }),
      );
    },
    notFound(handler) {
      notFoundHandler = handler;
    },
    get routes() {
      return [...mounts, ...routeMounts];
    },
    requestScope: boundRequestScope,
    async fetch(request, env = {}, platform) {
      const scope = createRequestScope(request, env, platform, deploymentBase);
      boundScopes.set(request, scope);
      // A Request object may be dispatched twice; a previous dispatch's
      // recorded answer must never stand in for this one.
      downstreamResponse.delete(request);
      try {
        const composed = await hono.fetch(request, env, platform as never);
        // Prefer the exact Response object the outermost layer returned:
        // Hono may rebuild it (e.g. opaque Response.error() answers must
        // keep their identity through the boundary).
        const response = downstreamResponse.get(request) ?? composed;
        const merged = applyChannelHeaders(response, scope.headers);
        return request.method === 'HEAD' ? disposeHeadResponse(merged) : merged;
      } catch (error) {
        // Hono's response setter rebuilds answers and can throw on opaque
        // (status 0) responses; that exact object still stands. Any other
        // error — including a second next() call after a downstream answer
        // was produced — is a contained 500, never the downstream answer.
        const recorded = downstreamResponse.get(request);
        if (recorded && recorded.status === 0) {
          const merged = applyChannelHeaders(recorded, scope.headers);
          return request.method === 'HEAD' ? disposeHeadResponse(merged) : merged;
        }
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
      const source = typeof input === 'string' ? new URL(input, 'http://localhost').href : input;
      const request = new Request(source, init);
      return this.fetch(request, env);
    },
  };
  return app;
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
