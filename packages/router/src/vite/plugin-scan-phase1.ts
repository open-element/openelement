/**
 * Phase-1 scanning helpers of the scanner hub (extracted from
 * plugin-scanners.ts).
 *
 * The buildStart scan pass and the dev rescans share these steps: scan the
 * routes + static components, re-read every reachable module's declared tag,
 * scan the islands dir into ctx, re-register the page-local style
 * declarations, and regenerate/sync the entry descriptor.
 */

import { join } from 'pathe';
import type { RouteEntry } from './framework.ts';
import { scanSourcesOf, type ModuleScanSources } from './internal/scan-module-sources.ts';
import { projectRoot, type OpenPluginState } from './plugin-config.ts';
import {
  fileToTagName,
  scanRoutes,
  takeRouteScanDiagnostics,
} from './internal/ssg/route-scanner.ts';
import { scanStaticComponents } from './internal/ssg/static-component-scanner.ts';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import {
  DeclaredElementTagScanCode,
  scanDeclaredElementTags,
  type ScanDeclaredElementTagsResult,
} from './internal/ssg/declared-element-tags.ts';
import {
  phase1GeneratedHostFacts,
  setPhase1GeneratedHostFacts,
  type Phase1GeneratedHostFacts,
} from './internal/ssg/generated-host-facts.ts';
import { ownsGeneratedLaneKind } from './internal/ssg/generated-element-host-metadata.ts';
import { registerIslandStyleDeclaration } from './internal/island-style-declarations.ts';
import {
  registerPackageIslandStyleDeclarations,
  scanIslandMeta,
  scanIslands,
} from './internal/ssg/island-scanner.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from './internal/build-diagnostics.ts';
import { createLogger } from '@openelement/element';
import { stableModuleId } from '@openelement/compiler';
import { generateEntry } from './plugin-entry.ts';

const log = createLogger('router-vite');

/** Scan routes + static components into ctx; returns the route entries. */
export async function scanRoutesAndStaticComponents(
  state: OpenPluginState,
  sources: ModuleScanSources = scanSourcesOf(state),
  /**
   * DUP-10: routes a dev-startup scan in this same cold start already
   * classified. The pass adopts them instead of scanning the routes dir a
   * second time; the static-component discovery below still runs (it is the
   * startup scan's missing half).
   */
  scannedRoutes?: readonly RouteEntry[],
): Promise<RouteEntry[]> {
  // The routes dir is a convention of the PROJECT root: the resolved Vite
  // config's `root` is the ONE owner (`projectRoot`), so the scan, the package
  // admission derivation and the dev watcher all read the same tree even when
  // the process cwd is elsewhere.
  const routes =
    scannedRoutes !== undefined
      ? [...scannedRoutes]
      : await scanRoutes(state.resolvedOptions.routesDir!, '', {
          root: projectRoot(state),
          // DUP-02: one pass owns the route bytes; every later walk reads them
          // through the same memo instead of re-reading the same page modules.
          sources,
        });
  // The route scan's Tier-2 degradation notes surface through the envelope
  // channel (#1612): reported, never silent, never fatal. Warnings print on
  // the build log; the advisory class (the normal no-tagName-export note)
  // stays at debug so a routine site is not told anything surprising.
  for (const diagnostic of takeRouteScanDiagnostics()) {
    const envelope = {
      code: diagnostic.code,
      severity: diagnostic.severity,
      phase: 'build',
      message: diagnostic.message,
      file: diagnostic.file,
    } as const;
    recordBuildDiagnostic(envelope);
    if (diagnostic.severity === 'info') log.debug(formatDiagnosticLine(envelope));
    else log.warn(formatDiagnosticLine(envelope));
  }
  const resolve = state.resolveModule;
  if (resolve === undefined) {
    // The scan's reachability is the BUNDLER's: without its resolver a component
    // reached through an alias or a `package.json` imports subpath would be
    // invisible here — the silent DSD loss defect B fixed. Fail closed instead
    // of falling back to a narrower walk of our own.
    throw new Error(
      '[openElement] static component discovery requires the build resolver ' +
        '(buildStart captures it); refusing to scan with relative imports only',
    );
  }
  const staticScan = await scanStaticComponents({
    root: projectRoot(state),
    routesDir: state.resolvedOptions.routesDir!,
    islandsDir: state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR,
    routes,
    resolve,
    sources,
  });
  state.ctx.phase1.staticComponents = staticScan.declarations;
  // The page-local components' declared sheets (P-2). They are RE-registered here
  // because the island scan resets the carrier later in this same buildStart —
  // that reset is the island scan's authority over ISLANDS, not over a page-local
  // component, which has no islands-dir entry to be re-read from.
  state.ctx.phase1.pageLocalStyleDeclarations = staticScan.styleDeclarations;
  // The discovery walk's boundaries are NOT silent: a partial registry must
  // say so through the same envelope channel as every other scan degradation
  // (#1612) — the machine-readable exit replays it, the log carries the line.
  for (const diagnostic of staticScan.notes) {
    const envelope = {
      code: diagnostic.code,
      severity: 'warning',
      phase: 'build',
      message: diagnostic.message,
      ...(diagnostic.file !== undefined ? { file: diagnostic.file } : {}),
    } as const;
    recordBuildDiagnostic(envelope);
    log.warn(formatDiagnosticLine(envelope));
  }
  return routes;
}

