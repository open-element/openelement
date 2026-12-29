/**
 * Cross-module recipe-graph scanning.
 *
 * The dev host's authoritative recipe graph: publish one scanned graph (with
 * the A18-04 I2 class-candidate registry upkeep and the boundary reports),
 * re-derive it for an island rescan, and answer whether the observable facts
 * changed for the watcher.
 */

import { scanSourcesOf, type ModuleScanSources } from './internal/scan-module-sources.ts';
import type { OpenPluginState } from './plugin-config.ts';
import type { RecipeModuleGraphScan } from './internal/recipe-module-graph.ts';
import { recipeModuleGraphFactsChanged } from './internal/recipe-graph-facts.ts';
import { deriveRecipeModuleGraphScan } from './dev-recipe-scan.ts';
import { registerPackageComponentCandidates } from './internal/package-class-candidates.ts';
import { reportScanWarning } from './internal/build-diagnostics.ts';
import { createLogger } from '@openelement/element/internal/logger';

const log = createLogger('router-vite');

/** Publish one scanned graph on the instance and report its boundaries. */
function publishRecipeModuleGraphScan(state: OpenPluginState, scan: RecipeModuleGraphScan): void {
  const previous = state.recipeModuleGraph;
  state.recipeModuleGraph = scan;
  // A18-04 I2: the dev class-candidate registry must hold the PRECOMPILED
  // package components' DECLARED tokens before the first document render
  // (the dev sheet compiles from this registry on every request), and a
  // package module no longer composed must drop its previous row. The
  // transform-time write is guarded too (plugin-hmr), so the later
  // authoritative "tidied" writes restate these facts instead of erasing them.
  if (state.produceMode === 'serve') {
    for (const fact of scan.packageComponents.values()) {
      registerPackageComponentCandidates(state.classCandidates, scan, fact);
    }
    for (const moduleId of previous?.packageComponents.keys() ?? []) {
      if (!scan.packageComponents.has(moduleId)) state.classCandidates.remove(moduleId);
    }
  }
  for (const note of scan.notes) reportScanWarning(log, note);
  if (scan.recipeModuleCount > 0) {
    log.info(
      `Cross-module recipe graph: ${scan.recipeModuleCount} recipe module(s) reached from ` +
        `${scan.islandSeedCount} island(s)`,
    );
  }
}

/**
 * Derive this plugin instance's cross-module recipe graph.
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
  sources: ModuleScanSources = scanSourcesOf(state),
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
 * Recompute the recipe graph for the dev watcher and report whether its
 * observable facts changed.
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
export async function refreshRecipeModuleGraph(
  state: OpenPluginState,
  sources: ModuleScanSources = scanSourcesOf(state),
): Promise<boolean> {
  const previous = state.recipeModuleGraph;
  const next = await deriveRecipeModuleGraphScan(state, sources);
  if (next === null) {
    state.recipeModuleGraph = null;
    return previous !== null;
  }
  publishRecipeModuleGraphScan(state, next);
  return recipeModuleGraphFactsChanged(previous, next);
}
