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
  readonly environments: ReadonlySet<object>;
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
