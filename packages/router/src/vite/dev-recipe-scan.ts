/**
 * dev-recipe-scan.ts — the dev host's recipe-scan derivation (ADR-0185 D-1/D-2;
 * A18-04 I2/I3).
 *
 * Extracted from the scanners plugin so the scan inventory (the host's island
 * seeds), the dev-only manifest cache token and the A18-04 I3 package-sheet
 * delivery join are ONE host-side unit: the plan derives the seeds and the
 * delivery identities from the same island list, so the scan and the sheets it
 * delivers cannot disagree.
 *
 * Shared by the `buildStart`/rescan publish path (`scanRecipeModuleGraphInto`)
 * and the watcher's re-derive-and-compare path (`refreshRecipeModuleGraph`).
 */

import type { RecipeModuleGraphScan } from './internal/recipe-module-graph.ts';
import { scanRecipeModuleGraph } from './internal/recipe-module-graph.ts';
import { recipeIslandPlan, recipeIslandPlanEntries } from './internal/recipe-island-plan.ts';
import { createStateGeneratedElementSiteResolver } from './internal/generated-element-site-state.ts';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import { scanSourcesOf, type ModuleScanSources } from './internal/scan-module-sources.ts';
import { projectRoot } from './internal/project-root.ts';
import type { OpenPluginState } from './plugin-config.ts';
import { refreshGeneratedElementHostIdentities } from './internal/ssg/generated-element-host-refresh.ts';

/**
 * Derive the scan this plugin instance's state currently describes, WITHOUT
 * publishing it. Shared by the buildStart/rescan publish path and the dev
 * watcher's re-derive-and-compare path.
 *
 * Returns `null` for a scan path that never captured the bundler resolver: the
 * pre-slice behavior keeps no recipe facts, so an imported JSX tag still refuses
 * with the compiler's authored diagnostic instead of a guessed resolution.
 */
export async function deriveRecipeModuleGraphScan(
  state: OpenPluginState,
  sources?: ModuleScanSources,
): Promise<RecipeModuleGraphScan | null> {
  const resolve = state.resolveModule;
  const root = projectRoot(state);
  if (resolve === undefined) return null;
  const islandsDir = state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR;
  // The dev host's share of the scan: the SAME seed + package-sheet delivery
  // plan the client build derives (A18-04 I3), from this instance's scan state.
  const recipePlan = recipeIslandPlan(state.ctx, {
    root,
    islandsDir,
    workspaceRoot: state.workspaceRoot,
    islands: recipeIslandPlanEntries(state.ctx.phase1.islandTagNames, state.ctx.phase1.islandFiles),
    meta: state.ctx.phase1.islandMeta,
    site: createStateGeneratedElementSiteResolver(state),
  });
  const typeDependencies = new Set<string>();
  const scan = await scanRecipeModuleGraph({
    root,
    ...(state.workspaceRoot === undefined ? {} : { workspaceRoot: state.workspaceRoot }),
    resolve,
    project: state.compilerProject,
    islandSeeds: recipePlan.seeds(),
    sources: sources ?? scanSourcesOf(state),
    // DEV ONLY: the Compiler's consulted type dependencies join the re-derive
    // trigger set. A build scans once, so it pays nothing here. (Manifest reads
    // need no mode: every channel goes through the ONE content-versioned reader,
    // audit RK-08.)
    ...(state.produceMode === 'serve'
      ? {
          addWatchFile: (file: string) => {
            typeDependencies.add(file);
          },
        }
      : {}),
  });
  // The declared package sheets join the style carrier BEFORE any consumer of
  // the dev style channel reads it (the island rescan path orders this scan
  // before the route-style derivation; the channels read lazily).
  await refreshGeneratedElementHostIdentities(state, scan.resolve, sources);
  recipePlan.join(scan);
  state.recipeIslandPlan = recipePlan;
  // Vite's runtime walk omits type-only imports and program declarations.
  // Reuse the dependencies the Compiler actually consulted for recipe admission.
  return typeDependencies.size === 0
    ? scan
    : { ...scan, files: [...new Set([...scan.files, ...typeDependencies])] };
}
