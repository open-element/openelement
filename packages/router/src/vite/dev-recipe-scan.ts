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
import type { OpenPluginState } from './plugin-config.ts';
import { refreshGeneratedElementHostIdentities } from './internal/ssg/generated-element-host-refresh.ts';

/**
 * Dev scan-refresh manifest cache token (A18-04 I2). A re-scan MUST observe an
 * edited installed package manifest, but Node's ESM loader caches a module by
 * URL forever; a fresh token per re-derivation makes the shared manifest
 * loader import a new URL. Builds scan once, so they pass nothing and pay
 * nothing.
 */
let recipeScanOrdinal = 0;
function recipeScanCacheBusting(): string {
  recipeScanOrdinal += 1;
  return `${Date.now()}-${recipeScanOrdinal}`;
}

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
  const root = state.viteRoot ?? process.cwd();
  if (resolve === undefined) return null;
  const islandsDir = state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR;
  // The dev host's share of the scan: the SAME seed + package-sheet delivery
  // plan the client build derives (A18-04 I3), from this instance's scan state.
  const recipePlan = recipeIslandPlan({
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
    // DEV ONLY: every re-derivation re-reads installed package manifests, so an
    // edited manifest/package is picked up (and refused) on the refresh path
    // instead of being masked by the ESM module cache. A production build runs
    // its scans in one pass over one tree, so it keeps the ESM cache and pays
    // one import (its manifest edits are a rebuild, not an invalidate).
    ...(state.produceMode === 'serve'
      ? {
          cacheBusting: recipeScanCacheBusting(),
          addWatchFile: (file: string) => {
            typeDependencies.add(file);
          },
        }
      : {}),
  });
  // The declared package sheets join the style carrier BEFORE any consumer of
  // the dev style channel reads it (the island rescan path orders this scan
  // before the route-style derivation; the channels read lazily).
  await refreshGeneratedElementHostIdentities(state, scan.resolve);
  recipePlan.join(scan);
  state.recipeIslandPlan = recipePlan;
  // Vite's runtime walk omits type-only imports and program declarations.
  // Reuse the dependencies the Compiler actually consulted for recipe admission.
  return typeDependencies.size === 0
    ? scan
    : { ...scan, files: [...new Set([...scan.files, ...typeDependencies])] };
}
