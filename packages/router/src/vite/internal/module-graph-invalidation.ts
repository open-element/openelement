/**
 * ONE module-graph invalidation helper (DUP-07).
 *
 * The dev server keeps several Vite caches per module (the transform result, the
 * SSR module and its evaluation error, the etag) and every Router dev feature
 * that learns a fact changed must drop the affected nodes: the watcher's route /
 * island / recipe rescans, the recipe consumer invalidation, the virtual entry
 * ids, the `.mdx` virtual ids, the dev component-sheet adapter, the dev style
 * edge adapters, the HMR shape check and the request-start SSR error recovery.
 *
 * Before this module each of those sites called
 * `graph.invalidateModule(...)` by hand and each restated Vite's parameter list
 * and the "which graph / which id / which file" resolution. That is eleven
 * copies of one operation with quietly different rules: some walked
 * `getModuleById`, some `getModulesByFile`, some `idToModuleMap`, some every
 * Vite environment (client AND the SSR runner) and some the legacy union graph.
 *
 * THE RULE, ONCE. {@linkcode invalidateModuleNode} is the only place that calls
 * Vite's cache-drop operation; every other export here is a named SELECTION rule
 * over the graph, and every consumer goes through one of them:
 *
 * - {@linkcode invalidateModuleGraphId} — one id in one graph;
 * - {@linkcode invalidateModuleFile} — every node the graph parsed for one
 *   authored file, with the real-path identity fallback (the rule the watcher
 *   already documented);
 * - {@linkcode environmentModuleGraphs} — EVERY environment of the dev server
 *   (client and SSR keep separate transform caches; the legacy
 *   `server.moduleGraph` is only a union view).
 *
 * LIFETIME: this module owns no cache and no state. A caller passes the graph and
 * the node it means; invalidation is still the caller's decision, made where the
 * changed fact is known. The compiler package's typed-module invalidation
 * (`vite-props-types.ts`) is the ONE remaining raw call: the Compiler plugin owns
 * its own Vite hooks and cannot import Router (dependency direction), so that
 * site keeps its own package's operation and is registered as a boundary, not a
 * second Router rule.
 */

import type { EnvironmentModuleGraph, EnvironmentModuleNode, ViteDevServer } from 'vite';
import { realPathKey } from './real-path-key.ts';

/**
 * The graph operations invalidation reads, structural on purpose: the modern
 * `EnvironmentModuleGraph` and Vite's deprecated per-server union `ModuleGraph`
 * both satisfy it, so a caller may pass either without the helper owning which
 * graph kind a feature uses.
 */
export interface InvalidationGraph<Node extends { readonly id: string | null }> {
  getModuleById(id: string): Node | undefined;
  /** Absent on a narrowed recovery graph that only ever resolves ids. */
  getModulesByFile?(file: string): Set<Node> | undefined;
  readonly idToModuleMap: ReadonlyMap<string, Node>;
  invalidateModule(
    module: Node,
    seen?: Set<Node>,
    timestamp?: number,
    isHmr?: boolean,
    softInvalidate?: boolean,
  ): void;
}

/** The Vite invalidation parameters a caller may forward (pass-through, no policy). */
export interface ModuleInvalidationOptions<Node extends { readonly id: string | null }> {
  /** The propagated-node set Vite groups one update with. */
  readonly seen?: Set<Node>;
  /** The HMR timestamp the dropped transform carried (Vite's `timestamp`). */
  readonly timestamp?: number;
  /** Whether this invalidation belongs to an HMR update (Vite's `isHmr`). */
  readonly isHmr?: boolean;
  /** Vite's soft invalidation: keep the transform result, re-run `load` only. */
  readonly softInvalidate?: boolean;
}

/**
 * Invalidate ONE module node: the sole call of Vite's cache-drop operation in
 * the Router package. Every rule below ends here, so Vite's parameter list is
 * spelled once.
 */
export function invalidateModuleNode<Node extends { readonly id: string | null }>(
  graph: InvalidationGraph<Node>,
  module: Node,
  options: ModuleInvalidationOptions<Node> = {},
): void {
  graph.invalidateModule(
    module,
    options.seen,
    options.timestamp,
    options.isHmr,
    options.softInvalidate,
  );
}

/**
 * Invalidate the module node one graph id names. Returns false when this graph
 * never parsed that id (a virtual id another environment owns, a renamed entry):
 * a miss is a fact the caller may report, never an error.
 */
export function invalidateModuleGraphId<Node extends { readonly id: string | null }>(
  graph: InvalidationGraph<Node>,
  id: string,
  options: ModuleInvalidationOptions<Node> = {},
): boolean {
  const module = graph.getModuleById(id);
  if (module === undefined) return false;
  invalidateModuleNode(graph, module, options);
  return true;
}

/** Every environment graph of one dev server, including the SSR runner's cache. */
export function environmentModuleGraphs(server: ViteDevServer): EnvironmentModuleGraph[] {
  return Object.values(server.environments).map(({ moduleGraph }) => moduleGraph);
}

/**
 * Invalidate one module file in one environment graph.
 *
 * The scan's files are the resolver's ids, which is the form the parsed graph
 * keys by on every platform (Vite/Rollup normalize module ids to POSIX). When a
 * host stores a different spelling for the same file, fall back to an exact
 * real-path identity match over the graph's own ids — never a case fold, never a
 * path-suffix guess.
 *
 * `invalidated` collects the dropped ids for a caller that reports/counts them;
 * the optional invalidation options ride every node of the file.
 */
export function invalidateModuleFile<Node extends { readonly id: string | null }>(
  graph: InvalidationGraph<Node>,
  file: string,
  invalidated: string[] = [],
  options: ModuleInvalidationOptions<Node> = {},
): void {
  const direct = graph.getModulesByFile?.(file);
  if (direct !== undefined && direct.size > 0) {
    for (const module of direct) {
      invalidateModuleNode(graph, module, options);
      invalidated.push(module.id ?? file);
    }
    return;
  }
  const wanted = realPathKey(file);
  for (const [id, module] of graph.idToModuleMap) {
    const cleanId = id.split('?', 1)[0]!;
    if (cleanId.startsWith('\0')) continue;
    if (realPathKey(cleanId) !== wanted) continue;
    invalidateModuleNode(graph, module, options);
    invalidated.push(id);
  }
}

/**
 * Invalidate every node the graph holds for each of `files`, in EVERY
 * environment graph of one dev server. Returns the dropped ids (the watcher's
 * log line counts them).
 */
export function invalidateEnvironmentModuleFiles(
  server: ViteDevServer,
  files: Iterable<string>,
  invalidated: string[] = [],
  options: ModuleInvalidationOptions<EnvironmentModuleNode> = {},
): string[] {
  const fileList = [...files];
  for (const graph of environmentModuleGraphs(server)) {
    for (const file of fileList) invalidateModuleFile(graph, file, invalidated, options);
  }
  return invalidated;
}

/**
 * Invalidate, in EVERY environment graph of one dev server, the nodes one id
 * predicate selects. Returns how many nodes were dropped (a caller's log line).
 */
export function invalidateEnvironmentModules(
  server: ViteDevServer,
  applies: (id: string) => boolean,
  options: ModuleInvalidationOptions<EnvironmentModuleNode> = {},
): number {
  let dropped = 0;
  for (const graph of environmentModuleGraphs(server)) {
    for (const [id, module] of graph.idToModuleMap) {
      if (!applies(id)) continue;
      invalidateModuleNode(graph, module, options);
      dropped += 1;
    }
  }
  return dropped;
}