/**
 * Read every reachable module's sidecar-declared tag into ctx (the
 * generated-element site resolver's second source).
 *
 * The seeds are the same three the package-admission derivation walks (page
 * routes, local islands, layout modules), so one reachability convention covers
 * the app's whole authored graph. A page-local component (`app/site-ui/…`) is
 * reached through its importing route, which is exactly the module the scan
 * needs to see. The walk's own boundaries ride the build-diagnostics envelope:
 * a partial map is a reported fact, never a silent one.
 *
 * @returns the modules this pass could not read or compile and whose last-known
 *   declaration it carried forward (empty at buildStart). The dev rescan uses
 *   the set for the OTHER per-module facts of the same read (the page-local
 *   style declarations), so one transient degradation is carried consistently
 *   across every carrier the route scan owns.
 */
export async function scanDeclaredTagsInto(
  state: OpenPluginState,
  routes: readonly RouteEntry[],
  sources: ModuleScanSources = scanSourcesOf(state),
): Promise<ReadonlySet<string>> {
  const resolve = state.resolveModule;
  const root = projectRoot(state);
  const routesDir = state.resolvedOptions.routesDir!;
  const islandsDir = state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR;
  const seeds: string[] = [];
  for (const route of routes) {
    if (route.type !== 'page' || route.special) continue;
    seeds.push(join(root, routesDir, route.filePath));
  }
  for (const file of state.ctx.phase1.islandFiles) {
    seeds.push(join(root, islandsDir, file));
  }
  for (const shell of [
    state.resolvedOptions.layout,
    ...Object.values(state.resolvedOptions.layouts ?? {}),
  ]) {
    if (!shell || typeof shell !== 'object' || typeof shell.import !== 'string') continue;
    seeds.push(join(root, shell.import));
  }
  if (resolve === undefined) {
    // The scan is resolver-driven (alias/imports/package specifiers are the
    // bundler's answers). Rescan paths that never captured one keep the map
    // empty, which is the pre-slice behavior: the resolver falls through to
    // the path convention exactly as before.
    state.ctx.phase1.declaredElementTags = new Map();
    state.ctx.phase1.declaredElementHostExports = new Map();
    setPhase1GeneratedHostFacts(state.ctx.phase1, {
      declaredHostIdentities: new Map(),
      declaredHostRefusals: [],
    });
    return EMPTY_TRANSIENT_MODULES;
  }
  const scanned = await scanDeclaredElementTags({
    root,
    projectCompiler: state.compilerProject?.compileGeneratedElement,
    workspaceRoot: state.workspaceRoot,
    resolve,
    seeds,
    sources,
    // An .mdx route's tag derives from its route-relative path, so the scan needs
    // the same routes dir the lowering gets.
    routesDir,
  });
  for (const note of scanned.notes) {
    const envelope = {
      code: note.code,
      severity: 'warning',
      phase: 'build',
      message: note.message,
      ...(note.file !== undefined ? { file: note.file } : {}),
    } as const;
    recordBuildDiagnostic(envelope);
    log.warn(formatDiagnosticLine(envelope));
  }
  // A DEV RESCAN may run while the author is mid-edit and a module cannot be
  // read or compiled; the last known declaration of exactly those modules is
  // carried forward instead of being erased (see the helper). Every usable
  // module's fresh answer still replaces its old fact.
  const merged = carryForwardLastKnownDeclarations(state, scanned, root);
  state.ctx.phase1.declaredElementTags = merged.tags;
  state.ctx.phase1.declaredElementHostExports = merged.hostExports;
  setPhase1GeneratedHostFacts(state.ctx.phase1, {
    declaredHostIdentities: merged.hostIdentities,
    declaredHostRefusals: merged.hostRefusals,
  });
  if (merged.tags.size > 0) {
    log.info(`Declared element tags: ${[...merged.tags.values()].sort().join(', ')}`);
  }
  return merged.transientModuleIds;
}

/** No transient module: the shared empty answer (never a fresh mutable set). */
const EMPTY_TRANSIENT_MODULES: ReadonlySet<string> = new Set();

