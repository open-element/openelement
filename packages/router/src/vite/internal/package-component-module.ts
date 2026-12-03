/**
 * @openelement/router — the stock consumer's package I/O for PRECOMPILED
 * component packages (A18-04 I2; ADR-0186 D-2/D-3/D-7, ADR-0187).
 *
 * A package that ships precompiled recipe modules declares them on its existing
 * `./manifest` channel as the additive `componentManifest` value. The compiler
 * cannot read a package (it never touches the filesystem and never guesses a
 * module); the HOST owns that half, and this module is its one implementation.
 * It absorbs exactly the package I/O the fixture consumer used to hand-write
 * (ADR-0186 §2.3 host contract):
 *
 * 1. resolve the authored JSX-used specifier's target to its INSTALLED package
 *    root (the nearest `package.json` naming the owner — no path shape), read
 *    that package's installed identity (`name`/`version`);
 * 2. read the resolved compiled module's static text (the artifact witness
 *    target) and the package's `componentManifest` through the ONE shared
 *    manifest loader (never a second reader);
 * 3. derive the CANONICAL published module specifier by resolving the
 *    manifest's own rows through the SAME bundler resolver — matched by
 *    resolved module identity, never by specifier spelling, so an aliased or
 *    rewritten import still matches its declared row;
 * 4. hand the document + installed identity + the runtime pin this build
 *    resolves to the ONE shared compiler validator (`validateComponentPackage`),
 *    which reads the document, selects the rows for the resolved module and
 *    witnesses every declared entry in the module's static text;
 * 5. resolve every declared sheet inside the installed package and fail closed
 *    with the host-owned `STYLES_MISSING` code when one does not ship (the
 *    declaration must be true even though style DELIVERY is I3's increment);
 * 6. answer the compiler's `generatedComponentModule` fact: the stable module
 *    id, the admitted component exports, and the DECLARED entry names (D-3 —
 *    the consumer imports the declared entry and never re-derives it).
 *
 * Discovery scope is the caller's: the recipe import-graph scan asks this
 * module only for JSX-used imports of modules an island (or an already-admitted
 * recipe module) actually reaches. A package installed but never composed is
 * therefore never read and never fails a build.
 *
 * Diagnostics are the two families the contract already defines: the compiler's
 * `OEIR_COMPONENT_PACKAGE_*` codes for a bad document/entry/phase/runtime, and
 * the host's `PackageComponentErrorCode` for package I/O (`MANIFEST_MISSING`,
 * `STYLES_MISSING`). No new error family is introduced.
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve as resolvePath, sep } from 'node:path';
import {
  readComponentManifest,
  stableModuleId,
  validateComponentPackage,
} from '@openelement/compiler';
import type { ComponentManifest, ComponentManifestComponent } from '@openelement/protocol/manifest';
import { buildError, PackageComponentErrorCode } from '../../internal/error-codes.ts';
import type { ModuleWalkResolver } from './module-graph-walk.ts';
import { owningPackageName, owningPackageRoot } from './package-identity.ts';
import { loadPackageManifest } from './ssg/island-scanner.ts';

/** The compiler-private frozen entry prefix a compiled recipe module carries. */
export const COMPILED_ENTRY_MARKER = '__oe_component_';

/** One declared sheet, resolved inside the installed package (declared order). */
export interface PackageComponentSheet {
  /** The manifest's package-relative specifier (`./styles/leaf.css`). */
  readonly specifier: string;
  /** The absolute file the declaration resolves to inside the installed package. */
  readonly file: string;
}

/**
 * One validated, witnessed precompiled component module. Everything the compiler
 * capability and the host's style/class pipelines need, derived from package
 * facts only.
 */
export interface PackageComponentModuleFact {
  /** The resolved compiled module's absolute file (the artifact). */
  readonly moduleFile: string;
  /**
   * The stable project-relative POSIX module id: the identity anchor the
   * compiler dedupes `moduleId#export` identities on. Never an import path.
   */
  readonly moduleId: string;
  /** The installed package identity the document agreed with. */
  readonly packageName: string;
  readonly packageVersion: string;
  /** The CANONICAL published specifier the matched row declares. */
  readonly moduleSpecifier: string;
  /** The admitted named component exports (declared row order). */
  readonly components: readonly string[];
  /**
   * ADR-0186 D-3: declared entry export name per component export. Always
   * complete for this module because every key comes from a witnessed row.
   */
  readonly entries: Readonly<Record<string, string>>;
  /** The union of the module's declared class candidates (declared order). */
  readonly classCandidates: readonly string[];
  /** The declared sheets, resolved inside the installed package (declared order). */
  readonly sheets: readonly PackageComponentSheet[];
}

