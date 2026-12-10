/**
 * Package-island admission scanning of the scanner hub (extracted from
 * plugin-scanners.ts).
 *
 * Package admission uses AUTO derivation from the app's real
 * module graph, explicit entries merged on top, 'manual' turning derivation
 * off. `syncDerivedNoExternal` appends the admitted names to the SSR
 * externalization list additively.
 */

import { resolve as resolvePath } from 'pathe';
import type { OpenElementPackageManifest, RouteEntry } from './framework.ts';
import { scanSourcesOf, type ModuleScanSources } from './internal/scan-module-sources.ts';
import { projectRoot, type OpenPluginState } from './plugin-config.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import {
  buildPackageIslandDecls,
  registerPackageIslandStyleDeclarations,
} from './internal/ssg/island-scanner.ts';
import { scanIslands } from './internal/ssg/island-scanner.ts';
import { scanPackageManifests } from './internal/ssg/package-manifest-scan.ts';
import { scanRoutes } from './internal/ssg/route-scanner.ts';
import {
  deriveAdmittedPackages,
  mergeAdmittedManifests,
  type DerivedAdmission,
} from './internal/ssg/derived-admission.ts';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import {
  clearStartupScanHandoff,
  peekStartupScanHandoff,
  setStartupScanHandoff,
  type StartupPackageScan,
} from './internal/startup-scan-handoff.ts';
import { PackageAdmissionErrorCode } from '../internal/error-codes.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from './internal/build-diagnostics.ts';
import { createLogger } from '@openelement/element';

const log = createLogger('router-vite');

/** The complete package admission one derivation produced (the dev restart gate's input). */
export interface PackageAdmission {
  root: string;
  mode: 'auto' | 'manual';
  manifests: OpenElementPackageManifest[];
  derived: DerivedAdmission | undefined;
  /**
   * Content digest of the admitted manifest set (audit RK-08): the package
   * name and manifest content version of every admitted manifest, sorted.
   * The dev restart gate compares THIS value — content, not object identity —
   * so an edited workspace-linked manifest restarts the server even though a
   * stale manifest object is still reachable from the previous admission.
   */
  manifestVersion: string;
}

/**
 * The admitted manifest set's content digest (audit RK-08).
 *
 * One row per admitted manifest: package name plus the manifest module's
 * content version (the loaded bytes' SHA-256 for every anchored read). The
 * versions come from the SAME load that admitted each manifest — the explicit
 * load when an explicit entry owns the name (a same-named derived manifest is
 * dropped by the merge), the derived load otherwise — so this digest answers
 * "do the admitted manifests still say the same bytes?" without inspecting
 * whichever object a consumer holds.
 */
function admissionManifestVersion(
  manifests: readonly OpenElementPackageManifest[],
  versions: ReadonlyMap<string, string>,
): string {
  return manifests
    .map((manifest) => `${manifest.packageName}\u0000${versions.get(manifest.packageName) ?? ''}`)
    .sort()
    .join('\u0001');
}

/** Make the complete admission set available before the dev style hooks run. */
export async function scanStartupPackageIslands(
  state: OpenPluginState,
  resolver: ModuleWalkResolver,
  sources: ModuleScanSources = scanSourcesOf(state),
): Promise<void> {
  const previousRoutes = state.ctx.phase1.cachedRoutes;
  const root = projectRoot(state);
  // Manual admission is the EXPLICIT list: it needs no derived module graph, so
  // this scan skips the route scan and the islands listing. That half then does
  // not exist for the handoff below — see the record construction.
  const manual = state.resolvedOptions.packageIslands === 'manual';
  const [routes, islandFiles] = manual
    ? [[], []]
    : await Promise.all([
        // `root` is the scan anchor for the RELATIVE routesDir, the same
        // anchor `deriveAdmittedPackages` below and the phase-1 scan use.
        scanRoutes(state.resolvedOptions.routesDir!, '', { root, sources }),
        scanIslands(resolvePath(root, state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR)),
      ]);
  // DUP-10: publish the scanned half BEFORE the admission derivation, so a
  // re-entrant `buildStart` (triggered by the derivation's resolver call) can
  // adopt the route/island results instead of scanning them again. The record
  // is honestly INCOMPLETE at this point: `admission` is unset, and a pass that
  // takes the record in this window derives its own admission (that is what
  // `consumedByBuildStart` reports back). MANUAL mode has no scanned half to
  // publish (above): recording the placeholder `[]` there would tell the first
  // pass "this app has no routes/islands" and it would adopt that as a
  // classification — the manual-mode app lost every page and island. The absent
  // fields are the consumer's "scan it yourself" signal; the admission is still
  // handed over once derived.
  const startup: StartupPackageScan = manual
    ? { consumedByBuildStart: false }
    : { routes, islandFiles, consumedByBuildStart: false };
  if (state.produceMode === 'serve') setStartupScanHandoff(state, startup);
  let admission: PackageAdmission;
  try {
    admission = await collectPackageAdmission(state, routes, {
      resolve: resolver,
      islandFiles,
      sources,
    });
  } catch (error) {
    // DUP-10: a failed derivation must not leave a partial routes/islands
    // snapshot for a later `buildStart` to adopt — the pass would then never
    // scan the real tree. Drop only THIS scan's record: a replacement server
    // (Vite restart) may already own the slot.
    if (peekStartupScanHandoff(state) === startup) clearStartupScanHandoff(state);
    throw error;
  }
  // Vite may run buildStart on the first resolveId. Its full admission already
  // owns the current routes when this startup pass returns; the pass is
  // authoritative then and this scan has nothing left to publish or hand over.
  if (
    state.devScanResolver !== resolver ||
    state.ctx.phase1.cachedRoutes !== previousRoutes ||
    startup.consumedByBuildStart
  ) {
    if (peekStartupScanHandoff(state) === startup) clearStartupScanHandoff(state);
    return;
  }
  startup.admission = admission;
  publishPackageAdmission(state, admission);
}

