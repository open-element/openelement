/**
 * The dev-server watcher hook of the open build plugin (issue #1473
 * extraction).
 *
 * `configureServer` watches the routes/islands dirs and the resolved
 * openelement.config.ts, serializes descriptor rescans behind one debounced
 * queue, and invalidates the virtual entries on source changes. `closeBundle`
 * is the one idempotent disposal hook Vite calls in both normal and
 * middleware mode; `configureServer`'s return value is a post hook, never a
 * dispose function.
 */

import ts from '@openelement/compiler/internal/typescript';
import { PageClassificationCode } from './internal/ssg/page-classification.ts';
import type { RouteEntry } from './framework.ts';
import { pageSyntaxError, pageTextEdit } from './dev-page-hmr.ts';
import type { ErrorPayload, Plugin, ViteDevServer } from 'vite';
import { createLogger } from '@openelement/element/internal/logger';
import { basename, isAbsolute, relative, resolve } from 'pathe';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import { beginServeDiagnosticsScope, reportRecoveryFailure } from './internal/build-diagnostics.ts';
import { DEV_STYLE_LINKS_MODULE_ID } from './dev-style-components.ts';
import { RESOLVED_CLIENT_ENTRY_ID } from './internal/ssg/client-entry-virtual-id.ts';
import {
  refreshDevRouteDocumentStyleLinks,
  rescanIslands,
  rescanRoutes,
} from './plugin-rescans.ts';
import { refreshRecipeModuleGraph } from './plugin-scan-recipe.ts';
import { collectPackageAdmission } from './plugin-scan-packages.ts';
import { RESOLVED_ENTRY_ID } from './plugin-virtual-modules.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import type { OpenPluginState } from './plugin-config.ts';
import { projectRoot } from './internal/project-root.ts';
import { scanSourcesOf } from './internal/scan-module-sources.ts';
import { createScanPass } from './internal/scan-pass.ts';
import { realPathKey } from './internal/real-path-key.ts';
import { normalizeModuleId } from './internal/module-id.ts';
import { recipeModuleGraphFactsChanged } from './internal/recipe-graph-facts.ts';
import {
  isInsideNodeModules,
  localSourceKeys,
  type WatchRegistration,
} from './internal/dev-watch-registration.ts';
import {
  environmentModuleGraphs,
  invalidateEnvironmentModules,
} from './internal/module-graph-invalidation.ts';
import { isSourceModulePath } from './internal/source-extensions.ts';
import { installDevSsrErrorRecovery } from './internal/dev-ssr-error-recovery.ts';

const log = createLogger('router-vite');

function modulePaths(file: string, physical: string): Set<string> {
  return new Set([normalizeModuleId(file), normalizeModuleId(physical)]);
}

// Stylesheets (including Tailwind) can watch a page without consuming its exports.
function hasSharedImporter(server: ViteDevServer, paths: ReadonlySet<string>): boolean {
  for (const graph of environmentModuleGraphs(server)) {
    for (const path of paths) {
      for (const mod of graph.getModulesByFile(path) ?? []) {
        for (const parent of mod.importers) {
          if (parent.type !== 'css' && parent.id !== RESOLVED_ENTRY_ID) return true;
        }
      }
    }
  }
  return false;
}

