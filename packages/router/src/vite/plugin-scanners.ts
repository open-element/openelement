/**
 * Route/island/manifest discovery and the shared entry descriptor of the
 * open build plugin (issue #1473 extraction).
 *
 * `buildStart` owns the one-shot scan pass that populates ctx.phase1; the
 * rescan entry points serve the dev watcher (plugin-watch.ts).
 *
 * The scanning implementations are split by concern into sibling modules
 * (plugin-scan-phase1 / plugin-scan-packages / plugin-scan-recipe /
 * plugin-scan-surface / plugin-rescans / plugin-entry); this module is the
 * scanner hub: it owns the buildStart orchestration and re-exports the scan
 * entry points every host imports.
 */

import process from 'node:process';
import type { Plugin } from 'vite';
import type { OpenPluginState } from './plugin-config.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import { createLogger, formatError, OpenElementError } from '@openelement/element';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import { collectShadowClassCandidates } from './internal/collect-shadow-candidates.ts';
import { serverComponentAdmissionTags } from './internal/server-component-host.ts';
import { refreshGeneratedElementHostIdentities } from './internal/ssg/generated-element-host-refresh.ts';
import { pageUrlCount } from './internal/ssg/page-url-forms.ts';
import { reportScanFatal } from './internal/build-diagnostics.ts';
import {
  scanDeclaredTagsInto,
  scanIslandsIntoCtx,
  scanRoutesAndStaticComponents,
  syncEntryDescriptor,
} from './plugin-scan-phase1.ts';
import { deriveDevRouteDocumentStyleLinks } from './plugin-rescans.ts';
import { scanPackageIslandsInto } from './plugin-scan-packages.ts';
import { scanRecipeModuleGraphInto } from './plugin-scan-recipe.ts';
import { scanCemClassificationsInto, scanForeignTagsInto } from './plugin-scan-surface.ts';

export { generateEntry } from './plugin-entry.ts';
export type { DetectCemPackages, ForeignTagScanner } from './plugin-scan-surface.ts';
export { scanCemClassificationsInto, scanForeignTagsInto } from './plugin-scan-surface.ts';
export { refreshRecipeModuleGraph, scanRecipeModuleGraphInto } from './plugin-scan-recipe.ts';
export { scanPackageIslandsInto } from './plugin-scan-packages.ts';
export { rescanIslands, rescanRoutes } from './plugin-rescans.ts';
export { registerPageLocalStyleDeclarations } from './plugin-scan-phase1.ts';

const log = createLogger('router-vite');
/**
 * Whether a resolved id is Vite's optimised-dependency PROXY rather than a
 * file (dev client environment only): `/node_modules/.vite/deps/<name>.js`.
 * Such an id names no installed package the host can anchor, so package I/O
 * re-asks the SSR environment (A18-04 I2).
 */
function isViteOptimizedDepId(id: string): boolean {
  return id.replace(/\\/g, '/').includes('/node_modules/.vite/deps/');
}

