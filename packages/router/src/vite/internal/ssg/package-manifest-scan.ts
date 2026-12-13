/**
 * Package manifest discovery: the ONE `./manifest` loader, its classification and
 * the explicit `scanPackageManifests` severity policy derived from it.
 */
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'pathe';
import { describeError, errorCause } from '../../../internal/error-codes-helpers.ts';
import { buildError, PackageIslandErrorCode } from '../../../internal/error-codes.ts';
import { type OpenElementPackageManifest } from '../../framework.ts';
import { installedPackageRoot } from '../package-identity.ts';
import { importManifestModule } from './manifest-module-source.ts';

const installedTypeScriptReason =
  'the manifest module is TypeScript under node_modules, which a node-host scan cannot load';

/**
 * One package's manifest load, classified. Both admission paths share it: the
 * EXPLICIT scan (`scanPackageManifests`) turns every non-ok status into its
 * existing coded failure, and the DERIVATION (`deriveAdmittedPackages`)
 * classifies 'no-manifest' as the manifest-less warning class while keeping
 * 'invalid' and 'transport' fail-closed. One loader, one classification, two
 * severity policies — never a second manifest mechanism.
 *
 * The channel carries TWO documents (ADR-0186 D-2): the historical CE
 * `manifest` and, additively, the precompiled-component `componentManifest`.
 * An `ok` load may carry the component document beside the CE one; a package
 * that ships ONLY a component document classifies as 'component-manifest' so
 * the CE consumers keep their exact pre-existing "manifest-less" severity
 * policy (it owns no CE declarations) while the component consumer
 * (`vite/internal/package-component-module.ts`) reads it.
 */
export type PackageManifestLoad =
  | {
      status: 'ok';
      manifest: OpenElementPackageManifest;
      /** The same channel's precompiled-component declaration, when shipped. */
      componentManifest?: unknown;
      /**
       * Content version of the manifest module this load read (audit RK-08).
       * The admission publishes a digest built from it, so the dev restart
       * gate decides "the manifest bytes moved" on content, not on object
       * identity — an edited workspace-linked manifest restarts the server.
       */
      version: string;
    }
  /**
   * The package ships a `componentManifest` on its `./manifest` channel but no
   * CE `manifest` document: a recipe-only component package. Not a
   * manifest-less failure for the CE admission policy (it declares no CE
   * declarations to admit), but the component consumer must read it.
   */
  | { status: 'component-manifest'; componentManifest: unknown; version: string }
  /** The import missed the package itself: it is not installed under that name. */
  | { status: 'missing-package' }
  | { status: 'no-manifest'; reason: string }
  /** The package exports a manifest whose shape is not the contract (missing packageName/declarations). */
  | { status: 'invalid'; reason: string }
  /** The manifest channel failed in a way that is none of the shapes above. */
  | { status: 'transport'; error: unknown };

function classifyManifestModule(
  loaded: Record<string, unknown>,
  version: string,
): PackageManifestLoad {
  const componentManifest = loaded.componentManifest;
  if (loaded.manifest && typeof loaded.manifest === 'object') {
    const manifest = loaded.manifest as OpenElementPackageManifest;
    if (manifest.packageName && manifest.declarations) {
      return componentManifest === undefined
        ? { status: 'ok', manifest, version }
        : { status: 'ok', manifest, componentManifest, version };
    }
    return { status: 'invalid', reason: 'missing packageName or declarations' };
  }
  // A component-only package: the CE channel has nothing to admit, so the CE
  // consumers keep the historical manifest-less policy; the component consumer
  // reads `componentManifest` from this classification. A present-but-
  // non-object value is NOT dropped here: the compiler validator owns the
  // document-shape refusal (`OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID`), so the
  // value must reach it.
  if (componentManifest !== undefined) {
    return { status: 'component-manifest', componentManifest, version };
  }
  return { status: 'no-manifest', reason: 'does not export a manifest' };
}

/** Once the entry resolved, a missing import belongs to its dependency graph. */
async function readManifestEntry(entry: string): Promise<PackageManifestLoad> {
  try {
    const loaded = await importManifestModule(entry);
    return classifyManifestModule(loaded.module, loaded.version);
  } catch (error) {
    if (
      isInstalledTypeScriptEntry(entry) &&
      (error as NodeJS.ErrnoException)?.code === 'ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING'
    ) {
      return { status: 'no-manifest', reason: installedTypeScriptReason };
    }
    return { status: 'transport', error };
  }
}

function isInstalledTypeScriptEntry(entry: string): boolean {
  return /\.(?:[cm]?ts|tsx)$/.test(entry) && entry.replaceAll('\\', '/').includes('/node_modules/');
}