/** The previous declared facts a scan kept (see {@linkcode carryForwardLastKnownDeclarations}). */
interface CarriedDeclaredFacts {
  readonly tags: ReadonlyMap<string, string>;
  readonly hostExports: ReadonlyMap<string, string>;
  readonly hostIdentities: Phase1GeneratedHostFacts['declaredHostIdentities'];
  readonly hostRefusals: Phase1GeneratedHostFacts['declaredHostRefusals'];
  /** The modules whose last-known declaration this pass had to keep. */
  readonly transientModuleIds: ReadonlySet<string>;
}

/**
 * Take this scan's declared facts, carrying the LAST KNOWN fact forward for the
 * modules this pass could not read or compile.
 *
 * The scan's own contract is "a module whose sidecar cannot be read or parsed
 * contributes nothing and is REPORTED" — right for a BUILD, where a broken
 * module cannot ship. A DEV RESCAN at the same moment is a different situation:
 * the author is mid-edit (the write -> break -> revert sequence #1827 records),
 * and the previous pass's facts are the last HEALTHY answer. Dropping them made
 * the degradation permanent — the generated entry's host pairing is emitted
 * from these maps, so the reverted component could never render again without a
 * restart (the `#1827` dev recovery row).
 *
 * Two transient shapes are carried:
 *
 * 1. the sidecar could not be read/parsed this pass (`SIDECAR_UNREADABLE`
 *    notes, already logged as warning diagnostics by the caller);
 * 2. the sidecar parsed and recorded its tag, but the generated-element lane
 *    DECLINED the module this pass (`lane-declined` / `compiler-declined`)
 *    while the previous pass OWNED it. A syntactically broken edit produces
 *    exactly this shape: the tolerant sidecar reader still finds
 *    `defineIslandConfig`, while the project compile declines the module — the
 *    previous admitted identity is the last good host pairing.
 *
 * A module the walk no longer reaches, and every module whose sidecar parsed
 * and compiled, still replaces/removes its old fact: the scan stays
 * authoritative, it only refuses to interpret "cannot use it right now" as "the
 * declaration is gone". Each carried fact is surfaced by a warning, never
 * silent.
 */
function carryForwardLastKnownDeclarations(
  state: OpenPluginState,
  scanned: ScanDeclaredElementTagsResult,
  root: string,
): CarriedDeclaredFacts {
  const previousTags = state.ctx.phase1.declaredElementTags;
  const previousHostExports = state.ctx.phase1.declaredElementHostExports;
  const previousFacts = phase1GeneratedHostFacts(state.ctx.phase1);
  const tags = new Map(scanned.tags);
  const hostExports = new Map(scanned.hostExports);
  const hostIdentities = new Map(scanned.hostIdentities);
  const hostRefusals = [...scanned.refusedHosts];
  if (previousTags.size === 0) {
    return {
      tags,
      hostExports,
      hostIdentities,
      hostRefusals,
      transientModuleIds: EMPTY_TRANSIENT_MODULES,
    };
  }
  const carriedIds = new Set<string>();
  for (const note of scanned.notes) {
    if (note.code !== DeclaredElementTagScanCode.SIDECAR_UNREADABLE) continue;
    if (note.file === undefined) continue;
    for (const moduleId of unreadableModuleIds(note.file, root, state.workspaceRoot)) {
      if (tags.has(moduleId)) continue;
      const tag = previousTags.get(moduleId);
      if (tag === undefined) continue;
      tags.set(moduleId, tag);
      carriedIds.add(moduleId);
      const hostExport = previousHostExports.get(moduleId);
      if (hostExport !== undefined && !hostExports.has(moduleId)) {
        hostExports.set(moduleId, hostExport);
      }
      const identity = previousFacts.declaredHostIdentities.get(moduleId);
      if (identity !== undefined && !hostIdentities.has(moduleId)) {
        hostIdentities.set(moduleId, identity);
      }
      const refusal = previousFacts.declaredHostRefusals.find((row) => row.moduleId === moduleId);
      if (refusal !== undefined && !hostRefusals.some((row) => row.moduleId === moduleId)) {
        hostRefusals.push(refusal);
      }
    }
  }
  for (const moduleId of scanned.tags.keys()) {
    if (carriedIds.has(moduleId)) continue;
    const identity = hostIdentities.get(moduleId);
    if (identity?.kind !== 'lane-declined' || identity.reason !== 'compiler-declined') continue;
    const previousIdentity = previousFacts.declaredHostIdentities.get(moduleId);
    if (previousIdentity === undefined || !ownsGeneratedLaneKind(previousIdentity.kind)) continue;
    hostIdentities.set(moduleId, previousIdentity);
    const hostExport = previousHostExports.get(moduleId);
    if (hostExport !== undefined) hostExports.set(moduleId, hostExport);
    carriedIds.add(moduleId);
  }
  if (carriedIds.size > 0) {
    log.warn(
      `Declared element tags: kept the last-known host identity of ${carriedIds.size} ` +
        'declaration(s) across a transient scan degradation (reported above); the next ' +
        'complete scan replaces them.',
    );
  }
  return { tags, hostExports, hostIdentities, hostRefusals, transientModuleIds: carriedIds };
}