/** Create the `buildStart` hook of `open:core` over the shared plugin state. */
export function createBuildStartHook(state: OpenPluginState): Pick<Plugin, 'buildStart'> {
  return {
    async buildStart() {
      state.ctx.reset();
      // This phase owns discovery, so it captures the plugin context's resolver
      // here: route/static-component reachability must be the BUNDLER's
      // (relative, `package.json` imports, alias — defect B), and a dev rescan
      // has no plugin context of its own to ask.
      const environmentResolve = (specifier: string, importer?: string) =>
        this.resolve(specifier, importer) as ReturnType<ModuleWalkResolver['resolve']>;
      state.resolveModule = {
        // A18-04 I2: a dev CLIENT environment answers a bare dependency with
        // its optimised-dep proxy, which no scan can read (and which is not an
        // installed package identity). Ask the SSR environment for the
        // installed file instead — the same bundler's answer for the same
        // specifier, never a path convention. Builds and non-proxied ids take
        // the environment's own answer unchanged.
        resolve: async (specifier, importer) => {
          const answer = await environmentResolve(specifier, importer);
          if (answer === null || !isViteOptimizedDepId(answer.id)) return answer;
          const installed = await state.devSsrResolveModule?.resolve(specifier, importer);
          return installed ?? answer;
        },
      };

      try {
        const routes = await scanRoutesAndStaticComponents(state);
        const islandsRoot = await scanIslandsIntoCtx(state);
        const islandFiles = state.ctx.phase1.islandFiles;

        // The declared-tag provider (the site resolver's second source). Runs
        // after the island scan so its seeds include the island files, and
        // before any transform can ask the resolver for a site fact.
        await scanDeclaredTagsInto(state, routes);

        // ADR-0185 D-1/D-2 (PR2 B4): the dev host's authoritative cross-module
        // recipe graph. After the declared-tag scan (its root-kind facts read
        // the same declarations) and before the first transform can ask the
        // compiler for an imported component module.
        await scanRecipeModuleGraphInto(state);

        // BL-7 / #1818: the scans above run before the recipe facts exist, so a
        // module that composes an imported component carries the conservative
        // single-module refusal. Re-resolve those rows through the cross-module
        // entry the transform uses; only then does a composing PAGE ROOT have
        // the producer identity page classification needs.
        await refreshGeneratedElementHostIdentities(state);

        // Auto admission derives the package set from the scanned graph, so
        // the admission scan runs on EVERY build now — the value may be an
        // explicit list, 'auto'/'manual', or omitted (auto default).
        await scanPackageIslandsInto(state, routes);

        // Cache routes for lazy load() regeneration.
        state.ctx.phase1.cachedRoutes = routes;

        // The DEV channel's class candidates must be complete before the first
        // document render: the component sheet's CONTENT is compiled from this
        // registry on every request, and the sheet itself is a stable URL the
        // first paint's DSD already declares — a first compile that ran while
        // the app's own modules had not been transformed yet would serve an
        // incomplete sheet under that same URL, and the shadow roots adopting
        // it would paint unstyled until the next compile. Registering the
        // Phase 1 scan's inventory up front closes that window; the
        // transform-time registrations keep it current afterwards (defect C's
        // ordering requirement; a process-global registry used to hide this by
        // leaking the previous server's facts). The inventory is the Phase 1
        // scan's own (bundler-resolved, defect B): the same discovery the build
        // runs, not a second scanner. Builds skip it — their client build
        // discovers its own graph and owns its own registry.
        if (state.produceMode === 'serve') {
          await collectShadowClassCandidates({
            root: process.cwd(),
            viteResolver: state.resolveModule,
            candidates: state.classCandidates,
            modules: [
              ...(state.ctx.phase1.staticComponents ?? []).map((decl) => ({
                path: decl.modulePath.replace(/^\/+/, ''),
              })),
              ...(state.ctx.phase1.islandFiles ?? []).map((file) => ({
                path: `${state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR}/${file}`,
              })),
              ...routes
                .filter((route) => route.type === 'page')
                .map((route) => ({ path: `${state.resolvedOptions.routesDir}/${route.filePath}` })),
              ...(state.ctx.phase1.packageIslandDecls ?? []).map((island) => ({
                path: island.modulePath,
                resolve: true,
              })),
            ],
            serverComponentTags: serverComponentAdmissionTags(
              state.ctx.phase1.staticComponents,
              state.ctx.phase1.ssrAdmissionPlan?.renderableTags,
            ),
          });
        }

        await scanCemClassificationsInto(state);

        await scanForeignTagsInto(state, routes, islandsRoot, islandFiles);

        // Single descriptor instantiation: the emitted entry code and the
        // admission plan come from the same object. The returned code string
        // is discarded — the call populates entryDescriptor, which
        // virtualEntryPlugin.load() renders from.
        await deriveDevRouteDocumentStyleLinks(state);
        syncEntryDescriptor(state, routes);
        const pageRoutes = routes.filter((r) => r.type === 'page' && !r.special);
        // URL forms, not route modules: the route layer answers the
        // locale-prefixed forms the build emits documents for as well
        // (page-url-forms.ts), so the line reports the same page set the
        // build output covers — a 2× undercount was the visible symptom of
        // the dev server registering only the default locale.
        const pageCount = pageUrlCount(pageRoutes, state.ctx.plugins.i18nOptions);
        const apiCount = routes.filter((r) => r.type === 'api' && !r.special).length;
        const totalIslands =
          state.ctx.phase1.islandTagNames.length + state.ctx.phase1.packageIslandDecls.length;
        // A data line, not a banner: the counts are what a dev reading the
        // startup output acts on. A branding suffix here read as though the
        // site title had been concatenated onto the line, and it duplicated
        // the framework's own startup banner.
        log.info(
          `Routes: ${pageCount} page(s), ${apiCount} API route(s), ` + `${totalIslands} island(s)`,
        );
      } catch (err) {
        // The scan-phase fatal wrapper (#1616). Reported through the ONE
        // log-before-throw seam: on rolldown-vite 8 the buildStart error
        // surface does not carry the thrown message to the CLI (pre-existing;
        // verified on the alpha15 baseline), so a scan failure that only
        // throws leaves the operator with a misleading downstream error (an
        // empty scan fails SSG with OE_SSG_ROUTE_INFO_EMPTY, never the scan's
        // own verdict). The cause is preserved so the exit walk carries the
        // producer code underneath.
        throw reportScanFatal(
          new OpenElementError(`Route scan failed: ${formatError(err)}`, {
            code: 'ROUTE_SCAN_ERROR',
            statusCode: 500,
            recoverable: false,
            phase: 'build',
            ...(err instanceof Error ? { cause: err } : {}),
          }),
        );
      }
    },
  };
}