/**
 * Under the AUTO admission default (the value omitted, 'auto', or an explicit
 * array) the scan first DERIVES the admitted set from the app's real module
 * graph — every package-owned element module the routes, islands, layouts and
 * components reach, attributed by its owner package (`deriveAdmittedPackages`).
 * Explicit entries merge on top and outrank a derived claim on a shared tag
 * (`mergeAdmittedManifests`); 'manual' turns the derivation off entirely.
 */
export async function collectPackageAdmission(
  state: OpenPluginState,
  routes: readonly RouteEntry[],
  {
    resolve = state.resolveModule,
    islandFiles = state.ctx.phase1.islandFiles,
    sources = scanSourcesOf(state),
  }: {
    resolve?: ModuleWalkResolver;
    islandFiles?: readonly string[];
    sources?: ModuleScanSources;
  } = {},
): Promise<PackageAdmission> {
  const declared = state.resolvedOptions.packageIslands;
  const mode: 'auto' | 'manual' = declared === 'manual' ? 'manual' : 'auto';
  const explicit = Array.isArray(declared) ? [...new Set(declared)] : [];
  const root = projectRoot(state);

  // The explicit list keeps the manifest scan's fail-closed behavior verbatim
  // (a listed package claimed component-packageness: missing, absent or
  // malformed manifests are coded failures). Resolution anchors at the app
  // root, the same anchor the consumer's own node_modules defines.
  const explicitScans = explicit.length > 0 ? await scanPackageManifests(explicit, root) : [];
  const explicitManifests = explicitScans.map((scanned) => scanned.manifest);
  // Two channel tables, never one (audit RK-08 remediation): the explicit list
  // and the derivation can resolve the SAME package name to DIFFERENT install
  // copies (the app root's copy vs. a dependency's nested copy). The merge keeps
  // the explicit manifest for that name and drops the derived one, so the digest
  // row must carry the EXPLICIT load's version. One shared map let the derived
  // loop overwrite the explicit row; the digest then described a copy the
  // admission never admitted, so editing the admitted manifest moved no row and
  // the dev restart gate stayed shut.
  const explicitVersions = new Map<string, string>(
    explicitScans.map((scanned) => [scanned.manifest.packageName, scanned.version]),
  );

  // Derivation FIRST (so its facts precede every phase1 consumer): the
  // admitted set is the app's real render graph, not its dependency list.
  const derived =
    mode === 'auto' && resolve !== undefined
      ? await deriveAdmittedPackages({
          root,
          resolve,
          sources,
          routes,
          routesDir: state.resolvedOptions.routesDir!,
          islandsDir: state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR,
          islandFiles,
          layout: state.resolvedOptions.layout,
          layouts: state.resolvedOptions.layouts,
        })
      : undefined;
  const { manifests } = mergeAdmittedManifests({
    explicit: explicitManifests,
    derived: derived?.manifests ?? [],
  });
  // The merge's ownership rule is the version-selection rule: an explicit entry
  // always owns its package name (a same-named derived manifest is dropped), so
  // an admitted name resolves to the explicit load's version; every other
  // admitted manifest is the derived one.
  const admittedVersions = new Map<string, string>();
  for (const manifest of manifests) {
    const version =
      explicitVersions.get(manifest.packageName) ??
      derived?.manifestVersions.get(manifest.packageName);
    if (version !== undefined) admittedVersions.set(manifest.packageName, version);
  }
  return {
    root,
    mode,
    manifests,
    derived,
    manifestVersion: admissionManifestVersion(manifests, admittedVersions),
  };
}

