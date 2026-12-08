/**
 * Per-server watcher registration and the pure helpers the dev watcher hooks
 * use (issue #1473 extraction; split out of `plugin-watch.ts` at the source
 * file-size ceiling).
 *
 * Everything here is a value shape or a pure function: the identity-keyed
 * registration shape, the module-graph invalidation helpers, the local-closure
 * key memo and the watcher's closed-state probe. The hook lifecycle itself
 * (configureServer / closeBundle) stays in `plugin-watch.ts`.
 */

import type { ViteDevServer } from 'vite';
import { realPathKey } from './real-path-key.ts';

/** POSIX spelling of a path for segment tests (Windows separators are not `/`). */
const posixSpelling = (path: string): string => path.replace(/\\/g, '/');

/** Whether a real path carries a `node_modules` segment. */
export const isInsideNodeModules = (path: string): boolean =>
  posixSpelling(path).split('/').includes('node_modules');

/** Key the latest scan's local source closure once, rather than on every edit. */
export function localSourceKeys(
  files: () => readonly string[] | undefined,
): () => ReadonlySet<string> {
  let last: readonly string[] | undefined;
  let keys = new Set<string>();
  return () => {
    const current = files();
    if (current !== last) {
      last = current;
      keys = new Set(current?.filter((file) => !isInsideNodeModules(file)).map(realPathKey));
    }
    return keys;
  };
}

/** One dev server's live watcher hook set, keyed by the `ViteDevServer` identity. */
export interface WatchRegistration {
  /**
   * Installed only after the initial package scan resolves. A close that lands
   * while that scan is still awaiting finds the placeholder and cancels it.
   */
  dispose: (() => void) | null;
  /**
   * The serve diagnostics scope this server owns (RK-10): a dev write has no
   * exit report consumer, so the session's records stay empty and disabled.
   * Idempotent, so every close path can release it safely.
   */
  leaveDiagnosticsScope: (() => void) | null;
  /** Set when `closeBundle` has attributed a close to this server. */
  closed: boolean;
}

/**
 * Whether this server's watcher can prove it is closed.
 *
 * Chokidar's `FSWatcher.close()` sets `closed = true` synchronously, and
 * Vite's `server.close()` invokes `watcher.close()` before the plugin
 * container's `closeBundle` (`Promise.allSettled([watcher.close(), ...,
 * environment.close(), ...])`), so by the time this hook runs the outgoing
 * server's flag is already flipped. Vite's `NoopWatcher` (watch disabled)
 * exposes no such field, so `undefined` means "cannot attribute a close to
 * this server".
 */
export function watcherClosedState(server: ViteDevServer): boolean | undefined {
  const closed = (server.watcher as unknown as { closed?: unknown }).closed;
  return typeof closed === 'boolean' ? closed : undefined;
}
