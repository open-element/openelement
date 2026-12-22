/**
 * @openelement/router/hono — the single Hono adapter (#1560).
 *
 * Hono is a regular dependency of `@openelement/router` and the default HTTP
 * framework for explicit HTTP applications: `httpApp` accepts a Hono app
 * default export directly, and the generated Framework Mode runtime composes
 * on Hono behind its WinterCG facade. This subpath remains for the case where
 * a host wants to mount a plain WinterCG handler inside its own Hono app:
 * pass the handler through the explicit context bridge shown below. Plain
 * Route Mode matching and `@openelement/router/http` never import Hono.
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
