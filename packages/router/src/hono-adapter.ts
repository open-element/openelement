/**
 * @openelement/router/hono — thin Hono adapters for the framework-neutral
 * HTTP boundary.
 *
 * Hono is a regular dependency of `@openelement/router` and a replaceable
 * internal/optional engine, not part of OpenElement's public contract. The
 * public boundary stays WinterCG `Request`/`Response`:
 *
 * - `toFetchHandler(app)` turns a Hono app into the thin
 *   `(request, env?, platform?) => Promise<Response>` handler that an explicit
 *   HTTP entry exports by default.
 * - `toHonoHandler(handler)` mounts a framework-neutral OpenElement handler
 *   (for example `createPageHandler(...)`) on a Hono route, deriving the route
 *   context from Hono's context.
 * - `createHonoAdapter(handler)` wraps a plain WinterCG handler in a Hono app
 *   for a host that wants to mount it inside its own Hono application.
 *
 * A Hono app (or any `.fetch` framework object) may also be exported directly
 * as the `httpApp` default export as an escape hatch. Plain Route Mode
 * matching and `@openelement/router/http` never import Hono.
 */

import type { OpenElementError } from '@openelement/protocol/errors';
import type { Handler } from 'hono';
import { disposeHeadResponse } from './internal/router/http-middleware.ts';
import type { HttpHandler, HttpRouteContext } from './http.ts';
import {
  AdapterErrorCode,
  describeError,
  errorCause,
  isMissingPeerError,
  serveError,
} from './internal/error-codes.ts';

/** The three-argument Fetch handler accepted by the Hono adapter. */
export type WinterCgHandler = (
  request: Request,
  env?: Record<string, unknown>,
  platform?: unknown,
) => Promise<Response>;

/** A framework app exposing the fetch contract (`new Hono()` has `.fetch`). */
export interface FetchApplication {
  fetch(
    request: Request,
    env?: Record<string, unknown>,
    platform?: unknown,
  ): Response | Promise<Response>;
}

/**
 * Classify one failed `import('hono')`: only a resolution failure that names
 * `hono` itself means the dependency is absent. Anything else — a broken
 * install, a failing transitive import, module evaluation throwing — keeps the
 * same cause but reports the load-failure code, so the fix hint cannot send a
 * user to install a package that is already on disk. `hono` is a regular
 * Router dependency; "absent" here only describes a broken installation.
 */
function honoLoadError(cause: unknown): OpenElementError {
  if (isMissingPeerError(cause, 'hono')) {
    return serveError(
      AdapterErrorCode.HONO_MISSING,
      'The @openelement/router Hono adapter could not resolve hono, a regular dependency ' +
        'of @openelement/router. Reinstall the package so its dependency is present, or ' +
        'add "hono": ">=5.0.0" to the application package.json dependencies.',
      { cause: errorCause(cause) },
    );
  }
  return serveError(
    AdapterErrorCode.HONO_LOAD_FAILED,
    'The @openelement/router Hono adapter found hono installed but it failed to load: ' +
      `${describeError(cause)}. The original failure is preserved as the cause; fix the ` +
      'broken install (or the transitive import it reports).',
    { cause: errorCause(cause) },
  );
}

/**
 * Adapt a framework-neutral OpenElement request handler to a Hono route
 * handler. The route context is derived from the Hono context: `c.req.raw`,
 * `c.req.param()`, `new URL(c.req.url).searchParams` and that `url`. Hono owns
 * route matching, middleware, `notFound` and error handling; the adapter keeps
 * the OpenElement HEAD discipline by cancelling a HEAD response body before
 * Hono strips it.
 *
 * ```ts
 * import { Hono } from 'hono';
 * import { toHonoHandler } from '@openelement/router/hono';
 * import { createPageHandler } from '@openelement/router/internal/document';
 *
 * const app = new Hono();
 * app.get('/', toHonoHandler(createPageHandler(page, options)));
 * export default toFetchHandler(app);
 * ```
 */
export function toHonoHandler(handler: HttpHandler): Handler {
  return async (c, next) => {
    const request = c.req.raw;
    const url = new URL(c.req.url);
    const route: HttpRouteContext = {
      params: c.req.param(),
      searchParams: url.searchParams,
      url,
    };
    const response = await handler(request, route, async () => {
      await next();
      return c.res;
    });
    return request.method === 'HEAD' && response.body ? disposeHeadResponse(response) : response;
  };
}

/**
 * Turn a framework app (a Hono app or any object with `.fetch`) into the thin
 * WinterCG handler `(request, env?, platform?) => Promise<Response>` that the
 * default explicit HTTP entry exports. The app handles routing, middleware,
 * `notFound` and errors internally; the entry's public surface stays
 * `Request`/`Response`.
 *
 * ```ts
 * // server.js — the default explicit HTTP entry
 * import { Hono } from 'hono';
 * import { toFetchHandler } from '@openelement/router/hono';
 *
 * const app = new Hono();
 * app.get('/', (c) => c.html('<!doctype html><h1>Hello</h1>'));
 * export default toFetchHandler(app);
 * ```
 */
export function toFetchHandler(app: FetchApplication): WinterCgHandler {
  return async (request, env, platform) => await app.fetch(request, env, platform);
}

/**
 * Wraps a WinterCG handler in a Hono app: every method and path delegates
 * to the handler with the host's env binding and — when the host runtime
 * provides one — its execution context. The generated entry's named
 * `openElementHandler` takes `(request, context?)` and includes the
 * configured `middleware.use` chain; the generated default export is already
 * the WinterCG facade over Hono, so a host can also mount it directly.
 *
 * ```ts
 * import { createHonoAdapter } from '@openelement/router/hono';
 * import { openElementHandler } from './dist/server/entry.js';
 * export default await createHonoAdapter((request, env, platform) =>
 *   openElementHandler(request, { env, platform }),
 * );
 * ```
 *
 * @throws a classifiable `OpenElementError`. A broken install where `hono`
 * cannot be resolved reports `OE_ADAPTER_HONO_MISSING` with a reinstall hint;
 * a dependency that resolves but throws while loading reports
 * `OE_ADAPTER_HONO_LOAD_FAILED` instead (the user must not be told to install
 * something already present). Both keep the original failure — including a
 * hostile, unprintable thrown value — as `cause`; the message only ever
 * carries the safe description.
 */
export async function createHonoAdapter(handler: WinterCgHandler): Promise<import('hono').Hono> {
  let hono: typeof import('hono').Hono;
  try {
    ({ Hono: hono } = await import('hono'));
  } catch (cause) {
    throw honoLoadError(cause);
  }
  const app = new hono();
  app.all('*', async (c) => {
    let executionContext: unknown;
    try {
      executionContext = c.executionCtx;
    } catch {
      executionContext = undefined;
    }
    const request = c.req.raw;
    const response = await handler(
      request,
      (c.env ?? {}) as Record<string, unknown>,
      executionContext,
    );
    // Hono drops the body without cancelling it. Generated handlers already return a null body.
    return request.method === 'HEAD' && response.body ? disposeHeadResponse(response) : response;
  });
  return app;
}
