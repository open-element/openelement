/**
 * @openelement/router — the plugin instance's generated-element site fact
 * (M09-1b) as a shared closure.
 *
 * ONE site resolver per plugin instance (one dev server / build host) must be
 * shared by the dev transform, the HMR shape comparison and the cross-module
 * recipe graph scan: the tag/root a module is compiled under and the sheet scope
 * its class tokens are attributed to are the same fact, and two closures could
 * drift (a rescan replaces the declared-tag map).
 *
 * The helper lives outside `plugin-config.ts` on purpose: the scanners module
 * already VALUE-imports `plugin-config.ts` (`generateEntry`), so a helper there
 * would close a runtime import cycle between the two modules. The
 * `OpenPluginState` import below is type-only and erased at runtime.
 */

import process from 'node:process';
import type { OpenPluginState } from '../plugin-config.ts';
import {
  collectPackageIslandModuleSites,
  createGeneratedElementSiteResolver,
  type GeneratedElementSiteResolver,
} from '../generated-element-site.ts';

/**
 * Build this plugin instance's site resolver over the resolved islands dir.
 *
 * Package islands ride the same fact: the declaration list comes from the
 * phase-1 scan, and the dev host re-reads it lazily because a package module can
 * be transformed after the scan populated the context (the map is cached by
 * declaration-array identity). The declared-tag provider (alpha16 tag-source
 * slice) is read per call for the same reason: an island rescan replaces the
 * map.
 */
export function createStateGeneratedElementSiteResolver(
  state: OpenPluginState,
): GeneratedElementSiteResolver {
  let packageSiteDecls: unknown;
  let packageSites: ReadonlyMap<string, string> = new Map();
  const resolved = createGeneratedElementSiteResolver(
    state.resolvedOptions.islandsDir!,
    () => {
      const decls = state.ctx.phase1.packageIslandDecls;
      if (decls !== packageSiteDecls) {
        packageSiteDecls = decls;
        packageSites = collectPackageIslandModuleSites(decls, {
          root: state.viteRoot ?? process.cwd(),
          workspaceRoot: state.workspaceRoot,
        });
      }
      return packageSites;
    },
    // The declared-tag provider: the dev host reads the Phase 1 scan's map
    // lazily because the scan runs in `buildStart` while this closure is built
    // at plugin creation, and the island rescan replaces the map — reading it per
    // call keeps the dev transform on the current facts.
    () => state.ctx.phase1.declaredElementTags,
    // An .mdx route's tag derives from its route-relative path, so the dev host
    // needs the same directory the lowering gets.
    state.resolvedOptions.routesDir,
    // Anchored at the RESOLVED Vite root only: `state.viteRoot` is assigned by
    // `configResolved`, and transforms/rescans run after it. No cwd fallback —
    // a host whose cwd is not the project would otherwise derive a nested
    // route's basename tag while the entry registered the path-derived one.
    () => state.viteRoot,
    state.ctx,
  );
  // A18-04 I3: a client-only SHADOW island's composed package sheets ride the
  // site fact as the module-graph specifiers the compiler emits and the shell
  // adopts into the root it creates. The plan joins them during the same dev
  // scan that publishes the recipe facts; every other island shape keeps its
  // existing carrier, so only this one addition is made.
  return (moduleId) => {
    const facts = resolved(moduleId);
    if (facts === null) return null;
    const styles = state.recipeIslandPlan?.packageStyles(moduleId);
    return styles === undefined ? facts : { ...facts, styles };
  };
}
