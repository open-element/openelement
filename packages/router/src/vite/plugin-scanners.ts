/** Run the initial buildStart scan and publish Phase 1 facts for this build. */

import type { Plugin } from 'vite';
import type { OpenPluginState } from './plugin-config.ts';
import { projectRoot } from './internal/project-root.ts';
import { scanSourcesOf } from './internal/scan-module-sources.ts';
import { createScanPass } from './internal/scan-pass.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import { createLogger } from '@openelement/element/internal/logger';
import { formatError, OpenElementError } from '@openelement/element';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import { collectShadowClassCandidates } from './internal/collect-shadow-candidates.ts';
import { serverComponentAdmissionTags } from './internal/server-component-host.ts';
import { pageUrlCount } from './internal/ssg/page-url-forms.ts';
import {
  scanDeclaredTagsInto,
  scanIslandsIntoCtx,
  scanRoutesAndStaticComponents,
} from './plugin-scan-phase1.ts';
import { scanComponentCallSitesInto } from './internal/component-call-sites.ts';
import { CompiledElementError } from '@openelement/compiler';
import { syncEntryDescriptor } from './plugin-entry.ts';
import { deriveDevRouteDocumentStyleLinks } from './plugin-rescans.ts';
import { collectPackageAdmission, publishPackageAdmission } from './plugin-scan-packages.ts';
import { scanRecipeModuleGraphInto } from './plugin-scan-recipe.ts';
import { scanCemClassificationsInto, scanForeignTagsInto } from './plugin-scan-surface.ts';
import { scanForeignTags } from './internal/ssg/foreign-tag-scanner.ts';

const log = createLogger('router-vite');

/** Create the `buildStart` hook of `open:core` over the shared plugin state. */
export function createBuildStartHook(state: OpenPluginState): Pick<Plugin, 'buildStart'> {
  return {
    async buildStart() {
      state.ctx.reset();
      // Dev reuses the resolver captured by configureServer, including on
      // rescans. Builds use their own plugin context so both paths follow the
      // bundler's relative paths, package imports, and aliases.
      state.resolveModule = state.devScanResolver ?? {
        resolve: (specifier, importer) =>
          this.resolve(specifier, importer) as ReturnType<ModuleWalkResolver['resolve']>,
      };

      // Share source reads and analysis within this pass so the next pass
      // observes edits while scans and transforms use the same compiler project.
      const sources = createScanPass(scanSourcesOf(state));
      try {
        const routes = await scanRoutesAndStaticComponents(state, sources);
        for (const file of state.adapterWatchFiles) this.addWatchFile(file);
        // The island metadata read and the foreign-tag scan run in the SAME
        // pass: both read route/island modules the route scan and the walks
        // above already touched, so they are served from the pass's memo rather
        // than adding a second read per module (DUP-02).
        const islandsRoot = await scanIslandsIntoCtx(state, sources);
        const islandFiles = state.ctx.phase1.islandFiles;

        // The declared-tag provider (the site resolver's second source). Runs
        // after the island scan so its seeds include the island files, and
        // before any transform can ask the resolver for a site fact.
        await scanDeclaredTagsInto(state, routes, sources);
        // ADR-0207 §4/§5 (B4-03): unified live-component JSX call-site scan —
        // deterministic tags, call-site hydrate overrides, props contracts and
        // fail-closed tiered props validation.
        await scanComponentCallSitesInto(state, routes, sources);

        // ADR-0185 D-1/D-2 (PR2 B4): the dev host's authoritative cross-module
        // recipe graph. After the declared-tag scan (its root-kind facts read
        // the same declarations) and before the first transform can ask the
        // compiler for an imported component module.
        await scanRecipeModuleGraphInto(state, sources);

        // Auto admission derives the package set from the scanned graph, so
        // the admission scan runs on EVERY build now — the value may be an
        // explicit list, 'auto'/'manual', or omitted (auto default).
        publishPackageAdmission(state, await collectPackageAdmission(state, routes, { sources }));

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
            styleContext: state.ctx,
            root: projectRoot(state),
            project: state.compilerProject,
            workspaceRoot: state.workspaceRoot,
            componentModules: state.recipeModuleGraph?.resolve,
            viteResolver: state.resolveModule,
            candidates: state.classCandidates,
            // The modules below were read by the scans above; take their text
            // from this buildStart pass's memo (DUP-02).
            sources,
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

        await scanForeignTagsInto(
          state,
          routes,
          islandsRoot,
          islandFiles,
          scanForeignTags,
          sources,
        );

        // Single descriptor instantiation: the emitted entry code and the
        // admission plan come from the same object. The returned code string
        // is discarded — the call populates entryDescriptor, which
        // virtualEntryPlugin.load() renders from.
        await deriveDevRouteDocumentStyleLinks(state, sources);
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
        // Spec 01 authoring errors carry their public `OE-ROUTE-*` / `OE-MIGRATE-*`
        // codes directly on `.code` and their file path in `message`. Keep them
        // intact for callers (Vite places them on `error.cause` when wrapping).
        const code =
          err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
            ? err.code
            : undefined;
        if (
          err instanceof CompiledElementError ||
          (code !== undefined &&
            (code.startsWith('OE-ROUTE-') ||
              code.startsWith('OE-MIGRATE-') ||
              code.startsWith('OEC')))
        ) {
          throw err;
        }
        // Preserve the producer error under the buildStart boundary for the CLI and dev host.
        throw new OpenElementError(`Route scan failed: ${formatError(err)}`, {
          code: 'ROUTE_SCAN_ERROR',
          statusCode: 500,
          recoverable: false,
          phase: 'build',
          ...(err instanceof Error ? { cause: err } : {}),
        });
      }
    },
  };
}
