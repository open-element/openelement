/**
 * The virtual client entry id — ONE owner (S3-08).
 *
 * The client build's virtual-entry plugin, the dev island client plugin, the
 * watcher invalidation and the client asset manifest all compare against this
 * module id. Two hand-written definitions and a substring-based manifest
 * lookup used to exist; this module is the single definition and every
 * consumer imports it.
 *
 * Keeping it in its own module also keeps `entry-client-codegen.ts` under the
 * source-size ceiling — the id belongs to the build's virtual-module contract,
 * not to the entry text generator.
 */

/** The virtual client entry specifier the build config hands Vite as its input. */
export const VIRTUAL_CLIENT_ENTRY_ID = 'virtual:open-client-entry';

/**
 * The `\0`-prefixed form the virtual-entry plugin's `resolveId` answers and
 * every module-id consumer (watcher invalidation, manifest entry lookup)
 * compares against.
 */
export const RESOLVED_CLIENT_ENTRY_ID: string = '\0' + VIRTUAL_CLIENT_ENTRY_ID;
