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
import { PackageAdmissionErrorCode } from '../internal/error-codes.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from './internal/build-diagnostics.ts';
import { createLogger } from '@openelement/element';

const log = createLogger('router-vite');

interface PackageAdmission {
  root: string;
  mode: 'auto' | 'manual';
  manifests: OpenElementPackageManifest[];
  derived: DerivedAdmission | undefined;
}

/** Make the complete admission set available before the dev style hooks run. */
export async function scanStartupPackageIslands(
  state: OpenPluginState,
  resolver: ModuleWalkResolver,
  sources: ModuleScanSources = scanSourcesOf(state),
): Promise<void> {
  const previousRoutes = state.ctx.phase1.cachedRoutes;
  const root = projectRoot(state);
  const [routes, islandFiles] =
    state.resolvedOptions.packageIslands === 'manual'
      ? [[], []]
      : await Promise.all([
          // `root` is the scan anchor for the RELATIVE routesDir, the same
          // anchor `deriveAdmittedPackages` below and the phase-1 scan use.
          scanRoutes(state.resolvedOptions.routesDir!, '', { root }),
          scanIslands(resolvePath(root, state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR)),
        ]);
  const admission = await collectPackageAdmission(state, routes, {
    resolve: resolver,
    islandFiles,
    sources,
  });
  // Vite may run buildStart on the first resolveId. Its full admission
  // already owns the current routes when this startup pass returns.
  if (state.devScanResolver === resolver && state.ctx.phase1.cachedRoutes === previousRoutes) {
    publishPackageAdmission(state, admission);
  }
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
  const explicitManifests = explicit.length > 0 ? await scanPackageManifests(explicit, root) : [];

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
  return { root, mode, manifests, derived };
}

/** Publish the current admission set to the entry and style consumers. */
export function publishPackageAdmission(
  state: OpenPluginState,
  { root, mode, manifests, derived }: PackageAdmission,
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
  registerPackageIslandStyleDeclarations(state.ctx.phase1.packageIslandDecls, manifests, {
    root,
    workspaceRoot: state.workspaceRoot,
  });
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
