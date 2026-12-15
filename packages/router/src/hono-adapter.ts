/**
 * @openelement/router/hono — the single Hono adapter (#1560).
 *
 * The #152 product-router positioning, restored: Hono is an OPTIONAL HTTP
 * adapter, not the generated entry's composition engine. The generated
 * server entry exposes a composed handler with a single context object.
 * Pass it through the explicit context bridge shown below. Browser and
 * non-Hono consumers do not load the optional peer.
 */

import type { OpenElementError } from '@openelement/protocol/errors';
import { disposeHeadResponse } from './internal/router/http-middleware.ts';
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

/**
 * Classify one failed `import('hono')`: only a resolution failure that names
 * `hono` itself means the optional peer is absent. Anything else — a broken
 * install, a failing transitive import, module evaluation throwing — keeps the
 * same cause but reports the load-failure code, so the fix hint cannot send a
 * user to install a package that is already on disk.
 */
function honoLoadError(cause: unknown): OpenElementError {
  if (isMissingPeerError(cause, 'hono')) {
    return serveError(
      AdapterErrorCode.HONO_MISSING,
      'The @openelement/router Hono adapter requires hono (an optional peer of ' +
        '@openelement/router). Install it into your app: add "hono": ">=5.0.0" to the ' +
        'package.json dependencies.',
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
 * Wraps a WinterCG handler in a Hono app: every method and path delegates
 * to the handler with the host's env binding and — when the host runtime
 * provides one — its execution context. Use the generated entry's named
 * handler to include `middleware.use`. It takes one context object as its
 * second argument. The default export is an app object.
 *
 * ```ts
 * import { createHonoAdapter } from '@openelement/router/hono';
 * import { openElementHandler } from './dist/server/entry.js';
 * export default await createHonoAdapter((request, env, platform) =>
 *   openElementHandler(request, { env, platform }),
 * );
 * ```
 *
 * @throws a classifiable `OpenElementError`. A missing optional `hono` peer
 * reports `OE_ADAPTER_HONO_MISSING` and names the package to add; a peer that
 * resolves but throws while loading reports `OE_ADAPTER_HONO_LOAD_FAILED`
 * instead (the user must not be told to install something already present).
 * Both keep the original failure — including a hostile, unprintable thrown
 * value — as `cause`; the message only ever carries the safe description.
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
