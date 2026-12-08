/**
 * dev-ssr-error-recovery.ts — recover the dev server from a cached SSR
 * evaluation failure at the next request.
 *
 * Vite's SSR compatibility runner caches a failed module evaluation twice: the
 * module graph node keeps `ssrError` (rethrown by `ssrLoadModule` before any
 * re-evaluation) and the runner keeps the rejected evaluation promise. Both are
 * only cleared by an explicit module invalidation, so an ordinary transform
 * failure looks like a permanent 500.
 *
 * That is correct for a genuinely broken module — and wrong for the window the
 * audit's FLAKE-01 pinned. The dev watcher re-derives the cross-module recipe
 * graph ASYNCHRONOUSLY (25 ms debounce + walk/analysis), while the compiler
 * plugin invalidates its typed modules SYNCHRONOUSLY from the same watcher
 * event. A request that lands inside that window can compile the parent island
 * against the OLD recipe facts and the child against the NEW TypeScript facts;
 * the child refuses (OEC9042), the failure is cached on the entry module, and
 * the rescan's invalidation has ALREADY run — so afterwards every request
 * rethrows the stale child-side failure instead of failing closed on the
 * refreshed parent-side `OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED`.
 * That is the observed CI flake signature: `[500, false]` for the whole poll
 * window.
 *
 * The recovery contract: at the START of every dev request, a module that still
 * carries a cached evaluation error means the runner may rethrow it for a
 * request that never ran. Drop that whole error set with Vite's own
 * `invalidateModule` (the single invalidation operation: it clears
 * `transformResult`, `ssrModule`, `ssrError` and the etag in one step), so the
 * request re-proves the page against the CURRENT facts. A genuine compile error
 * keeps failing closed — it is simply re-proven on each request instead of
 * frozen by the runner cache. Only a dev server has this middleware; the
 * production build never loads it.
 */

import type { EnvironmentModuleGraph, EnvironmentModuleNode, ViteDevServer } from 'vite';
import { invalidateModuleNode } from './module-graph-invalidation.ts';

/** The subset of one environment graph the recovery reads and writes. */
type RecoveryGraph = Pick<
  EnvironmentModuleGraph,
  'getModuleById' | 'invalidateModule' | 'idToModuleMap'
>;

/** The recovery hook: one `recover()` call per dev request, before the app runs. */
export interface DevSsrErrorRecovery {
  /**
   * Invalidate every module node with a cached evaluation error.
   * Returns whether any cached failure was dropped (false on the common,
   * error-free request path).
   */
  recover(): boolean;
}

function recoveryGraphs(server: ViteDevServer): RecoveryGraph[] {
  // Unit harnesses mount the plugin hooks without a Vite environment set; a
  // graph-less server has no SSR runner cache to recover (nothing to do).
  return Object.values(server.environments ?? {}).map(({ moduleGraph }) => moduleGraph);
}

/**
 * Create the recovery hook over one dev server's environment graphs.
 *
 * The error set is read from the module graphs themselves — never a list of
 * entry ids — so a moved or renamed virtual entry cannot silently disable the
 * recovery: any node the runner could rethrow is covered.
 */
export function createDevSsrErrorRecovery(server: ViteDevServer): DevSsrErrorRecovery {
  return {
    recover(): boolean {
      let recovered = false;
      for (const graph of recoveryGraphs(server)) {
        const errored: EnvironmentModuleNode[] = [];
        for (const module of graph.idToModuleMap.values()) {
          if (module.ssrError !== null) errored.push(module);
        }
        if (errored.length === 0) continue;
        for (const module of errored) {
          invalidateModuleNode(graph, module);
          recovered = true;
        }
      }
      return recovered;
    },
  };
}

/**
 * Install the recovery middleware on a dev server.
 *
 * Registered from `open:core`'s `configureServer`, which Vite runs before the
 * dev-server peer's hook, so the middleware sits ahead of the application
 * handler: every page/API request re-proves its modules before rendering.
 */
export function installDevSsrErrorRecovery(server: ViteDevServer): DevSsrErrorRecovery {
  const recovery = createDevSsrErrorRecovery(server);
  // Unit harnesses (the rescan suites) mount the plugin hooks over a fake
  // server with no Connect middleware stack; the recovery only guards real
  // dev requests, so there is nothing to install over a harness.
  if (server.middlewares === undefined) return recovery;
  server.middlewares.use((_request, _response, next) => {
    recovery.recover();
    next();
  });
  return recovery;
}
