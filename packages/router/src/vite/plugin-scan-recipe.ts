/**
 * Cross-module recipe-graph scanning of the scanner hub (extracted from
 * plugin-scanners.ts).
 *
 * The dev host's authoritative recipe graph: publish one scanned graph (with
 * the A18-04 I2 class-candidate registry upkeep and the boundary reports),
 * re-derive it for an island rescan, and answer whether the observable facts
 * changed for the watcher.
 */

import type { ModuleScanSources } from './internal/scan-module-sources.ts';
import type { OpenPluginState } from './plugin-config.ts';
import type { RecipeModuleGraphScan } from './internal/recipe-module-graph.ts';
import { recipeModuleGraphFactsChanged } from './internal/recipe-graph-facts.ts';
import { deriveRecipeModuleGraphScan } from './dev-recipe-scan.ts';
import { registerPackageComponentCandidates } from './internal/package-class-candidates.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from './internal/build-diagnostics.ts';
import { createLogger } from '@openelement/element';

const log = createLogger('router-vite');

/** The package modules the PREVIOUS scan published (for the dev sheet's cleanup). */
function previousPackageModuleIds(state: OpenPluginState): readonly string[] {
  return [...(state.recipeModuleGraph?.packageComponents.keys() ?? [])];
}

/** Publish one scanned graph on the instance and report its boundaries. */
function publishRecipeModuleGraphScan(state: OpenPluginState, scan: RecipeModuleGraphScan): void {
  const previousPackageModules = new Set(previousPackageModuleIds(state));
  state.recipeModuleGraph = scan;
  // A18-04 I2: the dev class-candidate registry must hold the PRECOMPILED
  // package components' DECLARED tokens before the first document render
  // (the dev sheet compiles from this registry on every request), and a
  // package module no longer composed must drop its previous row. The
  // transform-time write is guarded too (plugin-hmr), so the later
  // authoritative "tidied" writes restate these facts instead of erasing them.
  if (state.produceMode === 'serve' && state.recipeModuleGraph !== null) {
    for (const [moduleId, fact] of scan.packageComponents) {
      previousPackageModules.delete(moduleId);
      registerPackageComponentCandidates(state.classCandidates, scan, fact);
    }
    for (const moduleId of previousPackageModules) state.classCandidates.remove(moduleId);
  }
  for (const note of scan.notes) {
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
  if (scan.recipeModuleCount > 0) {
    log.info(
      `Cross-module recipe graph: ${scan.recipeModuleCount} recipe module(s) reached from ` +
        `${scan.islandSeedCount} island(s)`,
    );
  }
}

/**
 * Derive this plugin instance's authoritative cross-module recipe graph
 * (ADR-0185 D-1/D-2/D-5, PR2 B4).
 *
 * The DEV transform calls the compiler lane entries directly (`plugin-hmr.ts`),
 * so it needs the same two host facts the inline build hosts pass to
 * `compiledElementPlugin`: which modules are component-recipe modules (and which
 * exports), and what an authored specifier resolves to. This scan is their one
 * producer: it walks the island entries' static import graph through the
 * captured bundler resolver, asks the compiler for the per-module component
 * facts, and records the consumer root kinds the class-candidate channel needs.
 *
 * Runs after the declared-tag scan (the site-root facts read the same
 * declarations) and before any transform can ask the compiler. An island rescan
 * re-runs it: adding/removing an island changes the entry set.
 */
export async function scanRecipeModuleGraphInto(
  state: OpenPluginState,
  sources?: ModuleScanSources,
): Promise<void> {
  const scan = await deriveRecipeModuleGraphScan(state, sources);
  if (scan === null) {
    // A scan path that never captured the bundler resolver keeps the pre-slice
    // behavior: no recipe facts.
    state.recipeModuleGraph = null;
    return;
  }
  publishRecipeModuleGraphScan(state, scan);
}

/**
 * Dev-watcher entry point (ADR-0185 HMR limitation): re-derive the recipe graph
 * and answer whether the OBSERVABLE facts changed.
 *
 * This is not a second producer: it publishes through the same derivation and
 * the same `state.recipeModuleGraph` carrier the buildStart scan and every
 * island rescan use. The watcher owns what happens on `true` (invalidate the
 * fact-consuming modules and the virtual entries, then full-reload); on `false`
 * it must leave the module graph alone so an ordinary content edit keeps its
 * ordinary HMR. A throw propagates: the old facts stay published and fail
 * closed through the compiler, and the caller reports the failure through the
 * dev recovery channel.
 */
export async function refreshRecipeModuleGraph(state: OpenPluginState): Promise<boolean> {
  const previous = state.recipeModuleGraph;
  const next = await deriveRecipeModuleGraphScan(state);
  if (next === null) {
    state.recipeModuleGraph = null;
    return previous !== null;
  }
  publishRecipeModuleGraphScan(state, next);
  return recipeModuleGraphFactsChanged(previous, next);
}