/** Read only an explicit ./manifest export, anchored at the walked package or app. */
export async function loadPackageManifest(
  pkg: string,
  anchor?: { from?: string; packageRoot?: string },
): Promise<PackageManifestLoad> {
  const from = anchor?.from ?? import.meta.dirname!;
  const packageRoot = anchor?.packageRoot ?? installedPackageRoot(from, pkg);
  if (!packageRoot) return { status: 'missing-package' };
  const walked = anchor?.packageRoot !== undefined;
  try {
    const metadata = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      exports?: Record<string, unknown>;
    };
    const entry = metadata.exports?.['./manifest'];
    if (entry == null) return { status: 'no-manifest', reason: 'does not export a manifest' };
    let target: unknown = entry;
    if (typeof entry === 'object' && !Array.isArray(entry)) {
      target = undefined;
      for (const [condition, value] of Object.entries(entry)) {
        if (['types', 'require', 'browser'].includes(condition)) continue;
        if (['node', 'import', 'default'].includes(condition)) target = value;
        break;
      }
    }
    if (
      typeof target !== 'string' ||
      !target.startsWith('./') ||
      /[%?#\\]/.test(target) ||
      target
        .slice(2)
        .split('/')
        .some(
          (part) => !part || part === '.' || part === '..' || part.toLowerCase() === 'node_modules',
        )
    ) {
      return {
        status: 'invalid',
        reason:
          'unsupported ./manifest export. Use a single relative JS file or a flat node/import/default map',
      };
    }
    // Preserve the app resolver's MODULE_NOT_FOUND cause for string exports.
    if (!walked && typeof entry === 'string') {
      return readManifestEntry(
        createRequire(join(from, 'package.json')).resolve(`${pkg}/manifest`),
      );
    }
    const path = join(packageRoot, target);
    if (isInstalledTypeScriptEntry(path)) {
      const staged = join(packageRoot, 'manifest.js');
      if (walked && statSync(staged, { throwIfNoEntry: false }))
        return await readManifestEntry(staged);
      return { status: 'no-manifest', reason: installedTypeScriptReason };
    }
    return await readManifestEntry(path);
  } catch (error) {
    return { status: 'transport', error };
  }
}

/** One admitted manifest plus the content version it was read at (RK-08). */
export interface ScannedPackageManifest {
  readonly manifest: OpenElementPackageManifest;
  /** Content version of the manifest module — the admission digest's input. */
  readonly version: string;
}

/**
 * Scan package exports for OpenElementPackageManifest.
 * @param packageNames - List of package names to scan (e.g., ['@acme/components'])
 * @param from - The app root the package is resolved from (the explicit list's anchor).
 * @returns The admitted manifests, each with the version it was read at.
 */
export async function scanPackageManifests(
  packageNames: string[],
  from?: string,
): Promise<ScannedPackageManifest[]> {
  const allManifests: ScannedPackageManifest[] = [];

  for (const pkg of packageNames) {
    const load = await loadPackageManifest(pkg, { from });
    if (load.status === 'ok') {
      allManifests.push({ manifest: load.manifest, version: load.version });
      continue;
    }
    if (load.status === 'missing-package') {
      throw buildError(
        PackageIslandErrorCode.PACKAGE_MISSING,
        `Package "${pkg}" is not installed: install it or remove it from the package-island list`,
      );
    }
    if (load.status === 'component-manifest') {
      // The package ships the ADDITIVE componentManifest only. It was listed
      // as a package-island source, which is the CE channel's contract: there
      // are no CE declarations to admit, so the listing is a coded failure
      // rather than a silent skip (the precompiled component channel is
      // discovered through the island import graph, never through this list).
      throw buildError(
        'PACKAGE_MANIFEST_ERROR',
        `Package ${pkg} ships only a componentManifest; it declares no custom-element ` +
          'declarations, so it cannot be a package-island source. Do not list it in ' +
          '`packageIslands` — precompiled component packages are discovered from the ' +
          'islands that import them.',
      );
    }
    if (load.status === 'no-manifest') {
      throw buildError('PACKAGE_MANIFEST_ERROR', `Package ${pkg} does not export a manifest`);
    }
    if (load.status === 'invalid') {
      throw buildError('PACKAGE_MANIFEST_ERROR', `Invalid manifest in ${pkg}: ${load.reason}`);
    }
    throw buildError(
      'PACKAGE_SCAN_ERROR',
      `Failed to scan package manifest from "${pkg}": ${describeError(load.error)}`,
      { cause: errorCause(load.error) },
    );
  }

  return allManifests;
}
