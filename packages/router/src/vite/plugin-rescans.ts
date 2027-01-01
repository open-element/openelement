/**
 * Dev rescan entry points.
 *
 * `rescanRoutes` (#1028) and `rescanIslands` (#1062) re-run the Phase 1 scan
 * steps for the dev watcher and rebuild the cached entry descriptor; the dev
 * route -> document stylesheet fact is derived here from the authored-CSS
 * endpoint (the build derives it from Phase 2's emitted assets).
 */

import { resolve } from 'pathe';
import { stableModuleId } from '@openelement/compiler';
import { scanSourcesOf, type ModuleScanSources } from './internal/scan-module-sources.ts';
import { createScanPass } from './internal/scan-pass.ts';
import type { OpenPluginState } from './plugin-config.ts';
import { projectRoot } from './internal/project-root.ts';
import { refreshGeneratedElementHostIdentities } from './internal/ssg/generated-element-host-refresh.ts';
import {
  islandStyleDeclarations,
  unregisterIslandStyleDeclaration,
  type IslandStyleDeclaration,
} from './internal/island-style-declarations.ts';
import {
  buildRouteDocumentStyleLinks,
  deliveredIslandStyleTags,
  routeDocumentStyleLinks,
  setRouteDocumentStyleLinks,
  type IslandStyleMetaMap,
  type RouteDocumentStyleLinks,
} from './internal/ssg/route-style-links.ts';
import { setEntryDescriptorRouteDocumentStyleLinks } from './internal/ssg/entry-descriptor.ts';
import { devAuthoredIslandStyleUrls } from './internal/style-assets-dev.ts';
import {
  registerPageLocalStyleDeclarations,
  scanDeclaredTagsInto,
  scanIslandsIntoCtx,
  scanRoutesAndStaticComponents,
} from './plugin-scan-phase1.ts';
import { syncEntryDescriptor } from './plugin-entry.ts';
import { scanRecipeModuleGraphInto } from './plugin-scan-recipe.ts';
import { scanComponentCallSitesInto } from './internal/component-call-sites.ts';

/**
 * #1028: dev-only route rescan. buildStart() scans the routes dir once, so a
 * route file added/removed while the dev server runs never reached the
 * cached entryDescriptor and 404'd until restart. Re-scan, rebuild the
 * descriptor (virtualEntryPlugin.load() renders from it), and invalidate the
 * virtual entry module so the dev server re-evaluates it on the next pass.
 *
 * A route edit is a change to the ROUTE-REACHABLE module graph, so every fact
 * derived from that graph is re-derived in this one pass (RK-06) — not only the
 * route table and the entry descriptor it feeds:
 *
 * 1. the declared-tag provider (a route that newly imports a page-local
 *    generated component must make its sidecar `tag` visible to page
 *    classification and the generated-element site resolver);
 * 2. the page-local style declarations the scan just re-read (the previous
 *    route pass's records are REPLACED, never merely added to — the carrier is
 *    authoritative per pass, exactly like the island scan's own reset);
 * 3. the generated-host identities (this instance's recipe facts re-resolve
 *    the conservative refusals the declared-tag scan recorded);
 * 4. the dev route -> document stylesheet links (`route-style-links.ts`),
 *    derived AFTER 2 because it reads the carrier and BEFORE the descriptor,
 *    which embeds the fact.
 *
 * Without 2 + 4, a route added during dev that references a light-root styled
 * island rendered UNSTYLED until a restart: the document head carried no
 * authored-CSS link because the route fact map was still the buildStart map —
 * while the build linked the same page from Phase 2's emitted assets. Without
 * 1, a route that newly imported a page-local generated component stayed
 * invisible to classification until a restart.
 */
