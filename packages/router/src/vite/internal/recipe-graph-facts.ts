/**
 * Pure recipe graph derivation, canonical fact serialization and change test.
 *
 * `recipeGraphFactsKey` is the one canonical, collision-free encoding of every
 * fact a scan answers — the island seeds + root kinds, the module admissions,
 * the admitted edges, the specifier resolution table, the precompiled package
 * facts, and the walk boundaries — so two scans with the same key are
 * interchangeable and the dev watcher can keep ordinary HMR when a content
 * edit leaves the derived facts identical.
 */

import type {
  GeneratedRecipeModuleAdmission,
  GeneratedRecipeCycleFact,
} from '@openelement/compiler';
import type { ModuleWalkDiagnostic } from './module-graph-walk.ts';
import type { RecipeComponentEdge, RecipeForwardedExport } from './recipe-component-edges.ts';
import type {
  PackageComponentModuleFact,
  PackageComponentSheet,
} from './package-component-module.ts';
import type {
  RecipeModuleEdge,
  RecipeModuleGraphScan,
  RecipeRootKind,
} from './recipe-module-graph.ts';

/** The deterministic root-kind order for consumer sets and registry rows. */
export const ROOT_KIND_ORDER: readonly RecipeRootKind[] = ['light', 'shadow'];

/**
 * Propagate each (file, root kind) once, including a second kind arriving
 * through a longer path or a cycle. First discovery remains breadth-first,
 * which fixes the order in which package discovery inspects importers.
 */
export function reachableRecipeGraph(
  islands: ReadonlyMap<string, ReadonlySet<RecipeRootKind>>,
  edges: readonly RecipeComponentEdge[],
): {
  recipeFiles: ReadonlySet<string>;
  consumers: ReadonlyMap<string, ReadonlySet<RecipeRootKind>>;
  localRecipeImports: ReadonlyMap<string, readonly string[]>;
  componentsByFile: ReadonlyMap<string, ReadonlySet<string>>;
  liveEdges: readonly RecipeComponentEdge[];
} {
  const localRecipeImports = new Map<string, string[]>();
  for (const { importerFile, targetFile } of edges) {
    // Island targets retain their own root scope and cannot be recipes.
    if (islands.has(targetFile)) continue;
    const targets = localRecipeImports.get(importerFile) ?? [];
    targets.push(targetFile);
    localRecipeImports.set(importerFile, targets);
  }

  const recipeFiles = new Set<string>();
  const consumers = new Map<string, Set<RecipeRootKind>>();
  const queue: Array<{ file: string; kind: RecipeRootKind }> = [];
  for (const [file, kinds] of islands) {
    consumers.set(file, new Set(kinds));
    for (const kind of kinds) queue.push({ file, kind });
  }
  for (const { file, kind } of queue) {
    for (const target of localRecipeImports.get(file) ?? []) {
      let kinds = consumers.get(target);
      if (kinds === undefined) {
        recipeFiles.add(target);
        kinds = new Set();
        consumers.set(target, kinds);
      }
      if (kinds.has(kind)) continue;
      kinds.add(kind);
      queue.push({ file: target, kind });
    }
  }

  // Forwarded exports observe candidate order. A reached target alone does
  // not admit a component referenced only from an unrelated importer.
  const componentsByFile = new Map<string, Set<string>>();
  const liveEdges: RecipeComponentEdge[] = [];
  for (const edge of edges) {
    if (!consumers.has(edge.importerFile) || !recipeFiles.has(edge.targetFile)) continue;
    liveEdges.push(edge);
    const names = componentsByFile.get(edge.targetFile) ?? new Set<string>();
    names.add(edge.target.name);
    componentsByFile.set(edge.targetFile, names);
  }
  return { recipeFiles, consumers, localRecipeImports, componentsByFile, liveEdges };
}

/** First cycle in stable DFS order, with each member's authored import. */
export function recipeCycleFacts(
  recipeFiles: ReadonlySet<string>,
  liveEdges: readonly RecipeComponentEdge[],
  stableIdOf: (file: string) => string,
): ReadonlyMap<string, GeneratedRecipeCycleFact> {
  type Step = { target: string; specifier: string; imported: string };
  const adjacency = new Map<string, Step[]>();
  for (const file of recipeFiles) adjacency.set(stableIdOf(file), []);
  for (const edge of liveEdges) {
    if (!recipeFiles.has(edge.importerFile)) continue;
    const importer = stableIdOf(edge.importerFile);
    const target = stableIdOf(edge.targetFile);
    adjacency.get(importer)!.push({ target, specifier: edge.specifier, imported: edge.imported });
  }
  for (const list of adjacency.values()) {
    list.sort(
      (left, right) =>
        left.target.localeCompare(right.target) || left.imported.localeCompare(right.imported),
    );
  }
  const cycleByStable = new Map<string, GeneratedRecipeCycleFact>();
  const color = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const edgeStack: Step[] = [];
  const visit = (node: string): boolean => {
    color.set(node, 'visiting');
    stack.push(node);
    for (const edge of adjacency.get(node) ?? []) {
      const state = color.get(edge.target);
      if (state === 'done') continue;
      edgeStack.push(edge);
      if (state === 'visiting') {
        const start = stack.indexOf(edge.target);
        const chain = [...stack.slice(start), edge.target];
        for (let index = start; index < stack.length; index += 1) {
          const { specifier, imported } = edgeStack[index]!;
          cycleByStable.set(stack[index]!, { specifier, imported, chain });
        }
        return true;
      }
      if (visit(edge.target)) return true;
      edgeStack.pop();
    }
    color.set(node, 'done');
    stack.pop();
    return false;
  };
  for (const node of Array.from(adjacency.keys()).toSorted()) {
    if (!color.has(node) && visit(node)) break;
  }
  return cycleByStable;
}

