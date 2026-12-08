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

import type { Plugin, ViteDevServer } from 'vite';
import { createLogger } from '@openelement/element';
import { isAbsolute, relative, resolve } from 'pathe';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import { beginServeDiagnosticsScope, reportRecoveryFailure } from './internal/build-diagnostics.ts';
import { DEV_STYLE_LINKS_MODULE_ID } from './dev-style-components.ts';
import { RESOLVED_CLIENT_ENTRY_ID } from './internal/ssg/client-entry-virtual-id.ts';
import {
  refreshDevRouteDocumentStyleLinks,
  refreshRecipeModuleGraph,
  rescanIslands,
  rescanRoutes,
} from './plugin-scanners.ts';
import {
  collectPackageAdmission,
  publishPackageAdmission,
  scanStartupPackageIslands,
} from './plugin-scan-packages.ts';
import { RESOLVED_ENTRY_ID } from './plugin-virtual-modules.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import { projectRoot, type OpenPluginState } from './plugin-config.ts';
import { scanSourcesOf } from './internal/scan-module-sources.ts';
import { createScanPass } from './internal/scan-pass.ts';
import { realPathKey } from './internal/real-path-key.ts';
import { mdxVirtualSourcePath } from './internal/mdx-virtual-module.ts';
import { clearStartupScanHandoff } from './internal/startup-scan-handoff.ts';
import { recipeModuleGraphFactsChanged } from './internal/recipe-graph-facts.ts';
import {
  claimStyleRegistries,
  releaseStyleRegistries,
} from './internal/style-registry-lifecycle.ts';
import {
  isInsideNodeModules,
  localSourceKeys,
  watcherClosedState,
  type WatchRegistration,
} from './internal/dev-watch-registration.ts';
import {
  environmentModuleGraphs,
  invalidateEnvironmentModuleFiles,
  invalidateModuleFile,
  invalidateModuleGraphId,
} from './internal/module-graph-invalidation.ts';
import { isSourceModulePath } from './internal/source-extensions.ts';
import { installDevSsrErrorRecovery } from './internal/dev-ssr-error-recovery.ts';

