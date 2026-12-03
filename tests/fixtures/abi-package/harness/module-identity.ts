/**
 * Cross-platform module-id / filesystem-path identity for the independent
 * harness (`run-consumer.ts`), kept out of the driver so the win32 rules are
 * unit-testable on any host (the platform is a parameter, the same shape
 * `isVirtualCssShimPath` uses in the compiler's declaration emit).
 *
 * Vite/Rollup module ids are POSIX on every platform (`C:/...` on win32), while
 * the harness's own `join()`/`realpathSync()` paths are native there — and a
 * win32 temp path can be spelled short (`RUNNER~1`) by one lineage and long by
 * the other. Comparing the raw spellings would make the harness read "the
 * build did not transform X" on Windows when it did. Canonicalizing both sides
 * (realpath where the path exists, POSIX separators, win32 case fold) keeps
 * the assertions about the module graph instead of the path spelling.
 */

import { realpathSync } from 'node:fs';

/** The POSIX spelling of a path or module id (Vite ids already are; native paths are not). */
export function toPosixPath(value: string): string {
  return value.replaceAll('\\', '/');
}

/**
 * The one identity a module id and a filesystem path can be compared under:
 * query-stripped, realpath-canonical where the path exists, POSIX-separated,
 * and case-folded on win32 (where the filesystem is case-insensitive).
 *
 * A virtual id (or a path a mutation removed) has no realpath form; it keeps
 * the spelling it was given.
 */
export function moduleIdentity(file: string, platform: NodeJS.Platform = process.platform): string {
  const clean = file.split('?', 1)[0] ?? file;
  let canonical = clean;
  try {
    canonical = realpathSync(clean);
  } catch {
    // Virtual ids, and paths a mutation has removed, keep the given spelling.
  }
  const posix = toPosixPath(canonical);
  return platform === 'win32' ? posix.toLowerCase() : posix;
}
