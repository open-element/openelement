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
import type { ModuleScanSources } from './internal/scan-module-sources.ts';
import { projectRoot, type OpenPluginState } from './plugin-config.ts';
import {
  fileToTagName,
  scanRoutes,
  takeRouteScanDiagnostics,
} from './internal/ssg/route-scanner.ts';
import { scanStaticComponents } from './internal/ssg/static-component-scanner.ts';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import { scanDeclaredElementTags } from './internal/ssg/declared-element-tags.ts';
import { setPhase1GeneratedHostFacts } from './internal/ssg/generated-host-facts.ts';
import { registerIslandStyleDeclaration } from './internal/island-style-declarations.ts';
import {
  registerPackageIslandStyleDeclarations,
  scanIslandMeta,
  scanIslands,
} from './internal/ssg/island-scanner.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from './internal/build-diagnostics.ts';
import { createLogger } from '@openelement/element';
import { generateEntry } from './plugin-entry.ts';

const log = createLogger('router-vite');

/** Scan routes + static components into ctx; returns the route entries. */
export async function scanRoutesAndStaticComponents(
  state: OpenPluginState,
  sources?: ModuleScanSources,
): Promise<RouteEntry[]> {
  // The routes dir is a convention of the PROJECT root: the resolved Vite
  // config's `root` is the ONE owner (`projectRoot`), so the scan, the package
  // admission derivation and the dev watcher all read the same tree even when
  // the process cwd is elsewhere.
  const routes = await scanRoutes(state.resolvedOptions.routesDir!, '', {
    root: projectRoot(state),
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
 */
export async function scanDeclaredTagsInto(
  state: OpenPluginState,
  routes: readonly RouteEntry[],
  sources?: ModuleScanSources,
): Promise<void> {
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
    return;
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
  state.ctx.phase1.declaredElementTags = scanned.tags;
  state.ctx.phase1.declaredElementHostExports = scanned.hostExports;
  setPhase1GeneratedHostFacts(state.ctx.phase1, {
    declaredHostIdentities: scanned.hostIdentities,
    declaredHostRefusals: scanned.refusedHosts,
  });
  if (scanned.tags.size > 0) {
    log.info(`Declared element tags: ${[...scanned.tags.values()].sort().join(', ')}`);
  }
}

/** Rescan the islands dir into ctx; returns the islands root for later reuse. */
export async function scanIslandsIntoCtx(state: OpenPluginState): Promise<string> {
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
  const islandFiles = await scanIslands(islandsRoot);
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
    registerIslandStyleDeclaration(declaration);
  }
}