/**
 * Canonical, collision-free serialization of every fact a scan answers. Two
 * scans with the same string are interchangeable for every consumer (the module
 * admissions, the parent-side resolver answers, the walk boundaries and the
 * island seed set/root kinds are all encoded); nothing else the scan produces
 * is observable to the compiler lanes.
 */
export function recipeGraphFactsKey(input: {
  readonly islandSeeds: ReadonlyArray<{
    readonly moduleId: string;
    readonly kinds: readonly RecipeRootKind[];
  }>;
  readonly modules: ReadonlyMap<string, GeneratedRecipeModuleAdmission>;
  readonly edges: readonly RecipeModuleEdge[];
  readonly resolutions: ReadonlyArray<readonly [string, string, string]>;
  readonly reexports?: ReadonlyMap<string, ReadonlyMap<string, RecipeForwardedExport>>;
  readonly packageComponents: ReadonlyMap<string, PackageComponentModuleFact>;
  readonly packageConsumerKinds: ReadonlyMap<string, readonly RecipeRootKind[]>;
  readonly packageSheetsByIsland: ReadonlyMap<string, readonly PackageComponentSheet[]>;
  readonly notes: readonly ModuleWalkDiagnostic[];
}): string {
  const modules = Array.from(input.modules)
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([moduleId, admission]) => [
      moduleId,
      admission.components,
      admission.children ?? [],
      admission.consumers,
      admission.cycle == null
        ? null
        : [admission.cycle.specifier, admission.cycle.imported, admission.cycle.chain],
    ]);
  // A package fact is a fact like any other: a manifest/artifact edit that
  // changes the declared entries, the admitted components, the class tokens or
  // the declared sheets must invalidate the modules compiled from the old
  // facts (the dev watcher compares this key), so the whole declared surface is
  // encoded, not just the module ids.
  const packageComponents = Array.from(input.packageComponents)
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([moduleId, fact]) => [
      moduleId,
      fact.packageName,
      fact.packageVersion,
      fact.moduleSpecifier,
      fact.components,
      Object.entries(fact.entries).toSorted(([left], [right]) => left.localeCompare(right)),
      fact.classCandidates,
      fact.sheets.map((sheet) => sheet.specifier),
      input.packageConsumerKinds.get(moduleId) ?? [],
    ]);
  // The package-sheet ATTRIBUTION is a fact like the package set itself: moving
  // a composing island or editing the declared sheet list changes which root
  // delivers which sheet, so it participates in the identity the dev watcher
  // compares. Keyed by the island's STABLE module id (never the machine path),
  // and only the declared specifiers are encoded — the resolve order is the
  // manifest's own.
  const packageSheetsByIsland = Array.from(input.packageSheetsByIsland)
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([islandFile, sheets]) => [islandFile, sheets.map((sheet) => sheet.specifier)]);
  return JSON.stringify({
    islandSeeds: input.islandSeeds,
    modules,
    edges: input.edges.map((edge) => [
      edge.importerModuleId,
      edge.targetModuleId,
      edge.specifier,
      edge.imported,
    ]),
    resolutions: input.resolutions,
    reexports: Array.from(input.reexports ?? [])
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([file, exports]) => [
        file,
        Array.from(exports).toSorted(([a], [b]) => a.localeCompare(b)),
      ]),
    packageComponents,
    packageSheetsByIsland,
    notes: input.notes.map((note) => [note.code, note.file ?? null]),
  });
}

/** The specifier → resolved-file table the walk already proved. */
export function resolutionByImporter(
  resolvedEdges: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly specifier: string; readonly id: string }>
  >,
): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const resolution = new Map<string, Map<string, string>>();
  for (const [importer, pairs] of resolvedEdges) {
    const bySpecifier = new Map<string, string>();
    for (const pair of pairs) {
      // First resolution wins: the walk records one pair per (specifier, id), and
      // a specifier resolving to two ids would be a resolver defect the bundler
      // itself would surface — never something this scan invents an order for.
      if (!bySpecifier.has(pair.specifier)) bySpecifier.set(pair.specifier, pair.id);
    }
    resolution.set(importer, bySpecifier);
  }
  return resolution;
}

/**
 * Whether a re-derived scan answers the SAME facts as the previous one.
 *
 * The dev watcher's invariant: only a fact change may invalidate the
 * fact-consuming modules and reload; a content edit that leaves the derived
 * facts identical (the common case, PR-02-A) must keep ordinary HMR. `null`
 * means "no previous scan", which is a change by definition.
 */
export function recipeModuleGraphFactsChanged(
  previous: RecipeModuleGraphScan | null,
  next: RecipeModuleGraphScan,
): boolean {
  return previous === null || previous.factsKey !== next.factsKey;
}