/** One JSX-used import whose resolved target is an installed package module. */
export interface PackageComponentModuleImport {
  /** The absolute file that imported it (the resolver's importer anchor). */
  readonly importerFile: string;
  /** The authored specifier the JSX tag was imported through. */
  readonly specifier: string;
  /** The authored named export the JSX tag named. */
  readonly imported: string;
  /** The bundler-resolved absolute module file (query stripped). */
  readonly resolvedFile: string;
}

/** Inputs of {@link loadPackageComponentModule}. */
export interface LoadPackageComponentModuleInput {
  /** The absolute project root (stable-module-id anchor). */
  readonly root: string;
  /** The workspace root, when the host knows it (the second identity anchor). */
  readonly workspaceRoot?: string;
  /** The BUILD's resolver (`this.resolve`), never a path convention. */
  readonly resolve: ModuleWalkResolver;
  /** The reached import whose target is the package module. */
  readonly reach: PackageComponentModuleImport;
  /**
   * Per-scan token appended to the manifest module import: Node's ESM loader
   * caches by URL, so a dev scan REFRESH would otherwise re-validate the first
   * manifest it ever read. Builds scan once and omit it.
   */
  readonly cacheBusting?: string;
  /** The scan-scoped fact cache, keyed by resolved module file. */
  readonly cache: Map<string, Promise<PackageComponentModuleFact | null>>;
}

/** Strip a dev cache-busting query suffix from a module id. */
export function cleanResolvedModuleId(id: string): string {
  return id.split('?', 1)[0] ?? id;
}

/** The real path of a file/directory, or undefined when it cannot be resolved. */
function realPathOf(target: string): string | undefined {
  try {
    return realpathSync(target);
  } catch {
    return undefined;
  }
}

/**
 * Walk up from `start` looking for an installed package by name — the same
 * install-tree anchor the fixture adapter used, shared by the runtime pin
 * resolution and nothing else (package identity itself comes from the walked
 * module's own `package.json`, see `package-identity.ts`).
 */
function findInstalledPackage(startDir: string, packageName: string): string | undefined {
  let dir = startDir;
  for (let depth = 0; depth < 12; depth += 1) {
    const candidate = join(dir, 'node_modules', ...packageName.split('/'));
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
  return undefined;
}

/** The installed `@openelement/element` an installed package's bytes bind to. */
interface ElementRuntimeIdentity {
  readonly root: string;
  readonly version: string;
}

/**
 * Resolve the `@openelement/element` copy the PACKAGE's installed bytes bind
 * to, anchored at the package root (the recommendation lane A recorded): walk
 * the package's own directory chain. Falls back to the application root, which
 * is where a flat install answers anyway; undefined means this consumer build
 * cannot prove the runtime pin at all (fail closed upstream).
 */
function resolveElementRuntime(
  packageRoot: string,
  root: string,
): ElementRuntimeIdentity | undefined {
  for (const start of [packageRoot, root]) {
    const elementRoot = findInstalledPackage(start, '@openelement/element');
    if (elementRoot === undefined) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(elementRoot, 'package.json'), 'utf8')) as {
        version?: unknown;
      };
      if (typeof parsed.version === 'string' && parsed.version.length > 0) {
        return { root: elementRoot, version: parsed.version };
      }
    } catch {
      // An unreadable runtime package.json is not an anchor; keep walking.
    }
  }
  return undefined;
}

/** One row set → the compiler capability shape (components + declared entries). */
function capabilityOf(rows: readonly ComponentManifestComponent[]): {
  readonly components: readonly string[];
  readonly entries: Readonly<Record<string, string>>;
} {
  const components: string[] = [];
  const entries: Record<string, string> = {};
  for (const row of rows) {
    components.push(row.export);
    entries[row.export] = row.entry;
  }
  return { components, entries };
}

/**
 * Fail closed with one coded package diagnostic. The code rides BOTH channels:
 * the `OpenElementError.code` a programmatic consumer catches, and the
 * `[CODE] message` text the build/dev log and the packed-consumer harness see
 * (the scan's thrown error is surfaced by the bundler as message text — the
 * same reason the fixture adapter declared its literals in the message).
 */
function packageIoError(code: string, message: string): never {
  throw buildError(code, `[${code}] ${message}`);
}

/**
 * Resolve the reached artifact's canonical row set: which manifest rows claim
 * the resolved module file. Matching is by RESOLVED IDENTITY (the row's
 * `module` goes back through the same bundler resolver), never by specifier
 * spelling — an authored alias, an export-map rewrite or a differently spelled
 * subpath still matches the declared row.
 */
