/**
 * module-specifier.ts - Filesystem path to Vite module specifier conversion.
 *
 * Island and route scanning produces absolute filesystem paths via node:path.
 * On Windows those paths contain backslashes and a drive letter
 * (`C:\proj\app\components\x.tsx`), which are neither valid module specifiers nor
 * valid URL paths: Vite cannot resolve a bare `C:/...` import, and the island
 * specifier validator rejects drive-letter paths as URL schemes (#460).
 *
 * A file under the Vite root uses a root-relative specifier on every platform.
 * This keeps the installation directory, which may contain spaces, out of the
 * validated import. Outside the root, POSIX paths keep their absolute spelling
 * and Windows drive paths use Vite's `/@fs/` convention.
 */

import { normalizeSeparators } from '@openelement/element/internal/build-utils';

const WINDOWS_DRIVE_PATH_RE = /^[A-Za-z]:\//;

/**
 * Convert an absolute filesystem path into a Vite-resolvable module specifier.
 *
 * Pure string logic: both inputs may use either separator style, so Windows
 * forms can be tested on any host.
 */
export function fsPathToModuleSpecifier(absolutePath: string, root: string): string {
  const path = normalizeSeparators(absolutePath);
  const normalizedRoot = normalizeSeparators(root).replace(/\/+$/, '');
  if (path.startsWith(`${normalizedRoot}/`)) {
    return path.slice(normalizedRoot.length);
  }
  return WINDOWS_DRIVE_PATH_RE.test(path) ? `/@fs/${path}` : path;
}
