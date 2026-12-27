/**
 * Resolve the runtime the producer compiles against from the LIBRARY's own
 * installation, never from the repository:
 *
 * - `@openelement/element` is the runtime the compiled bytes bind to
 *   (`ComponentManifest.runtime.version` records its exact installed version
 *   fact, and generated `peerDependencies` derives its compatible range from
 *   that version via `runtimeVersionRange`). The producer resolves it by
 *   walking up from the library root the way Node resolves a bare specifier.
 *
 * This module is pure Node I/O and owns NO package ancestry walk: the ONE
 * bounded package.json walk of the repository lives in this package's
 * `src/internal/package-identity.ts` (DUP-09; shared with the Router through
 * `@openelement/compiler/internal/package-identity`). This module only applies
 * the producer's fail-closed policy on top of the shared primitives — a missing
 * installed runtime is a coded build failure, while the shared walker itself
 * never guesses from a path shape.
 */

import { installedPackageManifest, type InstalledPackage } from '../../package-identity.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';

/**
 * The runtime the compiled bytes bind to. v1 requires it installed in the
 * library tree (a devDependency: it supplies the JSX types for declaration emit
 * AND the version recorded in the manifest); a consumer installs it through the
 * generated compatible peer dependency range.
 */
export function resolveRuntimeFromLibrary(libraryRoot: string): InstalledPackage {
  const runtime = installedPackageManifest(libraryRoot, '@openelement/element');
  if (runtime === undefined) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
      'the library root does not resolve an installed @openelement/element. Install the ' +
        'element package version the components are compiled against (it supplies the JSX ' +
        'types for declaration emit and the runtime version recorded in the manifest) and rebuild.',
    );
  }
  return runtime;
}