async function declaredRowsForArtifact(
  manifest: ComponentManifest,
  input: LoadPackageComponentModuleInput,
): Promise<readonly ComponentManifestComponent[]> {
  const cleanTarget = cleanResolvedModuleId(input.reach.resolvedFile);
  const matched: ComponentManifestComponent[] = [];
  const resolvedByModule = new Map<string, string | null>();
  for (const row of manifest.components) {
    let resolved = resolvedByModule.get(row.module);
    if (resolved === undefined) {
      try {
        const answer = await input.resolve.resolve(row.module, input.reach.importerFile);
        resolved = answer === null ? null : cleanResolvedModuleId(answer.id);
      } catch {
        resolved = null;
      }
      resolvedByModule.set(row.module, resolved);
    }
    if (resolved !== null && resolved === cleanTarget) matched.push(row);
  }
  return matched;
}

/**
 * Load, validate and witness ONE installed package module reached as a JSX-used
 * component import. Returns null when the target is not a precompiled component
 * module (a plain dependency module used as a tag): the compiler's own authored
 * refusal owns that case, and this host must not pre-empt it with a different
 * code. Throws a coded diagnostic on every fail-closed condition.
 *
 * A scan-scoped cache deduplicates concurrent reaches from one module; the
 * rejected promise is cached too, so one failure never re-reads the package.
 */
export function loadPackageComponentModule(
  input: LoadPackageComponentModuleInput,
): Promise<PackageComponentModuleFact | null> {
  const cleanTarget = cleanResolvedModuleId(input.reach.resolvedFile);
  const cached = input.cache.get(cleanTarget);
  if (cached !== undefined) return cached;
  const load = loadUncached(input, cleanTarget);
  input.cache.set(cleanTarget, load);
  return load;
}