export async function rescanRoutes(
  state: OpenPluginState,
  sources: ModuleScanSources = createScanPass(scanSourcesOf(state)),
): Promise<void> {
  // The records the PREVIOUS route pass put in the shared carrier. Captured
  // before the scan replaces `pageLocalStyleDeclarations`: the rescan must be
  // able to drop a declaration whose importing route is gone.
  const previousPageLocalDeclarations = state.ctx.phase1.pageLocalStyleDeclarations;
  const previousStaticComponents = state.ctx.phase1.staticComponents;
  const routes = await scanRoutesAndStaticComponents(state, sources);
  state.ctx.phase1.cachedRoutes = routes;
  // The route scan re-read the page modules and static components, so the
  // declared-tag provider follows the new reachability. The returned set names
  // the modules the pass could not read/compile and whose last-known
  // declaration it carried — the SAME read also owns the page-local sheet
  // facts, so the next step carries those too.
  const transientModules = await scanDeclaredTagsInto(state, routes, sources);
  await scanComponentCallSitesInto(state, routes, sources);
  // #1827: a component the rescan could not read/compile this pass (the write ->
  // break -> revert edit sequence) keeps its last-known static-component host
  // pairing, exactly like the declared-tag carrier below. Dropping the host
  // export would delete the host import from the dev entry, and the reverted
  // component could never render again without a restart.
  const root = projectRoot(state);
  const previousByModule = new Map(
    previousStaticComponents.map((component) => [component.modulePath, component]),
  );
  const currentComponents = state.ctx.phase1.staticComponents ?? [];
  const currentComponentModules = new Set(currentComponents.map((row) => row.modulePath));
  const mergedComponents = currentComponents.map((component) => {
    if (component.generatedHostExport !== undefined) return component;
    const stableId = stableModuleId(
      resolve(root, `.${component.modulePath}`),
      root,
      state.workspaceRoot,
    );
    if (!transientModules.has(stableId)) return component;
    const previous = previousByModule.get(component.modulePath);
    return previous !== undefined && previous.generatedHostExport !== undefined
      ? previous
      : component;
  });
  for (const previous of previousStaticComponents) {
    if (currentComponentModules.has(previous.modulePath)) continue;
    const stableId = stableModuleId(
      resolve(root, `.${previous.modulePath}`),
      root,
      state.workspaceRoot,
    );
    if (transientModules.has(stableId)) mergedComponents.push(previous);
  }
  state.ctx.phase1.staticComponents = mergedComponents;
  // The page-local sheet records follow it: drop the ones this route pass no
  // longer reaches (an unchanged record keeps its place — registration is
  // idempotent per module id), then register the current set.
  replacePageLocalStyleDeclarations(state, previousPageLocalDeclarations, transientModules);
  // The recipe facts (already published in this instance) re-resolve any
  // conservative host refusal before classification reads the carriers. Its
  // module re-reads take this rescan pass's bytes (DUP-02).
  await refreshGeneratedElementHostIdentities(state, undefined, sources);
  // The route -> document stylesheet fact is derived from the refreshed route
  // set AND the refreshed carrier; the descriptor embeds the result.
  await deriveDevRouteDocumentStyleLinks(state, sources);
  syncEntryDescriptor(state, routes);
}

/**
 * Replace (not append) the page-local style declarations the route pass owns.
 *
 * The route scan is the ONE writer of `ctx.phase1.pageLocalStyleDeclarations`;
 * the shared carrier is process-level and reset only by the island scan, so a
 * route-only rescan has to remove the records ITS previous pass registered
 * before registering the current ones — a rescan is authoritative, never
 * additive.
 *
 * The exception is the SAME graceful-degradation rule the declared-tag scan
 * applies: a module this pass could not read/compile (`transientModules`) keeps
 * its last-known sheet record, because "cannot read it right now" is not "the
 * declaration is gone". Keeping it means leaving the carrier record untouched
 * (this pass never reset the carrier); the next readable pass replaces it.
 */
function replacePageLocalStyleDeclarations(
  state: OpenPluginState,
  previous: readonly IslandStyleDeclaration[],
  transientModules: ReadonlySet<string>,
): void {
  const current = state.ctx.phase1.pageLocalStyleDeclarations ?? [];
  const nextModuleIds = new Set(current.map((declaration) => declaration.moduleId));
  // The declared-tag scan keys its transient set by the compiler's stable module
  // id (project-relative); a declaration record carries the bundler's absolute
  // module id. One normalization, the same one the transform/classification
  // path uses, makes the two the same key.
  const root = projectRoot(state);
  const carried: IslandStyleDeclaration[] = [];
  for (const declaration of previous) {
    if (nextModuleIds.has(declaration.moduleId)) continue;
    const stableId = stableModuleId(declaration.moduleId, root, state.workspaceRoot);
    if (transientModules.has(stableId)) {
      carried.push(declaration);
      continue;
    }
    unregisterIslandStyleDeclaration(state.ctx, declaration.moduleId);
  }
  if (carried.length > 0) {
    // Keep the carried record in the authoritative list too, so the NEXT pass
    // replaces or removes it through the normal path instead of leaving a
    // carrier record no declaration list owns.
    state.ctx.phase1.pageLocalStyleDeclarations = [...current, ...carried];
  }
  registerPageLocalStyleDeclarations(state);
}

