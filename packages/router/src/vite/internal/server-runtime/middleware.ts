/**
 * @openelement/router/server-runtime — thin wrappers over Hono's upstream
 * built-in middleware.
 *
 * The generated entry mounts the built-ins through Hono (`app.useHono`); the
 * implementations live upstream in `hono/cors`, `hono/secure-headers`,
 * `hono/request-id` and `hono/logger`. The wrappers here only bridge the
 * differences between Hono's own `c.res`-based middleware contract and the
 * WinterCG author contract this runtime keeps:
 *
 * - `requestId`: Hono 5.0.0's upstream middleware prepares the response
 *   header with `c.header()` before `next()`, which Hono only folds into
 *   responses built through `c.text()`/`c.json()`. WinterCG handlers return
 *   raw `Response` objects, so the header is applied after `next()` when the
 *   answer does not already carry it, and the id is also exposed through the
 *   per-request WinterCG scope.
 * - `cors` / `secureHeaders`: the upstream middleware mutates
 *   `c.res.headers` directly after `next()`, which throws on an immutable
 *   header guard (`Response.redirect()`, a proxied `fetch()` answer) and on
 *   an opaque answer (`Response.error()`, status 0). The wrapper makes the
 *   finalized answer mutable through {@linkcode withMutableHeaders} before
 *   the upstream middleware runs its post-response phase; an opaque answer
 *   cannot carry headers and passes through untouched.
 * - `logger`: the upstream logger reads `process.env` for its color policy
 *   and may color the status; the generated runtime's documented two-line
 *   format is uncolored (P3: no `process.env` in shipped runtime code), so
 *   the wrapper strips ANSI sequences before printing.
 *
 * No header values, CORS negotiation rules, request-id validation or log
 * formatting are duplicated here — the upstream middleware owns them.
 */

import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import type { Context, MiddlewareHandler, Next } from 'hono';
import { withMutableHeaders } from './response-channel.ts';
import { boundRequestScope } from './wintercg.ts';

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

/**
 * Hono's upstream `requestId` middleware, wrapped for the WinterCG response
 * boundary: the response header lands on raw handler responses too and the id
 * is exposed as the `requestId` scope variable for the rest of the chain.
 */
export function createRequestIdMiddleware(options: RequestIdOptions = {}): MiddlewareHandler {
  const headerName = options.headerName ?? 'X-Request-Id';
  const upstream = requestId({
    limitLength: options.limitLength,
    headerName,
    generator: options.generator
      ? (c) => options.generator!(boundRequestScope(c.req.raw)?.req.raw ?? c.req.raw)
      : undefined,
  });
  return async (c, next) => {
    await upstream(c, async () => {
      const scope = boundRequestScope(c.req.raw);
      const id = c.get('requestId');
      if (scope && typeof id === 'string') scope.set('requestId', id);
      await next();
    });
    const id = c.get('requestId');
    if (!headerName || typeof id !== 'string') return;
    const response = c.res;
    // Opaque answers cannot carry headers and must keep their identity.
    if (response.status === 0 || response.headers.has(headerName)) return;
    // Hono rebuilds an immutable header guard (redirect / proxied fetch)
    // inside c.header(); a mutable answer is edited in place.
    c.header(headerName, id);
  };
}

// ── logger ────────────────────────────────────────────────────────────────

/** Options for {@linkcode createLoggerMiddleware}. */
export interface LoggerOptions {
  /** The print function. Default `console.log`. */
  print?: (line: string) => void;
}

/**
 * Hono's upstream `logger` middleware with its status coloring stripped: the
 * documented `<-- METHOD /path` / `--> METHOD /path 200 12ms` two-line format
 * is uncolored regardless of the host environment's color policy.
 */
export function createLoggerMiddleware(options: LoggerOptions = {}): MiddlewareHandler {
  const print = options.print ?? ((line: string) => console.log(line));
  // Intentional ANSI SGR stripping: the generated runtime format is uncolored.
  // oxlint-disable-next-line no-control-regex
  const ansiSgr = /\x1b\[[0-9;]*m/g;
  return logger((line) => print(line.replace(ansiSgr, '')));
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

/**
 * Hono's upstream `cors` middleware, wrapped so its post-response header
 * writes survive immutable (`Response.redirect()`, proxied `fetch()`) and
 * opaque (`Response.error()`) answers. A preflight is answered upstream
 * before the chain runs; every other request runs the chain first and then
 * lets upstream apply the allow set and `Vary` to the finalized answer.
 */
export function createCorsMiddleware(options: CorsOptions = {}): MiddlewareHandler {
  const upstream = cors(options);
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') return upstream(c, next);
    await runUpstreamAfter(c, next, upstream);
  };
}

// ── secure-headers ────────────────────────────────────────────────────────

/**
 * Hono's upstream `secureHeaders` middleware (the default set already matches
 * the documented names, values, disabled COEP and `X-Powered-By` removal),
 * wrapped for immutable and opaque answers like {@linkcode createCorsMiddleware}.
 */
export function createSecureHeadersMiddleware(): MiddlewareHandler {
  const upstream = secureHeaders();
  return (c, next) => runUpstreamAfter(c, next, upstream);
}

// ── shared ────────────────────────────────────────────────────────────────

/**
 * Runs `next()` first, then lets an upstream post-response middleware write
 * its headers onto the finalized answer. `c.res` must be mutable because
 * upstream middleware writes `c.res.headers` directly instead of going
 * through `c.header()`; an opaque answer is skipped (headers unobservable,
 * object identity preserved).
 */
async function runUpstreamAfter(
  context: Context,
  next: Next,
  upstream: MiddlewareHandler,
): Promise<void> {
  await next();
  if (context.res.status === 0) return;
  const response = context.res;
  const mutable = withMutableHeaders(response, (headers) => {
    // Probe the header guard with a write/remove pair; only an immutable
    // guard throws, and withMutableHeaders then rebuilds a mutable copy.
    headers.set('x-openelement-mutable-probe', '');
    headers.delete('x-openelement-mutable-probe');
  });
  if (mutable !== response) context.res = mutable;
  // The upstream middleware's own `next()` is a no-op: the chain already ran.
  await upstream(context, async () => {});
}
