/**
 * Dev rescan entry points of the scanner hub (extracted from
 * plugin-scanners.ts).
 *
 * `rescanRoutes` (#1028) and `rescanIslands` (#1062) re-run the Phase 1 scan
 * steps for the dev watcher and rebuild the cached entry descriptor; the dev
 * route -> document stylesheet fact is derived here from the authored-CSS
 * endpoint (the build derives it from Phase 2's emitted assets).
 */

import process from 'node:process';
import { resolve } from 'pathe';
import type { ModuleScanSources } from './internal/scan-module-sources.ts';
import type { OpenPluginState } from './plugin-config.ts';
import { refreshGeneratedElementHostIdentities } from './internal/ssg/generated-element-host-refresh.ts';
import { islandStyleDeclarations } from './internal/island-style-declarations.ts';
import {
  buildRouteDocumentStyleLinks,
  deliveredIslandStyleTags,
  setRouteDocumentStyleLinks,
} from './internal/ssg/route-style-links.ts';
import { devAuthoredIslandStyleUrls } from './internal/style-assets-dev.ts';
import {
  registerPageLocalStyleDeclarations,
  scanDeclaredTagsInto,
  scanIslandsIntoCtx,
  scanRoutesAndStaticComponents,
  syncEntryDescriptor,
} from './plugin-scan-phase1.ts';
import { scanRecipeModuleGraphInto } from './plugin-scan-recipe.ts';

/**
 * #1028: dev-only route rescan. buildStart() scans the routes dir once, so a
 * route file added/removed while the dev server runs never reached the
 * cached entryDescriptor and 404'd until restart. Re-scan, rebuild the
 * descriptor (virtualEntryPlugin.load() renders from it), and invalidate the
 * virtual entry module so the dev server re-evaluates it on the next pass.
 */
export async function rescanRoutes(state: OpenPluginState): Promise<void> {
  const routes = await scanRoutesAndStaticComponents(state);
  state.ctx.phase1.cachedRoutes = routes;
  // The descriptor below is regenerated from `ctx.phase1`; the recipe facts
  // (already published in this instance) re-resolve any conservative host
  // refusal before classification reads the carriers.
  await refreshGeneratedElementHostIdentities(state);
  syncEntryDescriptor(state, routes);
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

export async function rescanIslands(state: OpenPluginState): Promise<void> {
  await scanIslandsIntoCtx(state);
  // The island scan resets the style-declaration carrier; re-register the
  // page-local generated components' declarations (P-2) in the same pass, or a
  // rescan would silently drop a page-local component's sheet.
  registerPageLocalStyleDeclarations(state);
  // A rescan re-reads the island sources, so the declared-tag provider must be
  // refreshed in the same pass: an edited sidecar `tag` (or a newly added
  // page-local component the route graph now reaches) has to replace the stale
  // map, exactly as `islandMeta` is replaced.
  await scanDeclaredTagsInto(state, state.ctx.phase1.cachedRoutes || []);
  // The island ENTRY set changed, so the cross-module recipe graph rooted at
  // those entries is re-derived in the same pass (ADR-0185 D-1; B4).
  await scanRecipeModuleGraphInto(state);
  await refreshGeneratedElementHostIdentities(state);
  await deriveDevRouteDocumentStyleLinks(state);
  syncEntryDescriptor(state, state.ctx.phase1.cachedRoutes || []);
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
  sources?: ModuleScanSources,
): Promise<void> {
  const declarations = islandStyleDeclarations();
  if (declarations.length === 0) return;
  const islandMeta = state.ctx.phase1.islandMeta as Record<
    string,
    { tags?: readonly string[]; tagNames?: readonly string[] } | undefined
  >;
  const tags = deliveredIslandStyleTags(declarations, islandMeta);
  if (tags.light.size === 0) return;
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
    if (declaration.root === 'shadow') continue;
    const urls = devAuthoredIslandStyleUrls(base, declaration);
    if (urls.length === 0) continue;
    islandStyleUrls.set(declaration.tagName, urls);
  }
  if (islandStyleUrls.size === 0) return;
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
  const routeRoot = resolve(state.viteRoot ?? process.cwd(), state.resolvedOptions.routesDir!);
  const routePathByPageModule = new Map<string, string>();
  for (const route of state.ctx.phase1.cachedRoutes || []) {
    if (route.type !== 'page' || route.special) continue;
    routePathByPageModule.set(resolve(routeRoot, route.filePath), route.path);
  }
  const pageModuleStyleUrls = new Map<string, readonly string[]>();
  for (const declaration of declarations) {
    const routePath = routePathByPageModule.get(resolve(declaration.filePath));
    if (routePath === undefined) continue;
    const urls = devAuthoredIslandStyleUrls(base, declaration);
    if (urls.length === 0) continue;
    pageModuleStyleUrls.set(routePath, urls);
  }
  const result = await buildRouteDocumentStyleLinks({
    root: state.viteRoot ?? process.cwd(),
    routes: state.ctx.phase1.cachedRoutes || [],
    routesDir: state.resolvedOptions.routesDir!,
    // Phase 1 always installs the resolver before the first scan; the guard keeps
    // the type honest instead of asserting it.
    resolve: state.resolveModule as NonNullable<typeof state.resolveModule>,
    lightIslandTags: tags.light,
    sources,
    islandStyleUrls,
    // Only when the app really has one: the helper's absent-map branch is the
    // "no page-declared sheet" path, so an app without one keeps its exact
    // previous route facts.
    ...(pageModuleStyleUrls.size === 0 ? {} : { pageModuleStyleUrls }),
  });
  setRouteDocumentStyleLinks(state.ctx, result.links);
}
