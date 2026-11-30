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

import process from 'node:process';
import type { Plugin, ViteDevServer } from 'vite';
import { createLogger } from '@openelement/element';
import { isAbsolute, relative, resolve } from 'pathe';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import { reportRecoveryFailure } from './internal/build-diagnostics.ts';
import { DEV_STYLE_LINKS_MODULE_ID } from './dev-style-components.ts';
import { RESOLVED_CLIENT_ENTRY_ID } from './dev-island-client.ts';
import {
  refreshRecipeModuleGraph,
  rescanIslands,
  rescanRoutes,
  scanPackageIslandsInto,
} from './plugin-scanners.ts';
import { RESOLVED_ENTRY_ID } from './plugin-virtual-modules.ts';
import type { RecipeModuleGraphScan } from './internal/recipe-module-graph.ts';
import type { OpenPluginState } from './plugin-config.ts';
import { realPathKey } from './internal/real-path-key.ts';

const log = createLogger('router-vite');

/** The source extensions a re-derived recipe graph can read as a module. */
const RECIPE_SOURCE_EXTENSION_RE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/;

/** POSIX spelling of a path for segment tests (Windows separators are not `/`). */
const posixSpelling = (path: string): string => path.replace(/\\/g, '/');

/** Whether a real path carries a `node_modules` segment. */
const isInsideNodeModules = (path: string): boolean =>
  posixSpelling(path).split('/').includes('node_modules');

/** The module-graph surface the recipe invalidation needs (per Vite environment). */
interface DevEnvironmentModuleGraph {
  getModuleById?: (id: string) => { id?: string } | null | undefined;
  getModulesByFile?: (file: string) => Set<{ id?: string }> | null | undefined;
  invalidateModule?: (mod: { id?: string }) => void;
  idToModuleMap?: Map<string, { id?: string }>;
}

/**
 * Every environment's module graph (client and SSR) a fact change must
 * invalidate. The client browser graph alone is not the dev document pipeline:
 * the SSR runner keeps its own transform/module cache, so a recipe-fact change
 * that only invalidates `server.moduleGraph` leaves the stale parent transform
 * in the SSR graph. Hosts without per-environment graphs fall back to the
 * legacy single `server.moduleGraph` (the same shape the older tests model).
 */
function environmentModuleGraphs(server: ViteDevServer): DevEnvironmentModuleGraph[] {
  const environments = (
    server as unknown as {
      environments?: Record<string, { moduleGraph?: DevEnvironmentModuleGraph }>;
    }
  ).environments;
  const graphs: DevEnvironmentModuleGraph[] = [];
  if (environments !== undefined && environments !== null) {
    for (const environment of Object.values(environments)) {
      if (environment?.moduleGraph !== undefined) graphs.push(environment.moduleGraph);
    }
  }
  if (graphs.length === 0) {
    graphs.push(server.moduleGraph as unknown as DevEnvironmentModuleGraph);
  }
  return graphs;
}

/**
 * Invalidate one module file in one environment graph.
 *
 * The scan's files are the resolver's ids, which is the form the parsed graph
 * keys by on every platform (Vite/Rollup normalize module ids to POSIX). When a
 * host stores a different spelling for the same file, fall back to an exact
 * real-path identity match over the graph's own ids — never a case fold, never a
 * path-suffix guess.
 */
function invalidateModuleFile(
  graph: DevEnvironmentModuleGraph,
  file: string,
  invalidated: string[],
): void {
  const direct = graph.getModulesByFile?.(file);
  if (direct !== undefined && direct !== null && direct.size > 0) {
    for (const mod of direct) {
      graph.invalidateModule?.(mod);
      invalidated.push(mod.id ?? file);
    }
    return;
  }
  const wanted = realPathKey(file);
  const byId = graph.idToModuleMap;
  if (byId === undefined) return;
  for (const [id, mod] of byId) {
    const cleanId = id.split('?', 1)[0]!;
    if (cleanId.startsWith('\0')) continue;
    if (realPathKey(cleanId) === wanted) {
      graph.invalidateModule?.(mod ?? { id });
      invalidated.push(id);
    }
  }
}