const log = createLogger('router-vite');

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
      // Claim the process-level style registries for THIS dev server before the
      // first await (audit RK-03/RK-04; internal/style-registry-lifecycle.ts).
      claimStyleRegistries(server, state.ctx);
      // FLAKE-01: a request that lands while the asynchronous recipe re-derive
      // runs can cache a stale SSR evaluation failure (Vite's SSR runner
      // rethrows `ssrError` until the module is invalidated). Re-prove cached
      // failures at the next request so the refreshed facts are served instead
      // of replaying the old 500 forever (internal/dev-ssr-error-recovery.ts).
      installDevSsrErrorRecovery(server);
      // The project tree every registration below anchors at: Vite's resolved
      // config root (`state.viteRoot`, assigned in configResolved) — never the
      // process cwd, which a host may keep elsewhere. Registering cwd-relative
      // dirs watched a tree that does not contain the app, so a route/island
      // edit produced no event and the dev server never reloaded.
      const projectRootPath = projectRoot(state);
      const registration: WatchRegistration = {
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
      // Vite can return an optimized ID before writing the prebundle. The
      // optimizer records the resolved client source as soon as it assigns that
      // ID, so both scans walk the real file with the original client conditions.
      const client = server.environments?.client;
      const container = client?.pluginContainer ?? server.pluginContainer;
      const devScanResolver: ModuleWalkResolver = {
        async resolve(specifier, importer) {
          const answer = await container?.resolveId(specifier, importer);
          if (answer == null) return null;
          if (answer.external) return answer;
          const optimizer = client?.depsOptimizer;
          if (optimizer?.isOptimizedDepFile(answer.id) !== true) return answer;
          const file = answer.id.split('?', 1)[0];
          const source = optimizer.metadata.depInfoList.find((entry) => entry.file === file)?.src;
          return source === undefined ? answer : { ...answer, id: source };
        },
      };
      state.devScanResolver = devScanResolver;
      const releaseDevScanResolver = (): void => {
        // On restart the outgoing server closes after the new resolver is installed.
        if (state.devScanResolver === devScanResolver) state.devScanResolver = undefined;
        if (state.resolveModule === devScanResolver) state.resolveModule = undefined;
      };
      // DUP-10: the package admission must be published before the dev style
      // hooks run, and it is the FIRST `buildStart`'s own output. Vite triggers
      // that pass lazily on the first `resolveId` — which the startup scan's
      // admission derivation performs — so the cold start used to run the route
      // scan, the islands listing and the admission derivation twice (once in
      // the startup scan, once in the pass it triggered mid-derivation) and then
      // discard the startup scan's results. Force the pass deterministically
      // instead: it is Vite's own idempotent `buildStart`, so the later lazy
      // trigger is a no-op, and every fact the startup scan was reproducing is
      // already published when it returns. A host whose plugin container cannot
      // run the pass (a unit harness, a middleware composition) keeps the
      // startup scan as its fallback; the scan hands its facts to the later
      // pass through the symbol-keyed handoff (internal/startup-scan-handoff.ts).
      // DUP-10: observe tree events for the WHOLE cold-start window, the startup
      // scan itself included. The scan publishes its route/island half BEFORE the
      // admission await, and the permanent listeners are installed only after
      // the scan returns; an edit landing in between must still invalidate the
      // snapshot instead of being adopted by the first pass.
      let treeChangedDuringStartup = false;
      const onStartupTreeEvent = (): void => {
        treeChangedDuringStartup = true;
      };
      for (const event of ['add', 'change', 'unlink'] as const) {
        server.watcher.on(event, onStartupTreeEvent);
      }
      const stopStartupTreeWatcher = (): void => {
        for (const event of ['add', 'change', 'unlink'] as const) {
          server.watcher.off(event, onStartupTreeEvent);
        }
      };
      const environmentContainer = client?.pluginContainer;
      try {
        if (environmentContainer?.buildStart !== undefined) {
          await environmentContainer.buildStart();
        } else if (container !== undefined || Array.isArray(state.resolvedOptions.packageIslands)) {
          // DUP-02: the fallback startup package scan is ONE pass. Its route
          // scanner and the admission derivation walk the same authored modules,
          // so one read/analysis memo serves both for this scan's lifetime; it
          // is dropped when the scan returns (a later rescan must observe
          // edited bytes).
          await scanStartupPackageIslands(
            state,
            devScanResolver,
            createScanPass(scanSourcesOf(state)),
          );
        }
      } catch (error) {
        // A failed scan installed nothing; do not leave a placeholder for a
        // later closeBundle to replay — and release its style-registry claim.
        // DUP-10: also drop any unpublished cold-start handoff this start left
        // behind, so a later pass rescans the real tree instead of adopting a
        // partial snapshot.
        stopStartupTreeWatcher();
        clearStartupScanHandoff(state);
        if (registrations.get(server) === registration) registrations.delete(server);
        registration.leaveDiagnosticsScope?.();
        releaseStyleRegistries(server, state.ctx);
        releaseDevScanResolver();
        throw error;
      }
      // If this server closed while the scan was in flight (Vite flipped its
      // watcher flag, or closeBundle already cancelled the placeholder), add
      // no watch paths, listeners or debounce state to a dead server.
      if (
        registration.closed ||
        registrations.get(server) !== registration ||
        watcherClosedState(server) === true
      ) {
        stopStartupTreeWatcher();
        if (registrations.get(server) === registration) registrations.delete(server);
        registration.leaveDiagnosticsScope?.();
        releaseStyleRegistries(server, state.ctx);
        releaseDevScanResolver();
        return;
      }
      // DUP-10: a tree event that landed while the startup scan ran makes the
      // snapshot stale; the first pass must rescan the real files.
      stopStartupTreeWatcher();
      if (treeChangedDuringStartup) clearStartupScanHandoff(state);
      const absoluteRoutesDir = realPathKey(
        resolve(projectRootPath, state.resolvedOptions.routesDir!),
      );
      const absoluteIslandsDir = realPathKey(
        resolve(projectRootPath, state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR),
      );
      server.watcher.add(absoluteRoutesDir);
      server.watcher.add(absoluteIslandsDir);

      let closed = false;
      let routeDirty = false;
      let islandDirty = false;
      let recipeDirty = false;
      let packageDirty = false;
      let latestChangedFile = '';
      let rescanTimer: ReturnType<typeof setTimeout> | undefined;
      let rescanQueue = Promise.resolve();

      const recipeClosureKeys = localSourceKeys(() => state.recipeModuleGraph?.files);
      const packageClosureKeys = localSourceKeys(() => state.packageAdmissionFiles);
      // The project roots a newly ADDED source may join the closure from. The
      // resolved Vite root is the anchor the scan uses; the workspace root is
      // the second identity anchor for linked workspace sources.
      const projectSourceRoots = [projectRootPath, state.workspaceRoot]
        .filter((root): root is string => root !== undefined)
        .map((root) => realPathKey(root));
      /** Whether a file added under a project root can enter the recipe closure. */
      const isProjectRootSource = (file: string): boolean => {
        if (!isSourceModulePath(file)) return false;
        const key = realPathKey(file);
        if (isInsideNodeModules(key)) return false;
        for (const root of projectSourceRoots) {
          const relativePath = relative(root, key);
          if (relativePath === '' || relativePath === '..') continue;
          if (!relativePath.startsWith('../') && !isAbsolute(relativePath)) return true;
        }
        return false;
      };

      const invalidateVirtualEntries = (ids: string[]): void => {
        // The virtual entries live in EVERY environment's module graph (the
        // client browser pipeline and the SSR runner keep separate transform
        // caches; the legacy `server.moduleGraph` is only a union view). Drop
        // them explicitly per environment, so a recipe-fact change cannot leave
        // an SSR entry transformed against the previous facts. The ONE
        // invalidation helper (DUP-07) owns the node/resolution rules; this
        // hook owns WHICH ids belong to it.
        for (const graph of environmentModuleGraphs(server)) {
          for (const id of ids) invalidateModuleGraphId(graph, id);
          // .mdx route modules resolve to virtual ids
          // (internal/mdx-virtual-module.ts): the module graph keys them by the
          // virtual id, so a route-dir .mdx edit must drop the ids whose source
          // path is the edited file. The ONE parser owns the spelling; the
          // watcher owns no literal copy of it.
          for (const id of graph.idToModuleMap.keys()) {
            if (mdxVirtualSourcePath(id) === latestChangedFile) {
              invalidateModuleGraphId(graph, id);
            }
          }
        }
      };

      /**
       * Serialize descriptor rescans and recipe-graph re-derivations behind one
       * debounced queue. A new event arriving during a scan marks another pass
       * dirty, so filesystem event order—not whichever async scan happens to
       * finish last—determines the final facts and descriptor.
       */
      const scheduleDescriptorRescan = (
        kind: 'route' | 'island' | 'recipe' | 'package',
        file: string,
      ): void => {
        if (closed) return;
        if (kind === 'route') routeDirty = true;
        else if (kind === 'island') islandDirty = true;
        else if (kind === 'recipe') recipeDirty = true;
        else packageDirty = true;
        latestChangedFile = file;
        if (rescanTimer) clearTimeout(rescanTimer);
        rescanTimer = setTimeout(() => {
          rescanTimer = undefined;
          if (closed) return;
          rescanQueue = rescanQueue
            .then(async () => {
              // A close that landed while this pass waited in the queue must
              // stop it before it touches the module graph or the client.
              if (closed) return;
              const scanRoutesNow = routeDirty;
              const scanIslandsNow = islandDirty;
              const scanRecipeNow = recipeDirty;
              const scanPackagesNow = packageDirty || scanRoutesNow || scanIslandsNow;
              const previousRecipeGraph = state.recipeModuleGraph;
              const changedFile = latestChangedFile;
              routeDirty = false;
              islandDirty = false;
              recipeDirty = false;
              packageDirty = false;
              if (scanRoutesNow) await rescanRoutes(state);
              if (closed) return;
              if (scanIslandsNow) await rescanIslands(state);
              if (closed) return;
              if (scanPackagesNow) {
                const admission = await collectPackageAdmission(
                  state,
                  state.ctx.phase1.cachedRoutes,
                );
                if (closed) return;
                if (typeof server.restart !== 'function') {
                  publishPackageAdmission(state, admission);
                } else if (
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
                  recipeFactsChanged = await refreshRecipeModuleGraph(state);
                } catch (err: unknown) {
                  // Keep the last good graph and let the next edit retry.
                  if (closed) return;
                  reportRecoveryFailure(log, 'Recipe graph re-derive failed', err);
                }
                if (closed) return;
                if (recipeFactsChanged) {
                  // Recipe-only pass: the re-derivation ran the A18-04 I3
                  // package-sheet join, so the route->document fact and the
                  // descriptor's derived field must follow in this same pass
                  // (audit RK-05; the helper owns the whole update).
                  await refreshDevRouteDocumentStyleLinks(state);
                  if (closed) return;
                }
              }
              const descriptorChanged = scanRoutesNow || scanIslandsNow;
              if (!descriptorChanged && !recipeFactsChanged) {
                // Nothing observable changed (the common content-edit case):
                // ordinary module HMR owns the update.
                return;
              }
              if (recipeFactsChanged) {
                // The parent-side transforms and the recipe-module transforms
                // embed the OLD facts; replacing `state.recipeModuleGraph` alone
                // leaves those cached module bytes in place (the recorded
                // ADR-0185 limitation). Invalidate the fact-consuming modules in
                // EVERY environment (client and SSR keep separate graphs) before
                // the reload, then the virtual entries as before.
                const recipeConsumerFiles = new Set([
                  ...(previousRecipeGraph?.factConsumerFiles ?? []),
                  ...(state.recipeModuleGraph?.factConsumerFiles ?? []),
                  changedFile,
                ]);
                invalidateEnvironmentModuleFiles(server, recipeConsumerFiles);
                log.info(
                  `Cross-module recipe facts changed: ${recipeConsumerFiles.size} module(s) invalidated`,
                );
              }
              invalidateVirtualEntries([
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
              ]);
              log.info(
                `Sources changed: ${relative(projectRootPath, latestChangedFile)} - reloading`,
              );
              server.hot.send({ type: 'full-reload' });
            })
            .catch((err: unknown) => {
              // A broken source must not poison the queue: the next edit chains
              // after this handled rejection and gets a fresh rescan attempt.
              // The handled rejection is the dev channel's only report of the
              // failure (#1616): it names the failure's code per the envelope
              // when the failure carries one, and the served entry keeps the
              // last good descriptor.
              if (closed) return;
              reportRecoveryFailure(log, 'Descriptor rescan failed', err);
            });
        }, 25);
      };

      // Route contents affect renderIntent, metadata and enhanced-form
      // admission, so change events require the same descriptor rebuild as
      // add/unlink—not only normal client HMR.
      const onRouteChanged = (file: string) => {
        if (closed) return;
        if (!realPathKey(file).startsWith(absoluteRoutesDir)) return;
        if (!isSourceModulePath(file) && !file.endsWith('.mdx')) return;
        scheduleDescriptorRescan('route', file);
      };

      // #1062: same chain for the island SET (extension filter mirrors
      // scanIslands). The island client entry is a virtual module too, so it
      // must be invalidated alongside the SSR entry — otherwise the browser
      // re-requests the cached client map and new islands never hydrate.
      const onIslandChanged = (file: string) => {
        if (closed) return;
        if (!realPathKey(file).startsWith(absoluteIslandsDir)) return;
        if (!isSourceModulePath(file)) return;
        scheduleDescriptorRescan('island', file);
      };

      // Explicitly invalidate both the changed module/importer chain and the
      // virtual SSR entry. Vite's client transform already sees the edit; this
      // closes the separate SSR-runner cache path used by hono dev serving.
      const onSsrSourceChanged = (file: string) => {
        if (closed) return;
        invalidateModuleFile(server.moduleGraph, file);
        invalidateVirtualEntries([RESOLVED_ENTRY_ID]);
      };

      // Local dependency edits can affect the recipe or package closure even
      // if the route or island that imports the dependency stays the same.
      const onGraphSourceChanged = (file: string) => {
        if (closed) return;
        const key = realPathKey(file);
        if (recipeClosureKeys().has(key)) scheduleDescriptorRescan('recipe', file);
        if (packageClosureKeys().has(key)) scheduleDescriptorRescan('package', file);
      };

      // A NEW source file can satisfy an import the closure already spells (a
      // previously unresolved target), so its `add` is the one event whose path
      // is NOT in the last closure. Scope it to project source roots; the
      // re-derivation's fact comparison decides whether anything changed.
      const onRecipeSourceAdded = (file: string) => {
        if (closed) return;
        if (!isProjectRootSource(file)) return;
        scheduleDescriptorRescan('recipe', file);
      };

      for (const event of ['add', 'change', 'unlink'] as const) {
        server.watcher.on(event, onRouteChanged);
        server.watcher.on(event, onIslandChanged);
      }
      server.watcher.on('change', onSsrSourceChanged);
      server.watcher.on('change', onGraphSourceChanged);
      server.watcher.on('unlink', onGraphSourceChanged);
      server.watcher.on('add', onRecipeSourceAdded);
      // DUP-10: the cold-start scan's handoff is a SNAPSHOT of the tree as it
      // was. EVERY tree event invalidates it, not only the events the rescan
      // classification above treats as its own: an ordinary component edit can
      // change the derived package admission between the startup scan and the
      // first `buildStart`, so that pass must rescan the real files instead of
      // adopting the snapshot (the ONE clearing point; the classified schedulers
      // do not clear it a second time).
      const onAnyTreeEvent = (): void => {
        if (!closed) clearStartupScanHandoff(state);
      };
      for (const event of ['add', 'change', 'unlink'] as const) {
        server.watcher.on(event, onAnyTreeEvent);
      }
      // #1411: `openelement.config.ts` is the framework options' home, so an
      // edit to it must restart the dev process. Re-resolving in place cannot
      // rebuild the already-emitted virtual entries and the Vite config this
      // plugin returned, and a half-applied options object is exactly the
      // "two homes" state the config file removes — fail closed by restarting.
      const onAppConfigChanged = (file: string) => {
        if (closed) return;
        if (state.resolvedConfigFile === null || file !== state.resolvedConfigFile) return;
        log.info(
          `openelement.config.ts changed - restarting the dev server (Vite config is frozen per run)`,
        );
        const restart = (server as unknown as { restart?: () => unknown }).restart;
        if (typeof restart === 'function') {
          void restart.call(server);
          return;
        }
        // No restart hook (older Vite): surface the need instead of serving
        // stale options.
        log.warn(
          'Restart the dev server (`oe dev`, or the equivalent dev script of your package manager) to apply the new openelement.config.ts options.',
        );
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
        // Dispose the session's style facts (identity-checked, restart-safe).
        releaseStyleRegistries(server, state.ctx);
        releaseDevScanResolver();
        // closeBundle deletes the entry itself; a direct cleanup must not leave
        // a stale registration behind either.
        if (registrations.get(server) === registration) registrations.delete(server);
        if (rescanTimer) {
          clearTimeout(rescanTimer);
          rescanTimer = undefined;
        }
        routeDirty = false;
        islandDirty = false;
        recipeDirty = false;
        packageDirty = false;
        latestChangedFile = '';
        for (const event of ['add', 'change', 'unlink'] as const) {
          server.watcher.off(event, onRouteChanged);
          server.watcher.off(event, onIslandChanged);
        }
        server.watcher.off('change', onSsrSourceChanged);
        server.watcher.off('change', onGraphSourceChanged);
        server.watcher.off('unlink', onGraphSourceChanged);
        server.watcher.off('add', onRecipeSourceAdded);
        for (const event of ['add', 'change', 'unlink'] as const) {
          server.watcher.off(event, onAnyTreeEvent);
        }
        server.watcher.off('change', onAppConfigChanged);
      };
      registration.dispose = cleanup;
    },
    // Vite calls this from its plugin container on every dev-server close,
    // including middleware mode (where `httpServer` is null and no HTTP close
    // event exists). Returning a post-middleware hook from `configureServer`
    // would be wrong here: Vite runs that value, it does not dispose with it.
    closeBundle() {
      const entries = [...registrations];
      let identified = false;
      for (const [server, registration] of entries) {
        const watcherClosed = watcherClosedState(server);
        // A watcher shape without the flag cannot be attributed to any server:
        // leave it for the conservative fallback below (or for a later
        // identifiable close when it is mixed with chokidar-shaped watchers).
        if (watcherClosed === undefined) continue;
        identified = true;
        // A restart runs the replacement server's configureServer first, so
        // its watcher is still open while this hook serves the outgoing
        // server. Only the server Vite has closed is ours to dispose.
        if (!watcherClosed) continue;
        registration.closed = true;
        registration.dispose?.();
        // A close before `dispose` was installed still ends this serve scope
        // and its style-registry claim.
        registration.leaveDiagnosticsScope?.();
        releaseStyleRegistries(server, state.ctx);
        registrations.delete(server);
      }
      if (identified) return;
      // NoopWatcher (`server.watch: null`) exposes no `closed` flag, so this
      // close cannot be attributed to a server. Conservatively keep the
      // pre-restart-fix behavior for that shape: dispose every registration.
      // With no identifiable replacement there is nothing a partial pass could
      // preserve correctly; a serve scope rides a registration, so a watcher-less close also ends a replacement's scope (seams.md row 93; dev-diagnostics-scope.test.ts).
      for (const [server, registration] of entries) {
        registration.closed = true;
        registration.dispose?.();
        registration.leaveDiagnosticsScope?.();
        releaseStyleRegistries(server, state.ctx);
      }
      registrations.clear();
    },
  };
}
