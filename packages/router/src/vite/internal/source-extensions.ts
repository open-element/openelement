/**
 * source-extensions.ts — the ONE source-module spelling vocabulary.
 *
 * Six hand-written predicates used to answer "does this spelling name a source
 * module?" in the local-import resolvers (the client build graph, the
 * server-component host, the module walk, the dev watcher's recipe trigger, the
 * route scanner's enhanced-form follow, and the page-component probe). Their
 * extension sets had drifted — `.mts`/`.cts` were invisible to three of them,
 * and `.mjs`/`.cjs` was invisible to two — so a module the bundler resolves as
 * authored source could be read by one scanner and silently skipped by another
 * that asked the same question with a shorter list (DUP-03). This module states
 * the vocabulary once; the resolvers read it, and a fixture test pins every
 * extension, including the module-kind-specific `.mts`/`.cts` spellings.
 *
 * - {@link SOURCE_MODULE_EXTENSIONS} is the canonical list, and its order is
 *   the probe preference for an extensionless specifier: TS first, then JS,
 *   each family in its CommonJS/ESM spelling order after the plain spelling.
 * - {@link isSourceModulePath} answers the predicate for a clean path spelling.
 *   A Vite module id can carry a `?query`/`#fragment`; a caller holding one
 *   strips it first (`id.split('?', 1)[0]`) — this predicate never guesses
 *   what part of a spelling is a query.
 * - {@link stripSourceModuleExtension} strips one trailing source extension:
 *   the shared form of the `replace(/\.(?:…)$/, '')` copies.
 *
 * The predicate is case-sensitive like every resolver it replaced: a
 * differently-cased spelling is a different file on POSIX and the bundler's
 * resolver, not this vocabulary, owns platform-case questions.
 *
 * Declaration outputs (`.d.ts`, `.d.mts`, `.d.cts`) are NOT this vocabulary:
 * declaration closures resolve through their own extension table. A `.d.ts`
 * spelling still ends in `.ts` syntactically and therefore matches here, which
 * is exactly the pre-existing resolver behavior.
 */

/** Every authored source-module extension, in resolution-probe order. */
export const SOURCE_MODULE_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
] as const;

/** One authored source-module extension. */
export type SourceModuleExtension = (typeof SOURCE_MODULE_EXTENSIONS)[number];

const SOURCE_MODULE_EXTENSION_SET: ReadonlySet<string> = new Set(SOURCE_MODULE_EXTENSIONS);

/** Whether a clean path spelling ends in an authored source-module extension. */
export function isSourceModulePath(path: string): boolean {
  const dot = path.lastIndexOf('.');
  return dot > path.lastIndexOf('/') && SOURCE_MODULE_EXTENSION_SET.has(path.slice(dot));
}

/**
 * Strip one trailing source-module extension; a spelling that does not end in
 * one is returned unchanged (the caller's own contract decides what that means).
 */
export function stripSourceModuleExtension(path: string): string {
  const dot = path.lastIndexOf('.');
  if (dot <= path.lastIndexOf('/')) return path;
  const extension = path.slice(dot);
  return SOURCE_MODULE_EXTENSION_SET.has(extension) ? path.slice(0, dot) : path;
}