/** Create the `configureServer` / `closeBundle` hooks of `open:core` over the shared state. */
export function createConfigureServerHook(
  state: OpenPluginState,
): Pick<Plugin, 'configureServer' | 'closeBundle'> {
  // Vite closes the dev server through its plugin container in BOTH normal and
  // middleware mode (`closeBundle`), so that hook is the one disposal path.
  // The `configureServer` return value is Vite's post-middleware hook, never a
  // cleanup: it stays unused here.
  //
  // A Vite restart reuses this plugin instance and runs the replacement
  // server's `configureServer` BEFORE the outgoing server's `closeBundle`.
  // Sharing one disposer set let that outgoing close collect the replacement's
  // cleanup too. Identity-keyed registrations let `closeBundle` dispose only
  // the server Vite has actually closed.
  const registrations = new Map<ViteDevServer, WatchRegistration>();
  return {
    async configureServer(server: ViteDevServer) {
      // FLAKE-01: allow a failed SSR evaluation during a rescan to recover.
      installDevSsrErrorRecovery(server);
      // The project tree every registration below anchors at: Vite's resolved
      // config root (`state.viteRoot`, assigned in configResolved) — never the
      // process cwd, which a host may keep elsewhere. Registering cwd-relative
      // dirs watched a tree that does not contain the app, so a route/island
      // edit produced no event and the dev server never reloaded.
      const projectRootPath = projectRoot(state);
      const registration: WatchRegistration = {
        environments: new Set(Object.values(server.environments ?? {})),
        dispose: null,
        leaveDiagnosticsScope: null,
        closed: false,
      };
      // RK-10: a dev session writes diagnostics for the overlay and the log only
      // — there is no exit report to consume them — and it lives for the whole
      // process. The scope starts empty and ignores writes until this server
      // closes, so a long dev session and a later build in the same process
      // cannot accumulate or inherit the session's records.
      registration.leaveDiagnosticsScope = beginServeDiagnosticsScope();
      // Register the placeholder BEFORE the scan await: a close landing in
      // that window must be attributable to this exact server and cancellable.
      registrations.set(server, registration);
      // Keep client export conditions and plugin redirects. Re-resolving
      // the original specifier independently would lose those redirects.
      const client = server.environments?.client;
      const container = client?.pluginContainer ?? server.pluginContainer;
      const devScanResolver: ModuleWalkResolver = {
        async resolve(specifier, importer) {
          const answer = await container?.resolveId(specifier, importer);
          if (answer == null) return null;
          if (answer.external) return answer;
          const optimizer = client?.depsOptimizer;
          if (optimizer?.isOptimizedDepFile(answer.id) !== true) return answer;
          const source = optimizer.metadata.depInfoList.find(
            (entry) => optimizer.getOptimizedDepId(entry) === answer.id || entry.file === answer.id,
          )?.src;
          if (source) return { ...answer, id: source };
          // A prebundle can be pending or lack an authored source (a chunk).
          // Never scan generated cache files as application code.
          server.config.logger.warnOnce(
            `[openElement] Cannot scan optimized import "${specifier}" from ${importer ?? 'the app'}: Vite did not report a source file.`,
          );
          return null;
        },
      };
      state.devScanResolver = devScanResolver;
      const releaseDevScanResolver = (): void => {
        // On restart the outgoing server closes after the new resolver is installed.
        if (state.devScanResolver === devScanResolver) state.devScanResolver = undefined;
        if (state.resolveModule === devScanResolver) state.resolveModule = undefined;
      };
      try {
        // Vite also invokes this at startup. Await its idempotent client pass
        // now so later configureServer hooks can use the admitted styles.
        await container?.buildStart?.();
      } catch (error) {
        if (registrations.get(server) === registration) registrations.delete(server);
        registration.leaveDiagnosticsScope?.();
        releaseDevScanResolver();
        throw error;
      }
      // A close during the scan cancels the placeholder.
      if (registration.closed || registrations.get(server) !== registration) {
        if (registrations.get(server) === registration) registrations.delete(server);
        registration.leaveDiagnosticsScope?.();
        releaseDevScanResolver();
        return;
      }
      const absoluteRoutesDir = realPathKey(
        resolve(projectRootPath, state.resolvedOptions.routesDir!),
      );
      const configuredIslandsDir = normalizeModuleId(
        state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR,
      );
      // The unified `app/components/` directory holds plain and page-local
      // components beside islands; a custom islands directory keeps the
      // directory-wide island meaning.
      const unifiedComponentsDir = basename(configuredIslandsDir) === 'components';
      const absoluteIslandsDir = realPathKey(
        resolve(projectRootPath, state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR),
      );
      server.watcher.add(absoluteRoutesDir);
      server.watcher.add(absoluteIslandsDir);

      let closed = false;
      let routeDirty = false;
      let islandDirty = false;
      let recipeDirty = false;
      let structural = false;
      // A failed pass may publish cachedRoutes before the browser receives the new page.
      let patchedPage: RouteEntry | 'reload' | undefined;
      const pageErrors = new Map<string, ErrorPayload['err']>();
      let packageDirty = false;
      const changedFiles = new Set<string>();
      let rescanTimer: ReturnType<typeof setTimeout> | undefined;
      let rescanQueue = Promise.resolve();
      // A Vite reload may arrive before the debounced island scan publishes the renderer.
      // Hold document requests only. Module loads must remain available during the scan.
      let scanning = false;
      const documents = new Set<() => void>();
      server.middlewares?.use((req, res, next) => {
        if (
          (!rescanTimer && !scanning) ||
          req.method !== 'GET' ||
          !req.headers.accept?.includes('text/html')
        )
          return next();
        documents.add(next);
        res.once('close', () => documents.delete(next));
      });
      const resumeDocuments = () => {
        for (const next of documents) next();
        documents.clear();
      };

      const recipeClosureKeys = localSourceKeys(() => state.recipeModuleGraph?.files);
      const packageClosureKeys = localSourceKeys(() => state.packageAdmissionFiles);
      // The project roots a newly ADDED source may join the closure from. The
      // resolved Vite root is the anchor the scan uses; the workspace root is
      // the second identity anchor for linked workspace sources.
      const projectSourceRoots = [projectRootPath, state.workspaceRoot]
        .filter((root): root is string => root !== undefined)
        .map((root) => realPathKey(root));
      const inside = (root: string, file: string): boolean => {
        const path = normalizeModuleId(relative(root, file));
        return path !== '' && path !== '..' && !path.startsWith('../') && !isAbsolute(path);
      };

      /**
       * Serialize descriptor rescans and recipe-graph re-derivations behind one
       * debounced queue. A new event arriving during a scan marks another pass
       * dirty, so filesystem event order—not whichever async scan happens to
       * finish last—determines the final facts and descriptor.
       */
      const scheduleDescriptorRescan = (file: string): void => {
        changedFiles.add(file);
        if (rescanTimer) clearTimeout(rescanTimer);
        rescanTimer = setTimeout(() => {
          rescanTimer = undefined;
          if (closed) return;
          scanning = true;
          const current = rescanQueue
            .then(async () => {
              // A close that landed while this pass waited in the queue must
              // stop it before it touches the module graph or the client.
              if (closed || changedFiles.size === 0) return;
              const scanRoutesNow = routeDirty;
              const scanIslandsNow = islandDirty;
              const scanRecipeNow = recipeDirty;
              const scanPackagesNow = packageDirty || scanRoutesNow || scanIslandsNow;
              const previousRecipeGraph = state.recipeModuleGraph;
              const files = [...changedFiles];
              const previousRoutes = state.ctx.phase1.cachedRoutes;
              // Only the immediately preceding successful patch can absorb a duplicate.
              const lastPatch = patchedPage;
              if (patchedPage !== 'reload') patchedPage = undefined;
              // An overlay leaves the browser on an older revision. Recover by reloading.
              const singleEdit =
                !structural && !scanIslandsNow && files.length === 1 && pageErrors.size === 0;
              structural = false;
              changedFiles.clear();
              routeDirty = false;
              islandDirty = false;
              recipeDirty = false;
              packageDirty = false;
              const sources = createScanPass(scanSourcesOf(state));
              if (scanRoutesNow) {
                state.devPageError = undefined;
                await rescanRoutes(state, sources);
              }
              if (closed) return;
              if (scanIslandsNow) await rescanIslands(state, sources);
              if (closed) return;
              if (scanPackagesNow) {
                const admission = await collectPackageAdmission(
                  state,
                  state.ctx.phase1.cachedRoutes,
                  { sources },
                );
                if (closed) return;
                if (
                  // Audit RK-08: the gate compares the ADMITTED MANIFESTS'
                  // CONTENT VERSION, never the objects a consumer holds. The
                  // admission re-reads every manifest through the one shared
                  // content-versioned reader, so an edited workspace-linked
                  // manifest changes this digest even though the previous
                  // admission's manifest object is still reachable — which is
                  // exactly the edit the object comparison could never see.
                  admission.manifestVersion !== state.ctx.phase1.packageManifestVersion
                ) {
                  // Provider hooks install their middleware and stylesheet
                  // channels on startup, so a changed package plan needs a
                  // fresh Vite configuration even when the app has no provider yet.
                  await server.restart();
                  return;
                } else {
                  state.packageAdmissionFiles = admission.derived?.files;
                }
              }
              // The island rescan already republishes the graph. A request may
              // have cached a transform using the old facts while it was scanning.
              // Compare the republished graph without deriving it a second time.
              let recipeFactsChanged = false;
              if (scanIslandsNow) {
                const next = state.recipeModuleGraph;
                recipeFactsChanged =
                  next === null
                    ? previousRecipeGraph !== null
                    : recipeModuleGraphFactsChanged(previousRecipeGraph, next);
              } else if (scanRecipeNow) {
                try {
                  recipeFactsChanged = await refreshRecipeModuleGraph(state, sources);
                } catch (err: unknown) {
                  // Keep the last good graph and let the next edit retry.
                  if (closed) return;
                  if (scanRoutesNow) patchedPage = 'reload';
                  reportRecoveryFailure(log, 'Recipe graph re-derive failed', err);
                }
                if (closed) return;
                if (recipeFactsChanged) {
                  // Recipe-only pass: the re-derivation ran the A18-04 I3
                  // package-sheet join, so the route->document fact and the
                  // descriptor's derived field must follow in this same pass
                  // (audit RK-05; the helper owns the whole update).
                  await refreshDevRouteDocumentStyleLinks(state, sources);
                  if (closed) return;
                }
              }
              const descriptorChanged = scanRoutesNow || scanIslandsNow;
              if (!descriptorChanged && !recipeFactsChanged) {
                // Nothing observable changed (the common content-edit case):
                // ordinary module HMR owns the update.
                return;
              }
              let recipeConsumerFiles: Set<string> | undefined;
              if (recipeFactsChanged) {
                // Include consumers of both the old and new recipe facts.
                recipeConsumerFiles = new Set([
                  ...(previousRecipeGraph?.factConsumerFiles ?? []),
                  ...(state.recipeModuleGraph?.factConsumerFiles ?? []),
                  ...files,
                ]);
              }
              invalidateEnvironmentModules(server, {
                files: recipeConsumerFiles,
                ids: [
                  RESOLVED_ENTRY_ID,
                  // This module seeds the element runtime's nested-host set from
                  // the same descriptor as the regenerated entry. Re-evaluate it
                  // after route/island rescans so a removed tag is removed from
                  // the runtime set and a newly reachable tag becomes expandable.
                  DEV_STYLE_LINKS_MODULE_ID,
                  // A fact change re-transforms the client document path; the
                  // entry module must not keep bytes transformed against the old
                  // facts (the island-rescan path already invalidates it).
                  ...(scanIslandsNow || recipeFactsChanged ? [RESOLVED_CLIENT_ENTRY_ID] : []),
                ],
              });
              if (recipeConsumerFiles) {
                log.info(
                  `Cross-module recipe facts changed: ${recipeConsumerFiles.size} module(s) invalidated`,
                );
              }
              // Every page imports the same SSR entry. A reload while any route
              // is broken would replace a working document with the SSR error.
              if (scanRoutesNow) {
                const hmr = server.config.server?.hmr;
                const overlay = typeof hmr !== 'object' || hmr.overlay !== false;
                const canPatch =
                  singleEdit &&
                  patchedPage !== 'reload' &&
                  !recipeFactsChanged &&
                  !state.ctx.plugins.i18nOptions &&
                  !state.resolvedOptions.middleware?.use?.length;
                for (const file of files) {
                  const checkSyntax = overlay && file.endsWith('.tsx');
                  if (!checkSyntax && !canPatch) continue;
                  const physical = realPathKey(file);
                  const path = relative(absoluteRoutesDir, physical);
                  const next = state.ctx.phase1.cachedRoutes.find((r) => r.filePath === path);
                  if (next?.source === undefined) {
                    pageErrors.delete(path);
                    state.devPageSyntaxErrors?.delete(path);
                    continue;
                  }
                  const previous = previousRoutes.find((r) => r.filePath === path);
                  if (!pageErrors.has(path) && !next.functionPage && !previous?.functionPage)
                    continue;
                  const source = sources.sourceFile(file, next.source, ts.ScriptKind.TSX);
                  if (checkSyntax) {
                    const error = pageSyntaxError(source);
                    if (error) {
                      pageErrors.set(path, error);
                      (state.devPageSyntaxErrors ??= new Map()).set(path, {
                        path: next.path,
                        code: 'OEC9000',
                        message: `TypeScript syntax error: ${error.message}`,
                        file: relative(projectRootPath, file).replaceAll('\\', '/'),
                        ...(error.loc
                          ? { line: error.loc.line, column: error.loc.column + 1 }
                          : {}),
                      });
                      continue;
                    }
                    pageErrors.delete(path);
                    state.devPageSyntaxErrors?.delete(path);
                  }
                  if (!canPatch || !previous) continue;
                  const edit = pageTextEdit(previous, next, source);
                  const duplicate =
                    !scanRecipeNow && previous === lastPatch && previous.source === next.source;
                  if (
                    (!edit && !duplicate) ||
                    hasSharedImporter(server, modulePaths(file, physical))
                  )
                    continue;
                  if (edit) {
                    const layout = state.resolvedOptions.layout;
                    const data = {
                      ...edit,
                      layout: typeof layout === 'object' ? layout.tagName : undefined,
                    };
                    server.hot.send({ type: 'custom', event: 'open:page-text', data });
                  }
                  if (!scanRecipeNow) patchedPage = next;
                  return;
                }
              }
              const pending = pageErrors.values().next().value;
              if (pending) {
                server.hot.send({ type: 'error', err: pending });
                return;
              }
              log.info(`Sources changed: ${relative(projectRootPath, file)} - reloading`);
              server.hot.send({ type: 'full-reload' });
              patchedPage = undefined;
            })
            .catch((err: unknown) => {
              // A broken source must not poison the queue: the next edit chains
              // after this handled rejection and gets a fresh rescan attempt.
              // The handled rejection is the dev channel's only report of the
              // failure (#1616): it names the failure's code per the envelope
              // when the failure carries one, and the served entry keeps the
              // last good descriptor.
              if (closed) return;
              patchedPage = 'reload';
              if (
                err instanceof Error &&
                'code' in err &&
                err.code === PageClassificationCode.UNCOMPILED_PAGE_FUNCTION &&
                'pagePath' in err &&
                typeof err.pagePath === 'string'
              ) {
                const pageFile =
                  'pageFile' in err && typeof err.pageFile === 'string'
                    ? `${state.resolvedOptions.routesDir ?? 'app/routes'}/${err.pageFile}`.replaceAll(
                        '\\',
                        '/',
                      )
                    : undefined;
                state.devPageError = {
                  path: err.pagePath,
                  code: err.code,
                  ...(pageFile === undefined ? {} : { file: pageFile }),
                };
                server.hot.send({
                  type: 'error',
                  err: { message: err.code + ': ' + err.message, stack: '' },
                });
              } else if (
                err instanceof Error &&
                'code' in err &&
                typeof err.code === 'string' &&
                (err.code.startsWith('OE-ROUTE-') || err.code.startsWith('OE-MIGRATE-'))
              ) {
                // Spec 01 authoring failure (e.g. missing default export after an
                // edit): show the Vite overlay without reloading the page so the
                // last good DOM and input state survive. `patchedPage = 'reload'`
                // above guarantees the next successful rescan does a full reload
                // that also clears the overlay.
                state.devPageError = undefined;
                server.hot.send({
                  type: 'error',
                  err: { message: err.code + ': ' + err.message, stack: '' },
                });
              }
              reportRecoveryFailure(log, 'Descriptor rescan failed', err);
            })
            .finally(() => {
              if (current !== rescanQueue) return;
              scanning = false;
              if (!rescanTimer) resumeDocuments();
            });
          rescanQueue = current;
        }, 25);
      };

      // Invalidate each edit immediately. Only the descriptor rebuild is debounced.
      const events = ['add', 'change', 'unlink'] as const;
      const onSource = (event: (typeof events)[number]) => (file: string) => {
        if (closed) return;
        const key = realPathKey(file);
        if (event === 'change') {
          const paths = modulePaths(file, key);
          invalidateEnvironmentModules(server, {
            files: paths,
            indexedOnly: !server.config.resolve?.preserveSymlinks,
            ids: [RESOLVED_ENTRY_ID],
          });
        }

        const source = isSourceModulePath(file);
        const route = source && inside(absoluteRoutesDir, key);
        const islandRelative = normalizeModuleId(relative(absoluteIslandsDir, key));
        const knownIslandFile = (state.ctx.phase1.islandFiles ?? []).includes(islandRelative);
        // `app/components/` is the unified component directory. A CHANGE is an
        // island event only for a module the Phase-1 island scan recorded as a
        // path-owned island; plain and page-local components under the same
        // directory keep their ordinary module/recipe HMR. add/unlink events
        // still rescan so a new or removed island is discovered immediately.
        const island =
          source &&
          inside(absoluteIslandsDir, key) &&
          (!unifiedComponentsDir || event !== 'change' || knownIslandFile);
        // A new source may satisfy an unresolved import outside the previous closure.
        const recipe =
          event === 'add'
            ? source &&
              !isInsideNodeModules(key) &&
              projectSourceRoots.some((root) => inside(root, key))
            : recipeClosureKeys().has(key);
        const admission = event !== 'add' && packageClosureKeys().has(key);
        if (!route && !island && !recipe && !admission) return;
        structural ||= event !== 'change';
        routeDirty ||= route;
        islandDirty ||= island;
        recipeDirty ||= recipe;
        packageDirty ||= admission;
        scheduleDescriptorRescan(file);
      };
      const listeners = events.map((event) => [event, onSource(event)] as const);
      for (const [event, listener] of listeners) server.watcher.on(event, listener);
      // #1411: `openelement.config.ts` is the framework options' home, so an
      // edit to it must restart the dev process. Re-resolving in place cannot
      // rebuild the already-emitted virtual entries and the Vite config this
      // plugin returned, and a half-applied options object is exactly the
      // "two homes" state the config file removes — fail closed by restarting.
      const onAppConfigChanged = (file: string) => {
        if (closed) return;
        const adapterInput = [...state.adapterWatchFiles].some(
          (path) => file === path || file.startsWith(path.replace(/\/$/, '') + '/'),
        );
        if (file !== state.resolvedConfigFile && !adapterInput) return;
        log.info(`OpenElement configuration or adapter input changed; restarting the dev server.`);
        void server.restart();
      };
      if (state.resolvedConfigFile !== null) server.watcher.add(state.resolvedConfigFile);
      server.watcher.on('change', onAppConfigChanged);

      // One idempotent cleanup covers normal and middleware-mode shutdown. It
      // removes only the listeners THIS hook installed — never a shared
      // `unwatch(path)`, which would detach other plugins from those dirs — and
      // it flips the closed guard so an already-queued rescan stops before
      // invalidating modules or requesting a reload.
      const cleanup = () => {
        if (closed) return;
        closed = true;
        registration.leaveDiagnosticsScope?.();
        releaseDevScanResolver();
        // closeBundle deletes the entry itself; a direct cleanup must not leave
        // a stale registration behind either.
        if (registrations.get(server) === registration) registrations.delete(server);
        if (rescanTimer) {
          clearTimeout(rescanTimer);
          rescanTimer = undefined;
        }
        changedFiles.clear();
        resumeDocuments();
        for (const [event, listener] of listeners) server.watcher.off(event, listener);
        server.watcher.off('change', onAppConfigChanged);
      };
      registration.dispose = cleanup;
    },
    // Vite calls this from its plugin container on every dev-server close,
    // including middleware mode (where `httpServer` is null and no HTTP close
    // event exists). Returning a post-middleware hook from `configureServer`
    // would be wrong here: Vite runs that value, it does not dispose with it.
    closeBundle() {
      // A replacement can already be live when the outgoing environment closes.
      const environment = this?.environment;
      for (const [server, registration] of registrations) {
        if (environment && !registration.environments.has(environment)) continue;
        registration.closed = true;
        registration.dispose?.();
        registration.leaveDiagnosticsScope?.();
        registrations.delete(server);
      }
    },
  };
}
