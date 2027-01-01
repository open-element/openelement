/**
 * PostCSS, owned by the Compiler package.
 *
 * Router's Native `/vite` style plugins (light-root `@scope` selector
 * projection and critical inline CSS minification) parse CSS with `postcss`.
 * Route Mode, the explicit HTTP entry and the server runtime never load these
 * modules, so the Compiler owns the build-time parser dependency and exposes
 * it here; a Router install without the Native peers carries no PostCSS.
 *
 * B4-12/ADR-0207: `postcss` is an optional peer of `@openelement/element` and
 * is absent from pure runtime installs. The build-time entry loads it at build
 * time and fails closed with an actionable missing-peer diagnostic when the
 * host project has not installed it.
 *
 * Internal: this entry follows the framework version line and is not an
 * author API. Retire it when Router's Native style passes no longer parse CSS
 * directly or move out of `@openelement/router`.
 */
import { createRequire } from 'node:module';
import type postcssApi from 'postcss';

type PostcssApi = typeof postcssApi;

const requirePeer = createRequire(import.meta.url);
const PEER = 'postcss';
const INSTALL_COMMAND = 'npm install --save-dev postcss (or `pnpm add -D postcss`)';

function missingPostcssError(cause: unknown): Error {
  const message =
    `[openElement] Missing optional peer dependency "${PEER}". ` +
    'The OpenElement build-time style passes need PostCSS to scope and minify CSS; ' +
    'pure runtime imports of @openelement/element do not. ' +
    `Install it in this project: ${INSTALL_COMMAND}.`;
  return cause === undefined ? new Error(message) : new Error(message, { cause });
}

let loadedPostcss: PostcssApi | undefined;
let loadError: unknown;
try {
  loadedPostcss = requirePeer(PEER) as PostcssApi;
} catch (error) {
  loadError = error;
}

function createMissingPostcssProxy(): PostcssApi {
  return new Proxy({} as PostcssApi, {
    get(_target, property: string | symbol): unknown {
      if (typeof property === 'symbol' || property === 'then') return undefined;
      throw missingPostcssError(loadError);
    },
  });
}

const postcss: PostcssApi = loadedPostcss ?? createMissingPostcssProxy();

/** The PostCSS root node type re-exported for style passes. */
export type PostcssRoot = postcssApi.Root;

/** Fail closed unless the optional `postcss` peer is installed. */
export function assertPostcssAvailable(): PostcssApi {
  if (loadedPostcss !== undefined) return loadedPostcss;
  throw missingPostcssError(loadError);
}

export { postcss };
