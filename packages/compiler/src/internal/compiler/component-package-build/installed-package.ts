/**
 * Resolve the packages the producer compiles against from the
 * LIBRARY's own installation, never from the repository:
 *
 * - `@openelement/element` is the runtime the compiled bytes bind to
 *   (`ComponentManifest.runtime`). The producer pins the exact
 *   version the author compiles against, resolved by walking up from the
 *   library root the way Node resolves a bare specifier.
 * - `@openelement/protocol` supplies the manifest document TYPES the published
 *   `dist/manifest.d.ts` imports. The version is read from the protocol copy the
 *   compiler itself builds against, so a packed producer always names the
 *   protocol generation of its own release line without resolving from the
 *   author's tree (a third-party author does not install protocol directly).
 *
 * This module is pure Node I/O and owns NO package ancestry walk: the ONE
 * bounded package.json walk of the repository lives in this package's
 * `src/internal/package-identity.ts` (DUP-09; shared with the Router through
 * `@openelement/compiler/internal/package-identity`). This module only applies
 * the producer's fail-closed policy on top of the shared primitives — a missing
 * installed runtime or a module file with no owning package.json is a coded
 * build failure, while the shared walker itself never guesses from a path
 * shape. The structural guard in
 * `packages/compiler/__tests__/component-package-build/installed-package-walk.test.ts`
 * pins that division.
 */

import { createRequire } from 'node:module';
import {
  installedPackageManifest,
  nearestPackageRoot,
  readPackageManifestAt,
  type InstalledPackage,
} from '../../package-identity.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';

/**
 * The runtime the compiled bytes bind to. v1 requires it installed in the
 * library tree (a devDependency: it supplies the JSX types for declaration emit
 * AND the exact version pinned into the manifest); a consumer installs it
 * through the generated exact peer dependency.
 */
export function resolveRuntimeFromLibrary(libraryRoot: string): InstalledPackage {
  const runtime = installedPackageManifest(libraryRoot, '@openelement/element');
  if (runtime === undefined) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
      'the library root does not resolve an installed @openelement/element. Install the ' +
        'element package version the components are compiled against (it supplies the JSX ' +
        'types for declaration emit and the exact runtime pin of the manifest) and rebuild.',
    );
  }
  return runtime;
}

/**
 * Walk from a resolved module path up to the package root that owns it, via the
 * shared `nearestPackageRoot` primitive (the same nearest-manifest rule every
 * package identity question uses); a module outside any package fails closed.
 */
function owningPackageRoot(moduleFile: string): string {
  const root = nearestPackageRoot(moduleFile);
  if (root !== undefined) return root;
  buildFail(
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
    `the resolved module ${moduleFile} has no owning package.json`,
  );
}

/**
 * The `@openelement/protocol` generation this producer builds against. The
 * published `dist/manifest.d.ts` imports `ComponentManifest` from
 * `@openelement/protocol/manifest`, so the generated package declares the exact
 * protocol peer of the compiler's own release line: resolving it
 * from the producer module — not from the author's tree — keeps the nested
 * source-vs-packed layouts out of the contract.
 */
export function resolveProtocolVersion(): string {
  const require = createRequire(import.meta.url);
  let entry: string;
  try {
    entry = require.resolve('@openelement/protocol');
  } catch (cause) {
    // A producer install without protocol cannot be a supported layout (the
    // compiler declares it as a dependency); fail closed rather than shipping a
    // declaration whose named type does not resolve anywhere.
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
      'the producer cannot resolve @openelement/protocol from @openelement/compiler; the ' +
        'published manifest declaration imports ComponentManifest from it',
      { cause },
    );
  }
  const root = owningPackageRoot(entry);
  const manifest = readPackageManifestAt(root);
  const version = manifest?.version;
  if (typeof version !== 'string' || version === '') {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
      `the resolved @openelement/protocol package at ${root} has no package.json version`,
    );
  }
  return version;
}
