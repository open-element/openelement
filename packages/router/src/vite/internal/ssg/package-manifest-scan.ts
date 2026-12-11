/**
 * Package manifest discovery: the ONE `./manifest` loader, its classification and
 * the explicit `scanPackageManifests` severity policy derived from it.
 */
import { createLogger } from '@openelement/element';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'pathe';
import { describeError, errorCause } from '../../../internal/error-codes-helpers.ts';
import { buildError, PackageIslandErrorCode } from '../../../internal/error-codes.ts';
import { type OpenElementPackageManifest } from '../../framework.ts';
import { installedPackageRoot } from '../package-identity.ts';
import { importManifestModule, manifestValueVersion } from './manifest-module-source.ts';

const log = createLogger('island-scan');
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
  /**
   * The package exports no manifest: no `./manifest` subpath and no root-entry
   * export, or the entry cannot be read in this host (`reason: 'browser-only'`
   * — the shape the explicit scan has always tolerated with a warning).
   */
  | { status: 'no-manifest'; reason: string }
  /** The package exports a manifest whose shape is not the contract (missing packageName/declarations). */
  | { status: 'invalid'; reason: string }
  /** The manifest channel failed in a way that is none of the shapes above. */
  | { status: 'transport'; error: unknown };

/**
 * Classify one loaded `./manifest` module namespace. ONE classification for
 * every load path (anchored module file, anchored subpath import, plain
 * package-root import), so the CE and component documents cannot be read with
 * two different rule sets. `version` is the content version the module was
 * read at (the manifest file's content hash, or the imported value's digest
 * for the legacy bare-specifier path) and rides both admitted variants.
 */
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

function isUnresolvedRequireSpecifier(error: unknown): boolean {
  const failure = error as NodeJS.ErrnoException | undefined;
  // A broken export target also reports MODULE_NOT_FOUND, but carries its package path.
  return failure?.code === 'MODULE_NOT_FOUND' && failure.path === undefined;
}

async function readBarePackageEntry(
  specifier: string,
  legacyRoot = false,
): Promise<PackageManifestLoad> {
  try {
    const mod = (await import(/* @vite-ignore */ specifier)) as Record<string, unknown>;
    return classifyManifestModule(mod, manifestValueVersion(mod));
  } catch (error) {
    return legacyRoot && isBrowserOnlyPackageImportError(error)
      ? { status: 'no-manifest', reason: 'browser-only' }
      : { status: 'transport', error };
  }
}

/**
 * Load ONE package's manifest through the shared channel: the `./manifest`
 * subpath first (loads only the manifest module, so a node-host scan never
 * pulls the package's component modules), the root entry as the legacy
 * fallback. Classifies the outcome; never throws.
 *
 * Anchoring, most precise first:
 * - `packageRoot`: the walked module's own package directory (the derivation
 *   has it — the walk RESOLVED the module). The manifest entry is read from
 *   that package's `exports['./manifest']`, falling back to the conventional
 *   `manifest.{ts,js}` — no name-based resolution that a workspace checkout
 *   could not answer.
 * - `from`: the APPLICATION root (the same anchor the style plan resolves
 *   declared sources from) — for explicitly listed packages, whose directory
 *   is not known before the manifest answers.
 * - neither: a bare-specifier import from this module's install location (the
 *   historical contract; an installed-router app resolves its own
 *   node_modules this way).
 *
 * Every anchored manifest read goes through the shared content-versioned reader
 * (`manifest-module-source.ts`): the recipe channel and the admission channel
 * import the same file URL for the same bytes, so one cannot cache-bust while
 * the other keeps the bytes it first imported (audit RK-08). There is no
 * per-caller token to forget. The legacy bare-specifier fallback versions by the
 * imported value's own digest (`manifestValueVersion`).
 */
export async function loadPackageManifest(
  pkg: string,
  anchor?: { from?: string; packageRoot?: string },
): Promise<PackageManifestLoad> {
  const packageRoot = anchor?.packageRoot;
  if (packageRoot !== undefined) {
    const anchored = await importAnchoredManifestModule(packageRoot);
    if (anchored !== undefined) return anchored;
  }
  const from = anchor?.from;
  let appHasPackage = false;
  if (from !== undefined) {
    const requireFromApp = createRequire(join(from, 'package.json'));
    try {
      return readManifestEntry(requireFromApp.resolve(`${pkg}/manifest`));
    } catch (error) {
      // The same unresolved specifier can mean an absent app dependency or
      // an installed package with no subpath. A declared missing file carries
      // the package path and remains a transport failure.
      if (isUnresolvedRequireSpecifier(error)) {
        return installedPackageRoot(from, pkg) === undefined
          ? { status: 'missing-package' }
          : { status: 'no-manifest', reason: 'does not export a manifest' };
      }
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
        return { status: 'transport', error };
      }
      // The import conditions may expose a target unavailable to require.
      appHasPackage = installedPackageRoot(from, pkg) !== undefined;
    }
  }

  // Resolve before importing so that only a miss in this lookup can trigger
  // the legacy root path. A manifest's own dependency may have the same code.
  const specifier = `${pkg}/manifest`;
  let entry: string;
  try {
    entry = fileURLToPath(import.meta.resolve(specifier));
  } catch (error) {
    if (isMissingPackageImportError(error, pkg)) {
      return appHasPackage
        ? { status: 'no-manifest', reason: 'does not export a manifest' }
        : { status: 'missing-package' };
    }
    if ((error as NodeJS.ErrnoException)?.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
      return readBarePackageEntry(pkg, true);
    }
    return { status: 'transport', error };
  }
  // Node can return a URL for an absent file. Only a package with no exports
  // map has an implicit subpath, where an absent file means no manifest was
  // declared. A declared target that cannot be read fails with its I/O error.
  try {
    if (statSync(entry, { throwIfNoEntry: false }) === undefined) {
      const root = installedPackageRoot(import.meta.dirname!, pkg);
      if (root !== undefined) {
        const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
          exports?: unknown;
        };
        if (metadata.exports == null) return readBarePackageEntry(pkg, true);
      }
    }
  } catch (error) {
    return { status: 'transport', error };
  }
  return readBarePackageEntry(specifier);
}

