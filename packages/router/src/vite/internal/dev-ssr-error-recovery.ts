import type { EnvironmentModuleNode, ViteDevServer } from 'vite';
import { environmentModuleGraphs, invalidateModuleNode } from './module-graph-invalidation.ts';

/**
 * A request racing an asynchronous recipe rescan can cache a stale failure
 * after the watcher has already invalidated the entry (FLAKE-01). Vite keeps
 * both the evaluation error and the rejected promise until invalidation.
 * Retry those modules on the next request, including non-entry dependencies.
 */
export function recoverDevSsrErrors(server: ViteDevServer): boolean {
  if (!server.environments) return false;
  let recovered = false;
  for (const graph of environmentModuleGraphs(server)) {
    // Snapshot failures before invalidation can propagate to their importers.
    // A healthy graph needs no temporary list.
    let failures: EnvironmentModuleNode[] | undefined;
    for (const node of graph.idToModuleMap.values()) {
      if (node.ssrError !== null) (failures ??= []).push(node);
    }
    if (!failures) continue;
    for (const node of failures) invalidateModuleNode(graph, node);
    recovered = true;
  }
  return recovered;
}

export function installDevSsrErrorRecovery(server: ViteDevServer): void {
  server.middlewares?.use((_request, _response, next) => {
    recoverDevSsrErrors(server);
    next();
  });
}
