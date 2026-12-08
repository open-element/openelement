/**
 * ONE spelling of the MDX virtual module id (DUP-08).
 *
 * `plugin-mdx` remaps every resolved `.mdx` route to a virtual `.tsx` module id
 * so the compiled-element transform and oxc's TS stripping apply:
 *
 *   /app/routes/docs/intro.mdx  →  \0open-mdx:/app/routes/docs/intro.mdx.tsx
 *
 * That id is a PROTOCOL between four writers/readers, and none of them may own a
 * private copy of the spelling:
 *
 * - the resolver (`plugin-mdx.ts`) BUILDS it from the resolved file path;
 * - the loader and the transform DERIVE the real path back from it;
 * - the dev watcher (`plugin-watch.ts`) recognises the ids of a changed `.mdx`
 *   route to invalidate the stale compiled page;
 * - the component-declaration reader and the generated-element site resolver
 *   (`component-declaration.ts`, `generated-element-site.ts`) map an id back to
 *   the `.mdx` file whose declared tag they need.
 *
 * Before this module the prefix/suffix were written in three places (the plugin,
 * the declaration reader, and raw literals in the watcher), so a spelling change
 * in one had no compiler help in the others. The id is not a path any filesystem
 * convention can anchor, so the round trip is the only identity the consumers
 * share: build and parse live here, together.
 */

/** The prefix of one MDX virtual module id (`\0` marks it virtual to Vite). */
export const MDX_VIRTUAL_MODULE_PREFIX = '\0open-mdx:';

/** The virtual module's extension; the id is the `.mdx` path plus this suffix. */
export const MDX_VIRTUAL_MODULE_SUFFIX = '.tsx';

/**
 * The virtual module id for one resolved `.mdx` file path.
 *
 * The path is stored VERBATIM (the resolver's own spelling); the parser answers
 * the same bytes back, and no consumer may normalize one side only.
 */
export function mdxVirtualModuleId(sourcePath: string): string {
  return `${MDX_VIRTUAL_MODULE_PREFIX}${sourcePath}${MDX_VIRTUAL_MODULE_SUFFIX}`;
}

/**
 * The real `.mdx` file path behind one MDX virtual module id, or undefined for
 * anything else (a plain path, another `\0` virtual id, a truncated id).
 */
export function mdxVirtualSourcePath(moduleId: string): string | undefined {
  if (
    !moduleId.startsWith(MDX_VIRTUAL_MODULE_PREFIX) ||
    !moduleId.endsWith(MDX_VIRTUAL_MODULE_SUFFIX)
  ) {
    return undefined;
  }
  return moduleId.slice(MDX_VIRTUAL_MODULE_PREFIX.length, -MDX_VIRTUAL_MODULE_SUFFIX.length);
}
