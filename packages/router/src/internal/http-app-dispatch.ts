/**
 * Dispatch for an explicit HTTP application entry.
 *
 * `httpApp` accepts a Hono app as the default export — the default and
 * documented form — and keeps the plain `({ req, env, platform }) => Response`
 * WinterCG handler as an optional thin layer. Development, production dispatch
 * and prerender all go through this one adapter so the entry contract cannot
 * drift between them.
 */

/** The request event handed to the optional plain WinterCG application handler. */
export interface HttpAppEvent {
  req: Request;
  env?: Record<string, unknown>;
  platform?: unknown;
}

/** Plain WinterCG application handler: the optional thin layer. */
export type HttpAppHandler = (event: HttpAppEvent) => Response | Promise<Response>;

/**
 * A framework application exposing the Hono fetch contract (`new Hono()` has
 * `.fetch(request, env?, platform?)`). Keeping this structural is what lets a
 * different framework be swapped in later without changing the dispatcher.
 */
export interface HttpFetchApp {
  fetch: (
    request: Request,
    env?: Record<string, unknown>,
    platform?: unknown,
  ) => Response | Promise<Response>;
}

/** What an `httpApp` server module may export as its default application. */
export type HttpAppExport = HttpAppHandler | HttpFetchApp;

export function isHttpFetchApp(value: unknown): value is HttpFetchApp {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { fetch?: unknown }).fetch === 'function'
  );
}

/** True for either supported application default export. */
export function isHttpAppExport(value: unknown): value is HttpAppExport {
  return typeof value === 'function' || isHttpFetchApp(value);
}

/**
 * Invoke an application default export for one request. A Hono app receives
 * `(request, env, platform)`; a plain handler receives the event object with
 * the same three fields. Unknown exports fail with an actionable TypeError.
 */
export async function dispatchHttpApp(
  app: unknown,
  request: Request,
  context: { env?: Record<string, unknown>; platform?: unknown } = {},
): Promise<Response> {
  if (typeof app === 'function') {
    return await (app as HttpAppHandler)({
      req: request,
      env: context.env,
      platform: context.platform,
    });
  }
  if (isHttpFetchApp(app)) return await app.fetch(request, context.env, context.platform);
  throw new TypeError(
    'Expected a default Hono app (.fetch) or WinterCG handler in the HTTP application',
  );
}
