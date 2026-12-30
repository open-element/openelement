import * as nodeModule from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { resolve } from 'import-meta-resolve';
import { pkgUpSync } from 'pkg-up';

// Used only in the staged Node 22 experiment. Package-scope edge cases still
// require parity checks against Node's native resolver.
export function findPackageJSON(specifier, base) {
  if (nodeModule.findPackageJSON) return nodeModule.findPackageJSON(specifier, base);
  const url = new URL(
    String(specifier).startsWith('file:') ? String(specifier) : resolve(specifier, String(base)),
  );
  const path = fileURLToPath(url);
  return pkgUpSync({ cwd: url.pathname.endsWith('/') ? path : dirname(path) });
}