/**
 * #1062: dev-only island rescan — same mechanism as rescanRoutes (#1028).
 * buildStart() scans the islands dir once, so an island added/removed while
 * the dev server runs never reached the cached descriptor (SSR admission
 * plan) or the dev island client map: the page rendered DSD but the island
 * never hydrated, with no hint why. Re-scan, rebuild the descriptor
 * (virtualEntryPlugin.load() and devIslandClientPlugin.load() both render
 * from ctx.phase1), and let the configureServer watcher invalidate both
 * virtual entries and full-reload, exactly as for routes.
 */

export async function rescanIslands(
  state: OpenPluginState,
  sources: ModuleScanSources = createScanPass(scanSourcesOf(state)),
): Promise<void> {
  await scanIslandsIntoCtx(state, sources);
  // A rescan re-reads the island sources, so the declared-tag provider must be
  // refreshed in the same pass: an edited sidecar `tag` (or a newly added
  // page-local component the route graph now reaches) has to replace the stale
  // map, exactly as `islandMeta` is replaced.
  await scanDeclaredTagsInto(state, state.ctx.phase1.cachedRoutes || [], sources);
  await scanComponentCallSitesInto(state, state.ctx.phase1.cachedRoutes || [], sources);
  // The island ENTRY set changed, so the cross-module recipe graph rooted at
  // those entries is re-derived in the same pass (ADR-0185 D-1; B4).
  await scanRecipeModuleGraphInto(state, sources);
  await deriveDevRouteDocumentStyleLinks(state, sources);
  syncEntryDescriptor(state);
}

/**
 * The route -> document stylesheet fact for the DEV server (F16).
 *
 * The build derives this from Phase 2's emitted assets. Dev has no emitted assets,
 * so it derives the same fact from the AUTHORED-CSS endpoint instead — the same
 * `devAuthoredStyleUrl` the dev island channel publishes. Both paths feed ONE
 * carrier (`setRouteDocumentStyleLinks`) and ONE consumer (the entry's
 * `__documentStyles`), so dev and build cannot disagree about which sheets a page
 * declares; only the URL spelling differs, which is the whole point of dev.
 *
 * Without this, a light-root generated island's sheet was computed and published
 * into the island map but never reached the document head — the card rendered
 * unstyled in dev while the build styled it.
 */
export async function deriveDevRouteDocumentStyleLinks(
  state: OpenPluginState,
  sources: ModuleScanSources = scanSourcesOf(state),
): Promise<void> {
  // This derivation is AUTHORITATIVE for the context's route style fact on every
  // pass: it writes its result even when that result is EMPTY. A dev pass whose
  // islands/routes no longer declare a light-root sheet must DROP the previous
  // pass's links, or the entry descriptor keeps baking them into the document
  // head after the last `styles` declaration was deleted (audit RK-05). The
  // early exits therefore return an empty fact through the SAME write below.
  setRouteDocumentStyleLinks(state.ctx, await deriveRouteDocumentStyleLinks(state, sources));
}

/**
 * Refresh the dev route→document style fact after a RECIPE-ONLY graph refresh
 * (audit RK-05).
 *
 * The recipe-graph re-derivation runs the A18-04 I3 package-sheet delivery join
 * (`deriveRecipeModuleGraphScan`), so a local recipe source that adds/removes a
 * composing precompiled package component changes a light-root island's
 * COMPOSED sheets with no route/island file changing. This fact and the entry
 * descriptor that embeds it must follow in the SAME watcher pass; otherwise the
 * document head keeps the previous authored-css link (or never gains the new
 * one) until an unrelated route/island change.
 *
 * The descriptor is NOT regenerated here: only its one derived field is
 * replaced in place (`setEntryDescriptorRouteDocumentStyleLinks`), because a
 * full regeneration re-runs admission/compiler diagnostics while a recipe
 * source may be mid-edit (a deliberately broken ambient declaration) and would
 * abort the recovery pass instead of letting the page transform report the
 * coded 500 — the ambient round-trip dev row pins that behavior.
 */
