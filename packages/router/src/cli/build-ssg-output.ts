/**
 * SSG output helpers (extracted from build-ssg.ts).
 *
 * `ssrBundleImportUrl` builds the file:// URL for the dynamic import of the
 * built SSR bundle (#1220/M13: pathToFileURL percent-encodes spaces, `#`, `?`
 * and non-ASCII bytes and handles Windows drive letters). `finalizePureStaticOutput`
 * is the fail-closed #953 boundary: a pure-static build removes the build-time
 * `dist/server` bundle (server code must never ship to static hosting) or fails.
 */

import { rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'pathe';
import { SsrRenderError } from '@openelement/element/internal/build-utils';
import { createLogger } from '@openelement/element/internal/logger';

const log = createLogger('build-ssg');

/**
 * file:// URL for the dynamic import of the built SSR bundle (issue #1220,
 * M13). pathToFileURL percent-encodes spaces, `#`, `?`, and non-ASCII bytes
 * and handles Windows drive letters; string concatenation mis-resolved such
 * project paths. Same correct usage as internal/static-serve.ts.
 */
export function ssrBundleImportUrl(ssrBundlePath: string): string {
  return pathToFileURL(ssrBundlePath).href;
}

/**
 * Finalize a pure-static build's output (#953). The build-time SSR bundle in
 * \`dist/server\` must not survive a build that produced no request-time server
 * entry (no \`renderIntent 'dynamic'\` route and no action): the directory is
 * server code, and static hosting must never serve it. The removal therefore
 * has to be verifiable, not assumed:
 *
 *   - the request-time entry (\`dist/server/index.js\`) keeps the directory as
 *     deployable contract output and nothing is removed;
 *   - an absent directory is reported as nothing-to-remove, never as a removal;
 *   - a removal that raises, or that leaves the directory behind, fails the
 *     build with the underlying error — a stale bundle the build claims to have
 *     removed is exactly the state this boundary exists to prevent.
 *
 * @returns \`true\` only when the directory was present and is gone afterwards.
 */
export async function finalizePureStaticOutput(
  ssrOutDir: string,
  io: {
    exists?: (path: string) => boolean;
    remove?: (path: string) => Promise<void>;
    info?: (message: string) => void;
  } = {},
): Promise<boolean> {
  const exists = io.exists ?? existsSync;
  const remove = io.remove ?? ((path: string) => rm(path, { recursive: true, force: true }));
  const info = io.info ?? ((message: string) => log.info(message));
  if (exists(join(ssrOutDir, 'index.js'))) return false;
  if (!exists(ssrOutDir)) return false;
  let removalError: unknown = null;
  try {
    await remove(ssrOutDir);
  } catch (error) {
    removalError = error;
  }
  if (exists(ssrOutDir)) {
    const cause =
      removalError instanceof Error
        ? removalError
        : new Error(
            removalError === null
              ? 'the directory still exists after fs.rm(recursive, force)'
              : String(removalError),
          );
    throw new SsrRenderError(
      'pure-static build: the build-time SSR bundle (dist/server) could not be removed; ' +
        'server code must never ship to static hosting',
      cause,
    );
  }
  info('Pure-static build: removed build-time SSR bundle (dist/server)');
  return true;
}