/** One dev server's live watcher hook set, keyed by the `ViteDevServer` identity. */
interface WatchRegistration {
  /**
   * Installed only after the initial package scan resolves. A close that lands
   * while that scan is still awaiting finds the placeholder and cancels it.
   */
  dispose: (() => void) | null;
  /** Set when `closeBundle` has attributed a close to this server. */
  closed: boolean;
}

/**
 * Whether this server's watcher can prove it is closed.
 *
 * Chokidar's `FSWatcher.close()` sets `closed = true` synchronously, and
 * Vite's `server.close()` invokes `watcher.close()` before the plugin
 * container's `closeBundle` (`Promise.allSettled([watcher.close(), ...,
 * environment.close(), ...])`), so by the time this hook runs the outgoing
 * server's flag is already flipped. Vite's `NoopWatcher` (watch disabled)
 * exposes no such field, so `undefined` means "cannot attribute a close to
 * this server".
 */
function watcherClosedState(server: ViteDevServer): boolean | undefined {
  const closed = (server.watcher as unknown as { closed?: unknown }).closed;
  return typeof closed === 'boolean' ? closed : undefined;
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
      const registration: WatchRegistration = { dispose: null, closed: false };
      // Register the placeholder BEFORE the scan await: a close landing in
      // that window must be attributable to this exact server and cancellable.
      registrations.set(server, registration);
      // A18-04 I2: package I/O needs installed files, and the client dev
      // environment maps a bare dependency to its optimised-dep proxy
      // (`/node_modules/.vite/deps/…`). Capture the SSR environment's resolver
      // here — configureServer runs before any buildStart, so the scans below
      // always have it — and let the scan's resolver fall back to it for those
      // proxy ids. Same bundler, different environment; no path convention.
      // `server.environments` is a Vite 8 surface; a host that drives this hook
      // with a partial server (tests, older wrappers) simply has no SSR answer
      // and the scan keeps the environment's own resolution.
      const ssrEnvironment = server.environments?.['ssr'];
      const devSsrResolveModule = {
        resolve: (async (
          specifier: string,
          importer?: string,
        ): Promise<{ id: string; external?: boolean | 'absolute' | 'relative' } | null> => {
          const container = ssrEnvironment?.pluginContainer ?? server.pluginContainer;
          if (container === undefined) return null;
          const answer = await container.resolveId(specifier, importer);
          return answer === null || answer === undefined
            ? null
            : { id: answer.id, external: answer.external };
        }) as NonNullable<OpenPluginState['devSsrResolveModule']>['resolve'],
      };
      state.devSsrResolveModule = devSsrResolveModule;
      // Vite runs this hook BEFORE `buildStart`, and the Tailwind dev channels
      // resolve their plan in their own `configureServer` — so the package
      // manifest scan runs here first: a declared compilation requirement
      // (a declared or scan-derived package requirement) must be visible before
      // those hooks decide the pipeline exists. Same function as buildStart's
      // scan (idempotent): the routes have not been scanned yet, so the
      // derivation walks the islands/layouts it can see, and buildStart's pass
      // completes the set from the full graph. The dev server's own plugin
      // container stands in for the buildStart resolver capture.
      try {
        await scanPackageIslandsInto(state, [], {
          resolve: (specifier, importer) =>
            server.pluginContainer.resolveId(specifier, importer) as ReturnType<
              import('./internal/module-graph-walk.ts').ModuleWalkResolver['resolve']
            >,
        });
      } catch (error) {
        // A failed scan installed nothing; do not leave a placeholder for a
        // later closeBundle to replay.
        if (registrations.get(server) === registration) registrations.delete(server);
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
        if (registrations.get(server) === registration) registrations.delete(server);
        return;
      }
      const absoluteRoutesDir = realPathKey(
        resolve(process.cwd(), state.resolvedOptions.routesDir!),
      );
      const absoluteIslandsDir = realPathKey(
        resolve(process.cwd(), state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR),
      );
      server.watcher.add(absoluteRoutesDir);
      server.watcher.add(absoluteIslandsDir);

      let closed = false;
      let routeDirty = false;
      let islandDirty = false;
      /**
       * A component/JSX module edit that may have changed the derived recipe
       * facts (ADR-0185 HMR limitation). Re-derived in the SAME debounced queue
       * as the descriptor rescans, so filesystem event order decides the final
       * facts.
       */
      let recipeDirty = false;
      let latestChangedFile = '';
      let rescanTimer: ReturnType<typeof setTimeout> | undefined;
      let rescanQueue = Promise.resolve();

      /**
       * The real-path key set of the last published recipe scan's walked
       * closure. A change/unlink of a file outside it cannot change the derived
       * facts (the scan reads no other module), so the watcher must not
       * re-derive for that event. Cached per scan object: one realpath pass per
       * published scan, never one realpath pass per filesystem event.
       */
      let closureKeysFor: RecipeModuleGraphScan | null | undefined;
      let closureKeys: ReadonlySet<string> = new Set();
      const recipeClosureKeys = (): ReadonlySet<string> => {
        const scan = state.recipeModuleGraph;
        if (scan === closureKeysFor) return closureKeys;
        closureKeysFor = scan;
        closureKeys = new Set(
          (scan?.files ?? [])
            .filter((file) => !isInsideNodeModules(file))
            .map((file) => realPathKey(file)),
        );
        return closureKeys;
      };
      // The project roots a newly ADDED source may join the closure from. The
      // resolved Vite root is the anchor the scan uses; the workspace root is
      // the second identity anchor for linked workspace sources.
      const projectSourceRoots = [state.viteRoot, state.workspaceRoot]
        .filter((root): root is string => root !== undefined)
        .map((root) => realPathKey(root));
      /** Whether a file added under a project root can enter the recipe closure. */
      const isProjectRootSource = (file: string): boolean => {
        if (!RECIPE_SOURCE_EXTENSION_RE.test(file)) return false;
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
        // an SSR entry transformed against the previous facts.
        for (const graph of environmentModuleGraphs(server)) {
          for (const id of ids) {
            const mod = graph.getModuleById?.(id);
            if (mod) graph.invalidateModule?.(mod);
          }
        }
        // .mdx route modules resolve to '\0open-mdx:*.tsx' virtual modules
        // (plugin-mdx.ts): the module graph keys them by the virtual id, so a
        // route-dir .mdx edit must drop them by prefix or the SSR runner would
        // keep serving the stale compiled page.
        for (const graph of environmentModuleGraphs(server)) {
          const idMap = graph.idToModuleMap;
          if (!idMap) continue;
          for (const mod of idMap.keys()) {
            if (!mod.startsWith('\0open-mdx:')) continue;
            const moduleFile = mod.slice('\0open-mdx:'.length, -'.tsx'.length);
            if (moduleFile !== latestChangedFile) continue;
            const found = graph.getModuleById?.(mod);
            if (found) graph.invalidateModule?.(found);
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
        kind: 'route' | 'island' | 'recipe',
        file: string,
      ): void => {
        if (closed) return;
        if (kind === 'route') routeDirty = true;
        else if (kind === 'island') islandDirty = true;
        else recipeDirty = true;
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
              routeDirty = false;
              islandDirty = false;
              recipeDirty = false;
              if (scanRoutesNow) await rescanRoutes(state);
              if (closed) return;
              if (scanIslandsNow) await rescanIslands(state);
              if (closed) return;
              // The recipe graph is re-derived only when this pass is a
              // component-module edit: an island rescan already re-derived it
              // above (an island add/remove changes the seed set), so a second
              // derivation would be a duplicate. The facts are compared by
              // identity, and only a CHANGE invalidates/reloads: a content edit
              // that leaves the facts identical keeps its ordinary HMR path.
              let recipeFactsChanged = false;
              const recipeConsumerFiles: string[] = [];
              if (scanRecipeNow && !scanIslandsNow) {
                recipeConsumerFiles.push(...(state.recipeModuleGraph?.factConsumerFiles ?? []));
                try {
                  recipeFactsChanged = await refreshRecipeModuleGraph(state);
                } catch (err: unknown) {
                  // The last good facts stay published; the transform keeps
                  // failing closed with the compiler's coded diagnostic. Report
                  // through the dev recovery channel instead of poisoning the
                  // queue — the next edit gets a fresh re-derivation.
                  if (closed) return;
                  reportRecoveryFailure(log, 'Recipe graph re-derive failed', err);
                }
                if (closed) return;
                recipeConsumerFiles.push(...(state.recipeModuleGraph?.factConsumerFiles ?? []));
                if (recipeFactsChanged) recipeConsumerFiles.push(latestChangedFile);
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
                const invalidated: string[] = [];
                for (const graph of environmentModuleGraphs(server)) {
                  for (const consumerFile of new Set(recipeConsumerFiles)) {
                    invalidateModuleFile(graph, consumerFile, invalidated);
                  }
                }
                log.info(
                  `Cross-module recipe facts changed: ${new Set(recipeConsumerFiles).size} ` +
                    `module(s) invalidated`,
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
                `Sources changed: ${relative(process.cwd(), latestChangedFile)} - reloading`,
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
        if (!/\.(ts|tsx|js|jsx|mdx)$/.test(file)) return;
        scheduleDescriptorRescan('route', file);
      };

      // #1062: same chain for the island SET (extension filter mirrors
      // scanIslands). The island client entry is a virtual module too, so it
      // must be invalidated alongside the SSR entry — otherwise the browser
      // re-requests the cached client map and new islands never hydrate.
      const onIslandChanged = (file: string) => {
        if (closed) return;
        if (!realPathKey(file).startsWith(absoluteIslandsDir)) return;
        if (!/\.(ts|tsx|js|jsx)$/.test(file)) return;
        scheduleDescriptorRescan('island', file);
      };

      // Explicitly invalidate both the changed module/importer chain and the
      // virtual SSR entry. Vite's client transform already sees the edit; this
      // closes the separate SSR-runner cache path used by hono dev serving.
      const onSsrSourceChanged = (file: string) => {
        if (closed) return;
        const modules = server.moduleGraph.getModulesByFile(file);
        if (modules) {
          for (const mod of modules) server.moduleGraph.invalidateModule(mod);
        }
        invalidateVirtualEntries([RESOLVED_ENTRY_ID]);
      };

      // ADR-0185 HMR limitation: the recipe graph is derived from the island
      // entries' static import closure, so a component module OUTSIDE the
      // islands dir that changes its admitted export surface (rename/remove a
      // component the parent island references) must re-derive the facts. Only
      // a file the last scan actually walked can change them; the closure key
      // set is that exact predicate, never a directory convention.
      const onRecipeSourceChanged = (file: string) => {
        if (closed) return;
        if (!recipeClosureKeys().has(realPathKey(file))) return;
        scheduleDescriptorRescan('recipe', file);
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
      server.watcher.on('change', onRecipeSourceChanged);
      server.watcher.on('unlink', onRecipeSourceChanged);
      server.watcher.on('add', onRecipeSourceAdded);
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
        // The replace-before-close restart order means the replacement's
        // resolver may already be installed: only this server's capture is ours.
        if (state.devSsrResolveModule === devSsrResolveModule) {
          state.devSsrResolveModule = undefined;
        }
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
        latestChangedFile = '';
        for (const event of ['add', 'change', 'unlink'] as const) {
          server.watcher.off(event, onRouteChanged);
          server.watcher.off(event, onIslandChanged);
        }
        server.watcher.off('change', onSsrSourceChanged);
        server.watcher.off('change', onRecipeSourceChanged);
        server.watcher.off('unlink', onRecipeSourceChanged);
        server.watcher.off('add', onRecipeSourceAdded);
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
        registrations.delete(server);
      }
      if (identified) return;
      // NoopWatcher (`server.watch: null`) exposes no `closed` flag, so this
      // close cannot be attributed to a server. Conservatively keep the
      // pre-restart-fix behavior for that shape: dispose every registration.
      // With no identifiable replacement there is nothing a partial pass could
      // preserve correctly.
      for (const [, registration] of entries) {
        registration.closed = true;
        registration.dispose?.();
      }
      registrations.clear();
    },
  };
}