/**
 * The stable module ids a reported file may be keyed by.
 *
 * An `.mdx` route's declaration is keyed by its VIRTUAL `.tsx` module id (the id
 * the transform compiles); its note names the authored markdown file.
 */
function unreadableModuleIds(
  file: string,
  root: string,
  workspaceRoot: string | undefined,
): string[] {
  const ids = [stableModuleId(file, root, workspaceRoot)];
  if (file.endsWith('.mdx')) ids.push(stableModuleId(`${file}.tsx`, root, workspaceRoot));
  return ids;
}

/**
 * Rescan the islands dir into ctx; returns the islands root for later reuse.
 *
 * `sources` is the pass that owns this scan (DUP-02) when the caller has one:
 * the island metadata read is memoized per module per pass, so a module another
 * stage of the same pass already read costs no second disk read. Absent means
 * "read for yourself" (a direct caller with no pass).
 */
export async function scanIslandsIntoCtx(
  state: OpenPluginState,
  sources: ModuleScanSources = scanSourcesOf(state),
  /**
   * DUP-10: the islands-directory listing a dev-startup scan in this same cold
   * start already produced. Only the listing is adopted; the per-island sidecar
   * scan below still runs (it is the startup scan's missing half).
   */
  scannedIslandFiles?: readonly string[],
): Promise<string> {
  // The islands dir is a convention of the PROJECT root, and the project root is
  // the RESOLVED Vite config's `root` — not a process cwd that a dev server may
  // legitimately leave behind (a host that boots a child dev server, a watcher
  // that restores cwd after startup). A dev island RESCAN used to scan from the
  // cwd and could therefore report "no islands" for a server whose root is
  // elsewhere: the rescan then REPLACED the scanned inventory with an empty one,
  // so every consumer of `islandFiles`/`islandTagNames` (the descriptor, the dev
  // client map, the component-sheet tagging) lost the app's islands after one
  // edit. `viteRoot` is the anchor the very same scan already uses for the
  // compiler identity; the cwd fallback only serves hosts without a config.
  const islandsRoot = join(
    projectRoot(state),
    state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR,
  );
  const islandFiles =
    scannedIslandFiles !== undefined ? [...scannedIslandFiles] : await scanIslands(islandsRoot);
  state.ctx.phase1.islandTagNames = islandFiles.map((f) => fileToTagName(f));
  state.ctx.phase1.islandFiles = islandFiles;
  // The compiler identity anchor is the actual Vite root (configResolved's
  // `cfg.root`), not an assumption that the process cwd is the project root;
  // the cwd fallback only serves hosts that never resolved a Vite config.
  state.ctx.phase1.islandMeta = await scanIslandMeta(
    islandsRoot,
    islandFiles,
    projectRoot(state),
    state.compilerProject?.compileGeneratedElement,
    sources,
    state.ctx,
  );
  // The island scan reset the style declaration carrier; re-register the
  // PAGE-LOCAL generated components' declared sheets (P-2) here: they have no
  // islands-dir entry for the scan to rediscover, so the reset above would
  // otherwise drop them.
  registerPageLocalStyleDeclarations(state);
  // The island scan reset the style declaration carrier; re-register the
  // admitted packages' declared sheets (idempotent, and order-independent with
  // the package scan that may run before or after this one).
  registerPackageIslandStyleDeclarations(
    state.ctx,
    state.ctx.phase1.packageIslandDecls ?? [],
    state.ctx.phase1.packageManifests ?? [],
    { root: projectRoot(state), workspaceRoot: state.workspaceRoot },
  );
  return islandsRoot;
}

/** Regenerate the entry descriptor from ctx and sync its SSR admission plan. */
export function syncEntryDescriptor(state: OpenPluginState, routes: RouteEntry[]): void {
  generateEntry(
    state,
    routes,
    state.ctx.phase1.islandTagNames,
    state.ctx.phase1.packageManifests,
    state.ctx.phase1.islandFiles,
  );
  if (state.entryDescriptor) {
    state.ctx.phase1.ssrAdmissionPlan = state.entryDescriptor.ssrAdmissionPlan;
  }
}

/**
 * Re-register the page-local GENERATED components' style declarations (P-2).
 *
 * Idempotent, and called after every place that owns the carrier's reset — the
 * island scan is that owner, and a page-local component has no islands-dir entry
 * for it to rediscover, so the caller has to put these records back.
 */
export function registerPageLocalStyleDeclarations(state: OpenPluginState): void {
  for (const declaration of state.ctx.phase1.pageLocalStyleDeclarations ?? []) {
    registerIslandStyleDeclaration(state.ctx, declaration);
  }
}
