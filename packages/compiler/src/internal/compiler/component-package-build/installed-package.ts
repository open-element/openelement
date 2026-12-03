/**
 * ADR-0187 — resolve the packages the producer compiles against from the
 * LIBRARY's own installation, never from the repository:
 *
 * - `@openelement/element` is the runtime the compiled bytes bind to
 *   (`ComponentManifest.runtime`, ADR-0186 D-6). The producer pins the exact
 *   version the author compiles against, resolved by walking up from the
 *   library root the way Node resolves a bare specifier (the fixture host
 *   adapter's proven rule, producer side).
 * - `@openelement/protocol` supplies the manifest document TYPES the published
 *   `dist/manifest.d.ts` imports. The version is read from the protocol copy the
 *   compiler itself builds against, so a packed producer always names the
 *   protocol generation of its own release line without resolving from the
 *   author's tree (a third-party author does not install protocol directly).
 *
 * This module is pure Node I/O: no imports of the runtime, no registry, no
 * second version table.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';

/** One package resolved from an installed `node_modules` tree. */
export interface InstalledPackage {
  /** The package root (the directory holding `package.json`). */
  readonly root: string;
  /** The `package.json` `name`. */
  readonly name: string;
  /** The `package.json` version. */
  readonly version: string;
}

/** Read a package manifest without validating it (callers validate their own contract). */
function readPackageManifest(root: string): { name?: unknown; version?: unknown } | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as { name?: unknown; version?: unknown })
      : null;
  } catch {
    return null;
  }
}

/**
 * Walk up from `startDir` looking for `<packageName>` in a `node_modules`
 * directory, the way Node's bare-specifier resolution does. Returns null when
 * the package is not installed anywhere above the start directory.
 */
export function findInstalledPackage(
  startDir: string,
  packageName: string,
): InstalledPackage | null {
  let directory = startDir;
  for (;;) {
    const candidate = join(directory, 'node_modules', ...packageName.split('/'));
    if (existsSync(join(candidate, 'package.json'))) {
      const manifest = readPackageManifest(candidate);
      if (manifest !== null && typeof manifest.version === 'string' && manifest.version !== '') {
        return {
          root: candidate,
          name: typeof manifest.name === 'string' ? manifest.name : packageName,
          version: manifest.version,
        };
      }
    }
    const parent = dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

/**
 * The runtime the compiled bytes bind to. v1 requires it installed in the
 * library tree (a devDependency: it supplies the JSX types for declaration emit
 * AND the exact version pinned into the manifest); a consumer installs it
 * through the generated exact peer dependency.
 */
export function resolveRuntimeFromLibrary(libraryRoot: string): InstalledPackage {
  const runtime = findInstalledPackage(libraryRoot, '@openelement/element');
  if (runtime === null) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
      'the library root does not resolve an installed @openelement/element. Install the ' +
        'element package version the components are compiled against (it supplies the JSX ' +
        'types for declaration emit and the exact runtime pin of the manifest) and rebuild.',
    );
  }
  return runtime;
}

/** Walk from a resolved module path up to the package root that owns it. */
function owningPackageRoot(moduleFile: string): string {
  let directory = dirname(moduleFile);
  for (;;) {
    if (existsSync(join(directory, 'package.json'))) return directory;
    const parent = dirname(directory);
    if (parent === directory) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
        `the resolved module ${moduleFile} has no owning package.json`,
      );
    }
    directory = parent;
  }
}

/**
 * The `@openelement/protocol` generation this producer builds against. The
 * published `dist/manifest.d.ts` imports `ComponentManifest` from
 * `@openelement/protocol/manifest`, so the generated package declares the exact
 * protocol peer of the compiler's own release line (ADR-0187 D-5): resolving it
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
  const manifest = readPackageManifest(root);
  const version = manifest?.version;
  if (typeof version !== 'string' || version === '') {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
      `the resolved @openelement/protocol package at ${root} has no package.json version`,
    );
  }
  return version;
}