/** Publish the current admission set to the entry and style consumers. */
export function publishPackageAdmission(
  state: OpenPluginState,
  { root, mode, manifests, derived, manifestVersion }: PackageAdmission,
): void {
  // The diagnostics land before publishing: what the derivation
  // could not admit is named, with the fix, before anything consumes the set.
  // The two fatal classes also print through the log first — the bundler's
  // buildStart error surface does not carry the thrown message to the CLI on
  // rolldown-vite 8 (pre-existing; verified on the alpha15 baseline), and a
  // coded diagnostic that never reaches the developer is not a diagnostic.
  // Each report class is FIRST an envelope record (#1612) — the machine-
  // readable exit replays it — and the human line is derived from the same
  // record, so the `[CODE]` token contract and the envelope cannot drift.
  for (const entry of derived?.manifestLess ?? []) {
    const warning = {
      code: PackageAdmissionErrorCode.MANIFEST_LESS,
      severity: 'warning',
      phase: 'build',
      message:
        `The component package "${entry.packageName}" is imported by this app (${entry.module}) ` +
        `but has no valid OpenElement manifest (${entry.reason}), so it can never deliver: ` +
        'its components render as unknown elements (no declarative shadow root, no stylesheet link).',
      file: entry.module,
      hint:
        "Ship a `manifest` export through the package's `./manifest` subpath, " +
        'or stop expecting component delivery from it.',
    } as const;
    recordBuildDiagnostic(warning);
    log.warn(formatDiagnosticLine(warning));
  }
  for (const entry of derived?.dynamicUnproven ?? []) {
    const warning = {
      code: PackageAdmissionErrorCode.DYNAMIC_UNPROVEN,
      severity: 'warning',
      phase: 'build',
      message:
        `"${entry.importer}" imports "${entry.specifier}" (package "${entry.packageName}") ` +
        'only through a dynamic import(), which the scan cannot prove statically, ' +
        'so the package is not admitted.',
      file: entry.importer,
      hint: `Declare "${entry.packageName}" in \`packageIslands\` in openelement.config.ts to admit it.`,
    } as const;
    recordBuildDiagnostic(warning);
    log.warn(formatDiagnosticLine(warning));
  }
  // The derivation's per-module exclusion notes (unreadable sources, refused
  // analyses, unresolvable dynamic imports): the same admission diagnostics
  // channel, non-fatal, each with its code and reason — reported, never
  // silent, exactly like the walk bound above.
  for (const note of derived?.notes ?? []) {
    const warning = {
      code: note.code,
      severity: 'warning',
      phase: 'build',
      message: note.message,
      ...(note.file !== undefined ? { file: note.file } : {}),
    } as const;
    recordBuildDiagnostic(warning);
    log.warn(formatDiagnosticLine(warning));
  }

  state.ctx.phase1.packageAdmissionMode = mode;
  state.ctx.phase1.packageManifests = manifests;
  // The content/version stamp the dev restart gate compares (audit RK-08).
  state.ctx.phase1.packageManifestVersion = manifestVersion;
  state.packageAdmissionFiles = derived?.files;

  // Extract island declarations from manifests.
  state.ctx.phase1.packageIslandDecls = buildPackageIslandDecls(
    manifests,
    state.resolvedOptions.island?.upgradeStrategy,
  );
  if (manifests.length === 0) return;
  log.info(
    `Package islands: ${state.ctx.phase1.packageIslandDecls.map((i) => i.tagName).join(', ')}`,
  );
  syncDerivedNoExternal(state, manifests);
  // A package component publishes its host root and authored sheets in the
  // manifest; register them in the build's style declaration carrier so they
  // travel the same plan a local island's `styles` declaration rides.
  registerPackageIslandStyleDeclarations(
    state.ctx,
    state.ctx.phase1.packageIslandDecls,
    manifests,
    {
      root,
      workspaceRoot: state.workspaceRoot,
    },
  );
}

/**
 * Append the scan-admitted packages to the SSR externalization list.
 *
 * The config loader derives `ssr.noExternal` from the EXPLICIT list at
 * config-resolution time; the derivation runs later (buildStart), so the
 * derived names are appended here — to `resolvedOptions` (the object the
 * Phase 2 client build reads) and to the live RESOLVED config (the list the
 * dev server's SSR environment externalizes by). Additive with dedup: a
 * caller's own entries are never displaced.
 */
function syncDerivedNoExternal(
  state: OpenPluginState,
  manifests: readonly { packageName: string }[],
): void {
  const names = manifests.map((manifest) => manifest.packageName);
  const options = state.resolvedOptions;
  const existing = options.ssr?.noExternal ?? [];
  const added = names.filter((name) => !existing.includes(name));
  if (added.length > 0) {
    options.ssr = { ...options.ssr, noExternal: [...existing, ...added] };
    state.derivedNoExternal = [...(state.derivedNoExternal ?? []), ...added];
  }
  const resolvedSsr = state.resolvedConfig?.ssr as
    | { noExternal?: (string | RegExp)[] | true }
    | undefined;
  if (resolvedSsr === undefined) return;
  if (resolvedSsr.noExternal === true) return; // absorbing value; nothing to add
  const resolvedExisting = resolvedSsr.noExternal ?? [];
  const resolvedMerged = [...new Set([...resolvedExisting, ...names])];
  if (resolvedMerged.length !== resolvedExisting.length) {
    resolvedSsr.noExternal = resolvedMerged;
  }
}
