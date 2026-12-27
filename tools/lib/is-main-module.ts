import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * `import.meta.main` only exists on newer Node (undefined on the 22.12
 * floor), so entry-point guards must not read it directly: on the floor
 * every `if (import.meta.main)` script silently no-ops. Resolve the
 * entry path instead, following bin symlinks.
 */
export function isMainModule(
  meta: ImportMeta,
  entry: string | undefined = process.argv[1],
): boolean {
  if (typeof meta.main === 'boolean') return meta.main;
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(meta.url));
  } catch {
    return false;
  }
}
