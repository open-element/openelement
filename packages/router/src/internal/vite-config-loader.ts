/**
 * Runtime-selected Vite config loader.
 *
 * Vite's `configLoader: 'native'` imports `vite.config.ts` with Node's native
 * TypeScript support. Node 24 enables that by default; Node 22.12 does not,
 * so loading a TypeScript config through the native loader fails with
 * `ERR_UNKNOWN_FILE_EXTENSION`. Vite's standard `bundle` loader (also the
 * Vite CLI default) handles `.ts` configs on every supported Node version.
 *
 * Pick the loader from `process.features.typescript` instead of hardcoding
 * `'native'`, keeping Node 24 behavior unchanged and making the minimum Node
 * 22.12 runtime work without `NODE_OPTIONS`.
 */

export type ViteConfigLoader = 'native' | 'bundle';

/**
 * Map the runtime's TypeScript feature state to Vite's config loader.
 * `false`/`undefined` (no default TypeScript stripping) use `bundle`;
 * `'strip'`/`'transform'` (and any enabled value) use `native`.
 */
export function selectConfigLoader(typescript: unknown): ViteConfigLoader {
  return typescript ? 'native' : 'bundle';
}

/** The config loader for this runtime (`process.features.typescript`). */
export function defaultViteConfigLoader(): ViteConfigLoader {
  const features = (process as unknown as { features?: { typescript?: unknown } }).features;
  return selectConfigLoader(features?.typescript);
}