export async function refreshDevRouteDocumentStyleLinks(
  state: OpenPluginState,
  sources: ModuleScanSources,
): Promise<void> {
  await deriveDevRouteDocumentStyleLinks(state, sources);
  if (state.entryDescriptor !== null) {
    setEntryDescriptorRouteDocumentStyleLinks(
      state.entryDescriptor,
      routeDocumentStyleLinks(state.ctx),
    );
  }
}

/** The derivation half: `{}` on every "nothing to seed" exit (never a stale map). */
async function deriveRouteDocumentStyleLinks(
  state: OpenPluginState,
  sources: ModuleScanSources,
): Promise<RouteDocumentStyleLinks> {
  const declarations = islandStyleDeclarations(state.ctx);
  if (declarations.length === 0) return {};
  const islandMeta = state.ctx.phase1.islandMeta as IslandStyleMetaMap;
  const tags = deliveredIslandStyleTags(declarations, islandMeta);
  if (tags.light.size === 0) return {};
  // The base the DEV document's links must carry. Dev never populates
  // `ctx.phase3` (that carrier is the BUILD's emitted-asset phase), so reading
  // it first meant `?? '/'` won under a configured non-root base and every
  // authored link was declared base-less — the dev server serves the resource
  // at `<base>/.openElement/...` while the markup named `/.openElement/...`.
  // The RESOLVED Vite config is the live, authoritative spelling of the base
  // (the dev style plugins already read `config.base` in `configResolved`);
  // phase3 stays as the fallback for a caller with no resolved config.
  const base = state.resolvedConfig?.base ?? state.ctx.phase3.base ?? '/';
  const islandStyleUrls = new Map<string, readonly string[]>();
  for (const declaration of declarations) {
    if (declaration.root === 'shadow' || declaration.root === 'closed') continue;
    const urls = devAuthoredIslandStyleUrls(state.ctx, base, declaration);
    if (urls.length === 0) continue;
    islandStyleUrls.set(declaration.tagName, urls);
  }
  if (islandStyleUrls.size === 0) return {};
  // A PAGE MODULE's OWN declared sheets (P-2b): the build joins them to the
  // route path from Phase 2's emitted assets (`build-ssg.ts`'s
  // `pageModuleStyleUrls`), and the dev document needs the same join or a
  // generated page's own `:host`/box rule never reaches the head — the tag walk
  // below cannot find it, because a page has no host element to reference.
  // Dev has no emitted asset, so the join resolves the SAME declaration's
  // authored-CSS dev resource URL and keys it by the route the module IS.
  //
  // The route spelling is project-relative (`route.filePath`) while a page
  // module declaration carries the module's absolute id in `filePath` (a page
  // has no islands-relative path); `resolve` against the SAME project root makes
  // the two one key, exactly as the build's join does.
  const routeRoot = resolve(projectRoot(state), state.resolvedOptions.routesDir!);
  const routePathByPageModule = new Map<string, string>();
  for (const route of state.ctx.phase1.cachedRoutes || []) {
    if (route.type !== 'page' || route.special) continue;
    routePathByPageModule.set(resolve(routeRoot, route.filePath), route.path);
  }
  const pageModuleStyleUrls = new Map<string, readonly string[]>();
  for (const declaration of declarations) {
    const routePath = routePathByPageModule.get(resolve(declaration.filePath));
    if (routePath === undefined) continue;
    const urls = devAuthoredIslandStyleUrls(state.ctx, base, declaration);
    if (urls.length === 0) continue;
    pageModuleStyleUrls.set(routePath, urls);
  }
  const result = await buildRouteDocumentStyleLinks({
    root: projectRoot(state),
    routes: state.ctx.phase1.cachedRoutes || [],
    routesDir: state.resolvedOptions.routesDir!,
    // Phase 1 always installs the resolver before the first scan; the guard keeps
    // the type honest instead of asserting it.
    resolve: state.resolveModule as NonNullable<typeof state.resolveModule>,
    lightIslandTags: tags.light,
    sources,
    islandStyleUrls,
    lightIslandDeclarations: declarations,
    islandMeta,
    // Only when the app really has one: the helper's absent-map branch is the
    // "no page-declared sheet" path, so an app without one keeps its exact
    // previous route facts.
    ...(pageModuleStyleUrls.size === 0 ? {} : { pageModuleStyleUrls }),
  });
  return result.links;
}
