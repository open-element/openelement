/** Guard the retired compiler-generated package manifest lane. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { PackageInfo } from './package-graph.ts';

/**
 * Component packages are compiled at build time through
 * `@openelement/compiler`'s `buildComponentPackage()`; the legacy
 * `src/generated-manifest.json` packing lane was removed with the clean-slate
 * compiler. Fail closed if an old manifest ever reappears in a packed package.
 */
export function writePackedGeneratedElements(
  pkg: Pick<PackageInfo, 'dir' | 'exports' | 'name'>,
  packedRoot: string,
): void {
  void packedRoot;
  if (existsSync(join(pkg.dir, 'src/generated-manifest.json'))) {
    throw new Error(
      `${pkg.name}: legacy src/generated-manifest.json is no longer supported; ` +
        'build component packages with @openelement/compiler buildComponentPackage().',
    );
  }
}
