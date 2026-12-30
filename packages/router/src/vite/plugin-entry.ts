/**
 * Build and validate the entry from resolved options and Phase 1 facts.
 * Rendering also validates module specifiers, including on hooks that only
 * consume the saved descriptor.
 */

import type { RouteEntry } from './framework.ts';
import { buildEntryDescriptor } from './internal/ssg/entry-descriptor.ts';
import { DEV_PAGE_CLIENT } from './dev-page-hmr.ts';
import { renderEntry } from './internal/ssg/entry-orchestrator.ts';
import { phase1GeneratedHostFacts } from './internal/ssg/generated-host-facts.ts';
import { routeDocumentStyleLinks } from './internal/ssg/route-style-links.ts';
import type { OpenPluginState } from './plugin-config.ts';
import { projectRoot } from './internal/project-root.ts';

export function generateEntry(
  state: OpenPluginState,
  routes: RouteEntry[] = state.ctx.phase1.cachedRoutes ?? [],
): string {
  const { phase1 } = state.ctx;
  const descriptor = buildEntryDescriptor(routes, {
    routesDir: state.resolvedOptions.routesDir,
    islandsDir: state.resolvedOptions.islandsDir,
    // The descriptor's package-specifier resolution anchors at the ONE
    // project-root owner (`state.viteRoot` after configResolved), never cwd.
    projectRoot: projectRoot(state),
    middleware: state.resolvedOptions.middleware,
    renderer: state.resolvedOptions.renderer,
    islandTagNames: phase1.islandTagNames,
    islandFiles: phase1.islandFiles,
    islandMeta: phase1.islandMeta,
    staticComponents: phase1.staticComponents,
    packageManifests: phase1.packageManifests,
    cemClassifications: phase1.cemClassifications,
    foreignTags: phase1.foreignTags,
    headExtras: state.resolvedOptions.headExtras,
    allowHeadExtrasScripts: state.resolvedOptions.allowHeadExtrasScripts,
    headExtrasMayInjectIslands: state.resolvedOptions.headExtrasMayInjectIslands,
    html: state.resolvedOptions.html,
    upgradeStrategy: state.resolvedOptions.island?.upgradeStrategy || 'idle',
    layout: state.resolvedOptions.layout,
    layouts: state.resolvedOptions.layouts,
    declaredElementTags: phase1.declaredElementTags,
    declaredElementHostExports: phase1.declaredElementHostExports,
    declaredElementHostIdentities: phase1GeneratedHostFacts(phase1).declaredHostIdentities,
    // #1411: the default-CORS production advisory belongs to a production
    // build. Repeating it on every dev first run trained users to ignore it,
    // so the dev server (command 'serve') generates the same entry without
    // the warning; `cli/build` keeps it.
    warnOnDefaultCors: state.produceMode !== 'serve',
    // Same source as the SSG descriptor: the dev/SSR entry must resolve
    // locales identically or dev and build disagree about `/zh/...` paths.
    i18n: state.ctx.plugins.i18nOptions ?? undefined,
    // The dev route -> document stylesheet fact, derived in the async scan phase
    // through the SAME carrier and builder the build uses (F16).
    routeDocumentStyleLinks: routeDocumentStyleLinks(state.ctx),
    ...(state.resolvedOptions.csrf !== undefined ? { csrf: state.resolvedOptions.csrf } : {}),
    ...(phase1.globalMiddlewareModule !== undefined
      ? { globalMiddlewareModule: phase1.globalMiddlewareModule }
      : {}),
  });
  const code = renderEntry(descriptor, state.produceMode === 'serve' ? DEV_PAGE_CLIENT : undefined);
  state.entryDescriptor = descriptor;
  return code;
}

/** Publish the admission plan only after a scan or dev refresh. */
export function syncEntryDescriptor(state: OpenPluginState, routes?: RouteEntry[]): void {
  generateEntry(state, routes);
  if (state.entryDescriptor) {
    state.ctx.phase1.ssrAdmissionPlan = state.entryDescriptor.ssrAdmissionPlan;
  }
}
