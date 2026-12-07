/**
 * The generated-entry descriptor/render helpers of the scanner hub (extracted
 * from plugin-scanners.ts).
 *
 * `buildDescriptor` folds the plugin state's resolved options and the Phase 1
 * scan facts into the one entry descriptor; `generateEntry` renders that
 * descriptor into the virtual entry module string.
 *
 * This module is the home of the open build plugin's shared entry descriptor
 * (issue #1473 extraction); `plugin-scanners.ts` stays the scanner hub.
 */

import type { OpenElementPackageManifest, RouteEntry } from './framework.ts';
import type { EntryDescriptor } from '@openelement/protocol/ssg';
import { buildEntryDescriptor } from './internal/ssg/entry-descriptor.ts';
import { renderEntry } from './internal/ssg/entry-orchestrator.ts';
import { phase1GeneratedHostFacts } from './internal/ssg/generated-host-facts.ts';
import { routeDocumentStyleLinks } from './internal/ssg/route-style-links.ts';
import { projectRoot, type OpenPluginState } from './plugin-config.ts';

function buildDescriptor(
  state: OpenPluginState,
  routes: RouteEntry[],
  islandTagNames: string[] = [],
  packageManifests: OpenElementPackageManifest[] = [],
  islandFiles: string[] = [],
): EntryDescriptor {
  return buildEntryDescriptor(routes, {
    routesDir: state.resolvedOptions.routesDir,
    islandsDir: state.resolvedOptions.islandsDir,
    // The descriptor's package-specifier resolution anchors at the ONE
    // project-root owner (`state.viteRoot` after configResolved), never cwd.
    projectRoot: projectRoot(state),
    middleware: state.resolvedOptions.middleware,
    renderer: state.resolvedOptions.renderer,
    islandTagNames,
    islandFiles,
    islandMeta: state.ctx.phase1.islandMeta,
    staticComponents: state.ctx.phase1.staticComponents,
    packageManifests,
    cemClassifications: state.ctx.phase1.cemClassifications,
    foreignTags: state.ctx.phase1.foreignTags,
    headExtras: state.headExtrasValue,
    allowHeadExtrasScripts: state.allowHeadExtrasValue,
    html: state.resolvedOptions.html,
    upgradeStrategy: state.resolvedOptions.island?.upgradeStrategy || 'idle',
    layout: state.resolvedOptions.layout,
    layouts: state.resolvedOptions.layouts,
    declaredElementTags: state.ctx.phase1.declaredElementTags,
    declaredElementHostExports: state.ctx.phase1.declaredElementHostExports,
    declaredElementHostIdentities: phase1GeneratedHostFacts(state.ctx.phase1)
      .declaredHostIdentities,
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
  });
}

export function generateEntry(
  state: OpenPluginState,
  routes: RouteEntry[],
  islandTagNames: string[] = [],
  packageManifests: OpenElementPackageManifest[] = [],
  islandFiles: string[] = [],
): string {
  state.entryDescriptor = buildDescriptor(
    state,
    routes,
    islandTagNames,
    packageManifests,
    islandFiles,
  );
  return renderEntry(state.entryDescriptor);
}
