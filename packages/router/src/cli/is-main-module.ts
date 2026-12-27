import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Node 22 does not expose import.meta.main. Resolve bin symlinks for its fallback. */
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