async function loadUncached(
  input: LoadPackageComponentModuleInput,
  cleanTarget: string,
): Promise<PackageComponentModuleFact | null> {
  const packageName = owningPackageName(cleanTarget);
  if (packageName === undefined) return null;
  const packageRoot = owningPackageRoot(cleanTarget, packageName);
  if (packageRoot === undefined) return null;
  let packageJson: { name?: unknown; version?: unknown };
  try {
    packageJson = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      name?: unknown;
      version?: unknown;
    };
  } catch {
    return null; // No readable installed identity: not package I/O the host can prove.
  }
  const installedName = typeof packageJson.name === 'string' ? packageJson.name : undefined;
  const installedVersion =
    typeof packageJson.version === 'string' ? packageJson.version : undefined;
  if (installedName === undefined || installedVersion === undefined) return null;

  const moduleText = readFileSync(cleanTarget, 'utf8');
  const load = await loadPackageManifest(installedName, {
    packageRoot,
    ...(input.cacheBusting === undefined ? {} : { cacheBusting: input.cacheBusting }),
  });
  const componentManifest =
    load.status === 'component-manifest'
      ? load.componentManifest
      : load.status === 'ok'
        ? load.componentManifest
        : undefined;
  if (componentManifest === undefined) {
    // Only a module that is PROVABLY a component artifact turns a missing
    // document into the coded host failure; any other module keeps the
    // compiler's own authored refusal (unresolved/non-component target).
    if (moduleText.includes(COMPILED_ENTRY_MARKER)) {
      packageIoError(
        PackageComponentErrorCode.MANIFEST_MISSING,
        `package ${installedName}@${installedVersion} resolves ` +
          `${JSON.stringify(input.reach.specifier)} to a compiled component module but ships ` +
          'no readable `componentManifest` on its `./manifest` channel, so its ABI/runtime ' +
          'compatibility cannot be proven. Rebuild the package so its `./manifest` module ' +
          'exports `componentManifest` (ADR-0186 D-2).',
      );
    }
    return null;
  }

  const runtime = resolveElementRuntime(packageRoot, input.root);
  if (runtime === undefined) {
    packageIoError(
      'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
      `the consumer build cannot resolve @openelement/element from ` +
        `${JSON.stringify(packageRoot)} or the application root, so the runtime pin declared by ` +
        `package ${installedName}@${installedVersion} cannot be proven. Install the ` +
        '@openelement/element version the component package was built against.',
    );
  }
  const facts = {
    packageName: installedName,
    packageVersion: installedVersion,
    runtimeVersion: runtime.version,
    runtimeRoot: runtime.root,
  };

  // 1) Read the document against the installed identity and the runtime pin.
  //    One coded refusal family owns every document/version/shape failure.
  const manifest = readComponentManifest(componentManifest, facts);

  // 2) Find the rows that declare THIS resolved artifact (resolved identity,
  //    never specifier spelling).
  const declared = await declaredRowsForArtifact(manifest, input);
  if (declared.length === 0) {
    if (moduleText.includes(COMPILED_ENTRY_MARKER)) {
      // The package IS a component package and the reached artifact carries the
      // frozen entry prefix, but no row claims it: the metadata and the shipped
      // artifact disagree. Fail closed — never silently fall back to the
      // compiler's "unresolved" refusal for a case the package made provable.
      packageIoError(
        'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
        `package ${installedName}@${installedVersion} resolves ` +
          `${JSON.stringify(input.reach.specifier)} to a compiled component module ` +
          `(${JSON.stringify(cleanTarget)}), but no componentManifest row declares that ` +
          'module. The metadata and the shipped artifact disagree: rebuild the package from ' +
          'the same sources (ADR-0186 D-3).',
      );
    }
    return null;
  }
  const moduleSpecifier = declared[0]!.module;

  // 3) Witness the declared entries in the resolved compiled text (the compiler
  //    validator's own static check) and re-select the canonical rows.
  const rows = validateComponentPackage({
    manifest: componentManifest,
    moduleSpecifier,
    moduleText,
    ...facts,
  });
  if (rows.length === 0) {
    // Unreachable: the matched rows filtered on this exact module specifier.
    packageIoError(
      'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
      `package ${installedName}@${installedVersion} declares rows for ` +
        `${JSON.stringify(moduleSpecifier)} but the validator selected none; the document was ` +
        'changed between reads.',
    );
  }

  // 4) Every declared sheet must SHIP inside the installed package (ADR-0186
  //    D-7: a declared sheet that does not resolve renders the component
  //    unstyled with no build signal; a sheet that resolves OUTSIDE the package
  //    is not shipped by it at all). Delivery of the bytes is the style
  //    increment's half; this resolution + containment check is the package
  //    contract's, and it is the delivery's too: the style pipeline reads the
  //    file this check approves, so an escaping sheet would be served as app CSS.
  //
  //    The manifest validator already refuses a `./../…` spelling (no `..`
  //    segment is package-relative), so the remaining escape is a SYMLINK: a
  //    shipped `styles/x.css` that points outside the package. The check is
  //    therefore on the REAL path (which also catches a permissive validator in
  //    any future generation), and the coded refusal is the same style family —
  //    the file the declaration names is not shipped inside the package.
  const sheets: PackageComponentSheet[] = [];
  const seenSheets = new Set<string>();
  const realPackageRoot = realPathOf(packageRoot);
  for (const row of rows) {
    for (const style of row.styles ?? []) {
      const file = resolvePath(packageRoot, style);
      if (!existsSync(file)) {
        packageIoError(
          PackageComponentErrorCode.STYLES_MISSING,
          `component ${JSON.stringify(`${row.module}#${row.export}`)} of package ` +
            `${installedName}@${installedVersion} declares the sheet ${JSON.stringify(style)}, ` +
            'but it does not resolve inside the installed package. Add the sheet to the ' +
            'tarball (or remove the declaration) and rebuild the package.',
        );
      }
      const realFile = realPathOf(file);
      const fromRealRoot =
        realPackageRoot === undefined || realFile === undefined
          ? undefined
          : relative(realPackageRoot, realFile);
      if (
        realPackageRoot !== undefined &&
        realFile !== undefined &&
        (fromRealRoot === undefined ||
          fromRealRoot === '..' ||
          fromRealRoot.startsWith(`..${sep}`) ||
          isAbsolute(fromRealRoot))
      ) {
        packageIoError(
          PackageComponentErrorCode.STYLES_MISSING,
          `component ${JSON.stringify(`${row.module}#${row.export}`)} of package ` +
            `${installedName}@${installedVersion} declares the sheet ${JSON.stringify(style)}, ` +
            'which resolves outside the installed package directory. A package sheet must ' +
            'ship inside the package (a symlink out of the tarball is not shipped by it); ' +
            'add the file under the package root (or remove the declaration) and rebuild ' +
            'the package.',
        );
      }
      if (seenSheets.has(style)) continue;
      seenSheets.add(style);
      sheets.push({ specifier: style, file });
    }
  }

  // 5) The class-candidate facts the manifest declares (ADR-0186 D-5). The
  //    consumer's utility scan admits them under each importing root kind; the
  //    module itself carries no candidates in its shipped bytes.
  const classCandidates: string[] = [];
  const seenCandidates = new Set<string>();
  for (const row of rows) {
    for (const candidate of row.classCandidates ?? []) {
      if (seenCandidates.has(candidate)) continue;
      seenCandidates.add(candidate);
      classCandidates.push(candidate);
    }
  }

  const capability = capabilityOf(rows);
  return {
    moduleFile: cleanTarget,
    moduleId: stableModuleId(cleanTarget, input.root, input.workspaceRoot),
    packageName: installedName,
    packageVersion: installedVersion,
    moduleSpecifier,
    components: capability.components,
    entries: capability.entries,
    classCandidates,
    sheets,
  };
}
