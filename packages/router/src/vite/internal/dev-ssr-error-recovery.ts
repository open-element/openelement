import type { EnvironmentModuleNode, ViteDevServer } from 'vite';
import { RESOLVED_ENTRY_ID } from '../plugin-virtual-modules.ts';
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
  server.middlewares?.use((_request, response, next) => {
    // A separate SSR load can fail outside the HTTP lifecycle. One lookup
    // covers that entry without enumerating healthy graphs on every request.
    const entry = server.environments?.ssr?.moduleGraph.getModuleById(RESOLVED_ENTRY_ID);
    if (entry?.ssrError) recoverDevSsrErrors(server);
    // Lazy dependencies can fail after a successful entry load.
    response.once('close', () => {
      if (!response.writableFinished || response.statusCode >= 500) recoverDevSsrErrors(server);
    });
    next();
  });
}