/**
 * Load the manifest module from the package's own directory: the
 * `exports['./manifest']` spelling first (the declared channel), the
 * conventional `manifest.{ts,js}` files as the fallback — the same files the
 * subpath contract names. Returns undefined when the package carries none, so
 * the caller can keep anchoring; a manifest that exists but is malformed
 * classifies as 'invalid' right here.
 *
 * A TypeScript target UNDER `node_modules` is skipped, not attempted: node
 * refuses to strip types there (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`)
 * — the published artifact contract stages a compiled `.js` manifest (the
 * release pipeline's compiled-pack staging), so a package whose only manifest
 * is TypeScript inside an install directory classifies as manifest-less with
 * that reason instead of failing the build on a node capability.
 */
async function importAnchoredManifestModule(
  packageRoot: string,
): Promise<PackageManifestLoad | undefined> {
  const manifestPackageJsonPath = join(packageRoot, 'package.json');
  const targets: string[] = [];
  try {
    const parsed = JSON.parse(readFileSync(manifestPackageJsonPath, 'utf8')) as {
      exports?: Record<string, unknown>;
    };
    const entry = parsed.exports?.['./manifest'];
    if (typeof entry === 'string') {
      targets.push(resolve(packageRoot, entry));
    } else if (entry !== undefined && typeof entry === 'object' && entry !== null) {
      const conditional = entry as { default?: unknown; import?: unknown };
      for (const spelling of [conditional.default, conditional.import]) {
        if (typeof spelling === 'string') targets.push(resolve(packageRoot, spelling));
      }
    }
  } catch {
    // An unreadable package.json: the conventional names decide below.
  }
  const declaredCount = targets.length;
  targets.push(join(packageRoot, 'manifest.js'), join(packageRoot, 'manifest.ts'));
  let skippedTypesUnderNodeModules = false;
  let missingDeclaredTarget: unknown;
  for (const [index, target] of targets.entries()) {
    if (index === declaredCount && missingDeclaredTarget !== undefined) {
      return { status: 'transport', error: missingDeclaredTarget };
    }
    try {
      statSync(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        return { status: 'transport', error };
      }
      if (index < declaredCount && !isInstalledTypeScriptEntry(target)) {
        missingDeclaredTarget ??= error;
      }
      continue;
    }
    if (isInstalledTypeScriptEntry(target)) {
      // Node refuses to strip types under node_modules; the published
      // artifact stages a compiled manifest. Skip — a compiled target later
      // in the list still wins — and remember why nothing loaded.
      skippedTypesUnderNodeModules = true;
      log.debug(
        `Skipping the manifest module "${target}": node cannot strip types under node_modules.`,
      );
      continue;
    }
    return await readManifestEntry(target);
  }
  if (skippedTypesUnderNodeModules) {
    return { status: 'no-manifest', reason: installedTypeScriptReason };
  }
  return undefined;
}

/** One admitted manifest plus the content version it was read at (RK-08). */
export interface ScannedPackageManifest {
  readonly manifest: OpenElementPackageManifest;
  /** Content version of the manifest module — the admission digest's input. */
  readonly version: string;
}

/**
 * Scan package exports for OpenElementPackageManifest.
 * Packages should export a `manifest` OpenElementPackageManifest in their main entry.
 *
 * Example package export:
 * ```ts
 * // @acme/components/index.ts
 * export { manifest } from './manifest.ts';
 * ```
 *
 * Every non-ok load keeps its pre-existing coded failure (the severity policy
 * is unchanged); an ok load is answered WITH its content version so the
 * admission can publish a content digest the dev restart gate compares.
 *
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
      // The legacy root-entry contract: a browser-only entry is the shape the
      // explicit scan has always tolerated (warned and skipped); a package
      // with no manifest export claimed component-packageness by being
      // listed, so the absence is a coded failure, not a skip.
      if (load.reason === 'browser-only') {
        log.warn(
          `Skipping package manifest from "${pkg}": browser-only package cannot be imported during SSR discovery`,
        );
        continue;
      }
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

/**
 * Error message classification: regex is the appropriate tool for matching
 * runtime error strings from failed dynamic imports.
 */
function isBrowserOnlyPackageImportError(error: unknown): boolean {
  const message = describeError(error);
  return /\b(window|document|HTMLElement|customElements|navigator)\b.*\bis not defined\b/i.test(
    message,
  );
}

/**
 * The import missed the package itself, not a file inside it: both reporter
 * shapes quote exactly the specifier this scan asked for — native node the
 * bare package ("Cannot find package '<pkg>'"), a module-runner host the
 * full subpath ("Cannot find package '<pkg>/manifest'"). A missing file
 * inside an installed package quotes a resolved path instead, where neither
 * quoted shape appears, so an installed package cannot false-positive.
 */
function isMissingPackageImportError(error: unknown, pkg: string): boolean {
  if ((error as NodeJS.ErrnoException)?.code !== 'ERR_MODULE_NOT_FOUND') return false;
  const message = (error as Error)?.message ?? '';
  return (
    message.includes(`Cannot find package '${pkg}'`) ||
    message.includes(`Cannot find package '${pkg}/manifest'`)
  );
}
