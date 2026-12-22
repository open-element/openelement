/**
 * Dispatch for an explicit HTTP application entry.
 *
 * The default public boundary is a plain WinterCG fetch handler:
 * `(request, env?, platform?) => Response | Promise<Response>`. A framework
 * application exposing `.fetch` (a Hono app, or any `.fetch` framework) is
 * accepted as an escape hatch and called as `app.fetch(request, env, platform)`.
 * Development, production dispatch and prerender all go through this one
 * adapter so the entry contract cannot drift between them.
 */

/** Plain WinterCG application handler: the default thin layer. */
export type HttpAppHandler = (
  request: Request,
  env?: Record<string, unknown>,
  platform?: unknown,
) => Response | Promise<Response>;

/**
 * A framework application exposing the fetch contract (`new Hono()` has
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
 * Invoke an application default export for one request. A plain handler and a
 * `.fetch` framework app both receive `(request, env, platform)`. Unknown
 * exports fail with an actionable TypeError.
 */
export async function dispatchHttpApp(
  app: unknown,
  request: Request,
  context: { env?: Record<string, unknown>; platform?: unknown } = {},
): Promise<Response> {
  if (typeof app === 'function') {
    return await (app as HttpAppHandler)(request, context.env, context.platform);
  }
  if (isHttpFetchApp(app)) return await app.fetch(request, context.env, context.platform);
  throw new TypeError(
    'Expected a default WinterCG fetch handler or a framework app with .fetch in the HTTP application',
  );
}
