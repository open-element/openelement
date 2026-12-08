/**
 * Build the cross-module component recipe graph for the router.
 *
 * The compiler can compose a module-local JSX reference and it can resolve an
 * IMPORTED tag through the host's `generatedComponentModule` fact, but it cannot
 * know which modules an island reaches, which imported bindings are USED as JSX,
 * or whether two of those modules import each other's components. That graph is a
 * HOST fact, and this module is its one producer:
 *
 * 1. walk every local island entry's static import graph through the BUNDLER's
 *    resolver (`walkModuleGraph`, the same traversal the other discovery passes
 *    use — relative, `#imports`, alias and package export paths alike);
 * 2. ask the compiler (`analyzeGeneratedComponentModule`, the function
 *    frontend's own fact projection) which named function components each
 *    module exports and which static import bindings it uses as JSX tags;
 * 3. admit a module as a RECIPE module exactly when an island (or another
 *    already-admitted recipe module) references one of its component exports as
 *    JSX, and record that module's per-component list, its dependency edges, and
 *    the ROOT KINDS of every island that reaches it (class-candidate scope);
 * 4. refuse a cycle among recipe modules as a host graph fact: each module on the
 *    cycle carries the authored import that contributes its side, and the recipe
 *    lane turns that fact into the coded, authored-located diagnostic.
 *
 * Boundaries, stated rather than guessed:
 * - package islands are not seeds: composing from a package's island module is
 *   handled by the precompiled component package validator;
 * - a module no island reaches adds no recipe fact, so a page/helper module that
 *   imports a component can never turn it into a recipe module;
 * - the transform that owns a module stays the authoritative reporter of that
 *   module's authored compile diagnostics; a module this scan cannot analyze
 *   contributes no edge (never a guessed one).
 */

import { readFile } from 'node:fs/promises';
import { sourceCompiler, type CompilerProject } from './compiler-project.ts';
import { scanSourcesForProject, type ModuleScanSources } from './scan-module-sources.ts';
import {
  isJsxModuleId,
  stableModuleId,
  type GeneratedComponentModuleResolver,
  type GeneratedRecipeCycleFact,
  type GeneratedRecipeModuleAdmission,
  type GeneratedRecipeRootKind,
} from '@openelement/compiler';
import {
  walkModuleGraph,
  type ModuleWalkDiagnostic,
  type ModuleWalkResolver,
} from './module-graph-walk.ts';
import { recipeGraphFactsKey, resolutionByImporter } from './recipe-graph-facts.ts';
import {
  collectRecipeComponentEdges,
  forwardedRecipeExports,
  type RecipeComponentEdge,
  type RecipeForwardedExport,
} from './recipe-component-edges.ts';
import type {
  PackageComponentModuleFact,
  PackageComponentSheet,
} from './package-component-module.ts';
import { ROOT_KIND_ORDER, scanPackageComponentBoundary } from './recipe-package-components.ts';

export { recipeModuleGraphFactsChanged } from './recipe-graph-facts.ts';

/** The descriptor root kind of an importing root (ADR-0185 D-5). */
export type RecipeRootKind = GeneratedRecipeRootKind;

/** One local island entry: its absolute module file and its root kind. */
export interface RecipeModuleIslandSeed {
  readonly file: string;
  readonly rootKind: RecipeRootKind;
}

/** Inputs for {@link scanRecipeModuleGraph}. */
export interface ScanRecipeModuleGraphInput {
  /** The Vite project root (stable module-id and walk-identity anchor). */
  readonly root: string;
  /** The workspace root, when the host knows it (the second identity anchor). */
  readonly workspaceRoot?: string;
  /** The BUILD's resolver (`this.resolve`), never a path convention. */
  readonly resolve: ModuleWalkResolver;
  readonly sources?: ModuleScanSources;
  readonly project?: CompilerProject | undefined;
  readonly addWatchFile?: (file: string) => void;
  /** The local island entries whose import closures define the recipe set. */
  readonly islandSeeds: readonly RecipeModuleIslandSeed[];
  /** The walk's module bound, forwarded to `walkModuleGraph` (tests only). */
  readonly maxModules?: number;
  /** Dev rescans pass a fresh URL token to bypass Node's package-manifest cache. */
  readonly cacheBusting?: string;
}

/** One admitted dependency edge (island or recipe module → recipe module export). */
export interface RecipeModuleEdge {
  /** Stable module id of the importer (an island entry or a recipe module). */
  readonly importerModuleId: string;
  /** The authored specifier the component was imported through. */
  readonly specifier: string;
  /** The imported named export (the child's component). */
  readonly imported: string;
  /** Stable module id of the recipe module that exports it. */
  readonly targetModuleId: string;
}

/** What one recipe-graph scan produced. */
export interface RecipeModuleGraphScan {
  /** Stable module id → the host admission fact the compiler lanes consume. */
  readonly modules: ReadonlyMap<string, GeneratedRecipeModuleAdmission>;
  /**
   * The admitted component dependency edges, deterministic order (importer,
   * target, export). One entry per authored `(specifier, export)` binding; the
   * cycle check and the consumer propagation both derive from these edges.
   */
  readonly edges: readonly RecipeModuleEdge[];
  /** The parent-side resolver: authored specifier + importer id → recipe fact. */
  readonly resolve: GeneratedComponentModuleResolver;
  readonly reexports: ReadonlyMap<string, ReadonlyMap<string, RecipeForwardedExport>>;
  /** Reported walk boundaries (the scan's own and `walkModuleGraph`'s). */
  readonly notes: readonly ModuleWalkDiagnostic[];
  readonly islandSeedCount: number;
  readonly recipeModuleCount: number;
  /**
   * The resolved files reached by the walk in deterministic order; the dev
   * host also includes Compiler-observed type dependencies in its trigger set.
   *
   * It can legitimately contain `node_modules` sources (a bundled dependency
   * that is part of the island closure); the watcher filters those out before
   * scheduling a re-derive — a dependency edit needs a restart, and Vite's
   * default watcher ignore already never delivers those events.
   */
  readonly files: readonly string[];
  /**
   * The ABSOLUTE files whose emitted code embeds these facts, deduplicated and
   * sorted: the island entries (their parent transform carries the child-entry
   * imports and the consumer root kinds) and the recipe modules (their
   * transform carries the frozen entries). A fact change must invalidate these
   * modules in every environment, not merely replace the graph; otherwise the
   * module-graph cache keeps serving bytes compiled from the old facts.
   */
  readonly factConsumerFiles: readonly string[];
  /**
   * Canonical serialization of every observable fact this scan answers: the
   * island seeds + root kinds, the resulted module admissions (components,
   * consumers, cycle), the admitted edges, the specifier→module resolution
   * table the parent-side resolver answers, and the walk-boundary notes.
   *
   * Two scans with the same key are interchangeable for every consumer of
   * {@link RecipeModuleGraphScan}: a re-derive that keeps the key must NOT
   * invalidate modules or reload the page (an ordinary content edit stays an
   * ordinary HMR update). No JavaScript hash is applied — the exact string is
   * the identity, so there is no collision to reason about.
   */
  readonly factsKey: string;
  /**
   * The PRECOMPILED component modules this build COMPOSES (ADR-0186 I2): one
   * validated, witnessed fact per installed package module reached as a
   * JSX-used import from an island (or an already-admitted recipe module),
   * keyed by the stable module id the compiler's identity anchor uses.
   *
   * Discovery is reachability-bounded on purpose: an installed package no
   * island composes is never read, so a bad unused package can never fail a
   * build. The facts are produced during the ASYNC scan (manifest read, module
   * read, compiler validation) and answered LATER by the SYNCHRONOUS
   * `generatedComponentModule` resolver below — never the other way around,
   * because the compiler's callback cannot await and the scan is the only
   * place that may touch the filesystem.
   */
  readonly packageComponents: ReadonlyMap<string, PackageComponentModuleFact>;
  /**
   * The descriptor root kinds of the roots whose import closure reaches each
   * `packageComponents` entry: a package component has no root of its own, so
   * its declared class tokens belong to the sheet scope of EACH composing root
   * kind (ADR-0185 D-5 / ADR-0186 D-5), exactly like a local recipe module.
   */
  readonly packageConsumerKinds: ReadonlyMap<string, readonly RecipeRootKind[]>;
  /**
   * The DECLARED sheets of every precompiled package component an ISLAND's
   * import closure reaches (A18-04 I3; ADR-0186 D-5), keyed by the island's
   * STABLE module id (the identity every other fact in this scan uses, so the
   * host joins on the same spelling the compiler derives).
   *
   * The delivery ATTRIBUTION fact: the package module has no root of its own, so
   * its declared sheets belong to the stylesheet scope of every composing root
   * (ADR-0185 D-5: the importing root's kind decides the sheet scope). The host
   * turns this per-island fact into the SAME island style declaration a local
   * island's authored `openElement.styles` list registers, so the shipped style
   * pipeline is the only emitter (no second mechanism, no second hash).
   */
  readonly packageSheetsByIsland: ReadonlyMap<string, readonly PackageComponentSheet[]>;
}

/** Reported scan boundaries (never silent, never fatal: a hole fails closed). */
export const RecipeModuleScanDiagnosticCode = {
  /** The walk stopped at its module bound, so the recipe set may be partial. */
  MODULE_BOUND_EXCEEDED: 'OE_RECIPE_MODULE_GRAPH_MODULE_BOUND_EXCEEDED',
} as const;

/**
 * Walk the island entries' static import graph and derive the authoritative
 * recipe-module set, component lists, dependency edges, consumer root kinds and
 * cycle facts. Async because the walk resolves through the bundler; every fact
 * is derived from source reads + compiler analysis, never from execution.
 */
export async function scanRecipeModuleGraph(
  input: ScanRecipeModuleGraphInput,
): Promise<RecipeModuleGraphScan> {
  const stableIdOf = (file: string): string =>
    stableModuleId(file, input.root, input.workspaceRoot);
  const empty = (notes: ModuleWalkDiagnostic[] = []): RecipeModuleGraphScan => ({
    modules: new Map(),
    edges: [],
    resolve: () => null,
    reexports: new Map(),
    notes,
    islandSeedCount: input.islandSeeds.length,
    recipeModuleCount: 0,
    files: [],
    factConsumerFiles: [],
    packageComponents: new Map(),
    packageConsumerKinds: new Map(),
    packageSheetsByIsland: new Map(),
    factsKey: recipeGraphFactsKey({
      islandSeeds: [],
      modules: new Map(),
      edges: [],
      resolutions: [],
      packageComponents: new Map(),
      packageConsumerKinds: new Map(),
      packageSheetsByIsland: new Map(),
      notes,
    }),
  });
  if (input.islandSeeds.length === 0) return empty();

  const islandKindsByFile = new Map<string, Set<RecipeRootKind>>();
  for (const seed of input.islandSeeds) {
    const kinds = islandKindsByFile.get(seed.file) ?? new Set<RecipeRootKind>();
    kinds.add(seed.rootKind);
    islandKindsByFile.set(seed.file, kinds);
  }

  const walk = await walkModuleGraph(input.resolve, [...islandKindsByFile.keys()], {
    ...(input.maxModules === undefined ? {} : { maxModules: input.maxModules }),
    recordGraph: true,
    // The same compiler project the caller's transform compiles in (DUP-01).
    sources: input.sources ?? scanSourcesForProject(input.project),
  });
  const graph = walk.graph;
  if (graph === undefined) {
    // `recordGraph: true` always returns the facts; a missing graph here is an
    // internal invariant break, not a scan boundary to swallow.
    throw new Error(
      '[openElement] the recipe import-graph walk returned no facts although recordGraph was ' +
        'requested; refusing to derive a recipe set from an incomplete graph',
    );
  }
  const notes: ModuleWalkDiagnostic[] = [...walk.diagnostics];
  if (walk.truncated) {
    notes.push({
      code: RecipeModuleScanDiagnosticCode.MODULE_BOUND_EXCEEDED,
      message:
        'The cross-module recipe import-graph walk stopped at its module bound; some reachable ' +
        'recipe modules may be missing, so an island reference into the unwalked part fails ' +
        'closed with the compiler diagnostic (reported, never silent).',
    });
  }

  // 1) Per-module compiler facts. One read per JSX source the walk reached; a
  // non-JSX module cannot export a function component, and an unanalyzable one
  // contributes no edge (its transform owns the authored diagnostic).
  const resolved = resolutionByImporter(graph.resolvedEdges);
  const compiler = input.project ?? sourceCompiler;
  const observation =
    input.addWatchFile === undefined
      ? undefined
      : {
          root: input.root,
          addWatchFile: input.addWatchFile,
        };
  const analyses = new Map<
    string,
    NonNullable<ReturnType<typeof compiler.analyzeGeneratedComponentModule>>
  >();
  for (const file of walk.files) {
    if (!isJsxModuleId(file)) continue;
    let source: string;
    try {
      source = await readFile(file, 'utf8');
    } catch {
      continue; // The walk already reported the unreadable source.
    }
    const moduleId = stableIdOf(file);
    const analysis = compiler.analyzeGeneratedComponentModule(source, moduleId, file, observation);
    if (analysis !== null) analyses.set(file, analysis);
  }

  // 2) Candidate edges follow Vite's resolved static bindings, including re-exports.
  const queriedPaths = new Set<string>();
  const allEdges = await collectRecipeComponentEdges(
    analyses,
    resolved,
    (file, specifier) => {
      const edge = graph.resolvedEdges.get(file)?.find((row) => row.specifier === specifier);
      // A query-qualified module may have different exports from the disk source.
      return edge?.hasQuery || specifier.includes('?') ? undefined : edge?.id;
    },
    (file, specifier) => queriedPaths.add(`${stableIdOf(file)}\u0000${specifier}`),
  );
  const edgesByImporter = new Map<string, RecipeComponentEdge[]>();
  for (const edge of allEdges) {
    const rows = edgesByImporter.get(edge.importerFile) ?? [];
    rows.push(edge);
    edgesByImporter.set(edge.importerFile, rows);
  }

  // 3) Recipe set: exactly the modules an island — or an already-admitted recipe
  // module — references as a JSX component. Islands themselves are never recipe
  // modules (the compiler's island fact refuses that role pair).
  const recipeFiles = new Set<string>();
  const componentsByFile = new Map<string, Set<string>>();
  const queue: string[] = [...islandKindsByFile.keys()];
  const visited = new Set<string>(queue);
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const edge of edgesByImporter.get(file) ?? []) {
      if (islandKindsByFile.has(edge.targetFile)) continue;
      recipeFiles.add(edge.targetFile);
      const components = componentsByFile.get(edge.targetFile) ?? new Set<string>();
      components.add(edge.target.name);
      componentsByFile.set(edge.targetFile, components);
      if (!visited.has(edge.targetFile)) {
        visited.add(edge.targetFile);
        queue.push(edge.targetFile);
      }
    }
  }

  // 4) Consumer root kinds: a recipe module belongs to the sheet scope of every
  // root kind whose import closure reaches it. Islands seed the fact; unions
  // propagate to a fixpoint (bounded by the edge count) so two importers stating
  // the same kind contribute one identity.
  const consumers = new Map<string, Set<RecipeRootKind>>();
  for (const [file, kinds] of islandKindsByFile) consumers.set(file, new Set(kinds));
  for (let round = 0; round <= allEdges.length; round += 1) {
    let changed = false;
    for (const edge of allEdges) {
      if (!recipeFiles.has(edge.targetFile)) continue;
      const sourceKinds = consumers.get(edge.importerFile);
      if (sourceKinds === undefined || sourceKinds.size === 0) continue;
      const targetKinds = consumers.get(edge.targetFile) ?? new Set<RecipeRootKind>();
      for (const kind of sourceKinds) {
        if (targetKinds.has(kind)) continue;
        targetKinds.add(kind);
        changed = true;
      }
      consumers.set(edge.targetFile, targetKinds);
    }
    if (!changed) break;
  }

  // 4b/4c) PRECOMPILED component packages (A18-04 I2/I3; ADR-0186 D-2/D-3/
  // D-5/D-7). The package boundary is this scan's extracted pass
  // (`recipe-package-components.ts`): reachability-bounded discovery, the ONE
  // shared manifest loader + compiler validator + declared-entry witness, the
  // declared-sheet resolution, and the per-ISLAND sheet attribution the delivery
  // join consumes (ADR-0185 D-5: the importing root kind decides the scope).
  const localRecipeImports = new Map<string, string[]>();
  for (const edge of allEdges) {
    if (!recipeFiles.has(edge.targetFile)) continue;
    const list = localRecipeImports.get(edge.importerFile) ?? [];
    list.push(edge.targetFile);
    localRecipeImports.set(edge.importerFile, list);
  }
  const {
    packageComponents,
    packageConsumerKinds: packageConsumerKindsOrdered,
    packageSheetsByIsland,
  } = await scanPackageComponentBoundary({
    root: input.root,
    ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
    resolve: input.resolve,
    ...(input.cacheBusting === undefined ? {} : { cacheBusting: input.cacheBusting }),
    islandFiles: [...islandKindsByFile.keys()],
    recipeFiles,
    analyses,
    resolved,
    consumers,
    localRecipeImports,
    stableIdOf,
  });

  // 5) Cycles among recipe modules. Each module on a cycle carries the authored
  // import that contributes its edge, so the recipe lane can refuse at THAT
  // statement; one deterministic cycle is reported (first in sorted DFS order).
  const edgeIdentity = (edge: RecipeComponentEdge): { specifier: string; imported: string } => ({
    specifier: edge.specifier,
    imported: edge.imported,
  });
  const adjacency = new Map<
    string,
    Array<{ target: string } & { specifier: string; imported: string }>
  >();
  for (const file of recipeFiles) adjacency.set(stableIdOf(file), []);
  for (const edge of allEdges) {
    const importer = stableIdOf(edge.importerFile);
    const target = stableIdOf(edge.targetFile);
    if (!recipeFiles.has(edge.importerFile) || !recipeFiles.has(edge.targetFile)) continue;
    adjacency.get(importer)!.push({ target, ...edgeIdentity(edge) });
  }
  for (const list of adjacency.values()) {
    list.sort(
      (left, right) =>
        left.target.localeCompare(right.target) || left.imported.localeCompare(right.imported),
    );
  }
  const cycleByStable = new Map<string, GeneratedRecipeCycleFact>();
  {
    const color = new Map<string, 'visiting' | 'done'>();
    const stack: string[] = [];
    const edgeStack: Array<{ specifier: string; imported: string }> = [];
    let detected = false;
    const visit = (node: string): void => {
      if (detected) return;
      color.set(node, 'visiting');
      stack.push(node);
      for (const edge of adjacency.get(node) ?? []) {
        if (detected) break;
        const state = color.get(edge.target);
        if (state === undefined) {
          edgeStack.push({ specifier: edge.specifier, imported: edge.imported });
          visit(edge.target);
          edgeStack.pop();
          continue;
        }
        if (state !== 'visiting') continue;
        const start = stack.indexOf(edge.target);
        const chain = [...stack.slice(start), edge.target];
        const cycleEdges = [
          ...edgeStack.slice(start),
          { specifier: edge.specifier, imported: edge.imported },
        ];
        for (let index = 0; index < chain.length - 1; index += 1) {
          const from = chain[index]!;
          if (cycleByStable.has(from)) continue;
          const step = cycleEdges[index]!;
          cycleByStable.set(from, { specifier: step.specifier, imported: step.imported, chain });
        }
        detected = true;
        break;
      }
      color.set(node, 'done');
      stack.pop();
    };
    for (const node of [...adjacency.keys()].sort()) {
      if (detected) break;
      if (!color.has(node)) visit(node);
    }
  }

  // 6) The admission facts + the parent-side resolver (both keyed by the stable
  // module id the compiler's transform derives through `stableModuleId`).
  const modules = new Map<string, GeneratedRecipeModuleAdmission>();
  for (const file of [...recipeFiles].sort((left, right) =>
    stableIdOf(left).localeCompare(stableIdOf(right)),
  )) {
    const stable = stableIdOf(file);
    const kinds = consumers.get(file) ?? new Set<RecipeRootKind>();
    const admitted = [...(componentsByFile.get(file) ?? [])].sort();
    // A18-06: projected from the SAME analysis the recipe lane consumes.
    const projecting = new Set(analyses.get(file)?.children ?? []);
    modules.set(stable, {
      components: admitted,
      ...(admitted.some((name) => projecting.has(name))
        ? { children: admitted.filter((name) => projecting.has(name)) }
        : {}),
      consumers: ROOT_KIND_ORDER.filter((kind) => kinds.has(kind)),
      ...(cycleByStable.has(stable) ? { cycle: cycleByStable.get(stable)! } : {}),
    });
  }
  const resolutionByStable = new Map<string, string>();
  const resolutionFacts: Array<readonly [string, string, string]> = [];
  for (const [importer, bySpecifier] of resolved) {
    const importerStable = stableIdOf(importer);
    for (const [specifier, target] of bySpecifier) {
      const key = `${importerStable}\u0000${specifier}`;
      if (queriedPaths.has(key)) continue;
      const targetStable = stableIdOf(target);
      resolutionByStable.set(key, targetStable);
      resolutionFacts.push([importerStable, specifier, targetStable]);
    }
  }
  const islandStableIds = new Set([...islandKindsByFile.keys()].map(stableIdOf));
  const liveEdges = allEdges.filter(
    (edge) =>
      (islandKindsByFile.has(edge.importerFile) || recipeFiles.has(edge.importerFile)) &&
      recipeFiles.has(edge.targetFile),
  );
  const forwards = forwardedRecipeExports(liveEdges);
  const reexports = new Map([...forwards].map(([file, entries]) => [stableIdOf(file), entries]));
  const edges: RecipeModuleEdge[] = liveEdges
    .map((edge) => ({
      importerModuleId: stableIdOf(edge.importerFile),
      specifier: edge.specifier,
      imported: edge.imported,
      targetModuleId: stableIdOf(edge.targetFile),
    }))
    .sort(
      (left, right) =>
        left.importerModuleId.localeCompare(right.importerModuleId) ||
        left.targetModuleId.localeCompare(right.targetModuleId) ||
        left.imported.localeCompare(right.imported),
    );
  const resolve: GeneratedComponentModuleResolver = (specifier, importerModuleId) => {
    const targetStable = resolutionByStable.get(`${importerModuleId}\u0000${specifier}`);
    if (targetStable === undefined) return null;
    const admission = modules.get(targetStable);
    const forwarded = reexports.get(targetStable);
    if (forwarded !== undefined) {
      return {
        moduleId: targetStable,
        components: [...(admission?.components ?? []), ...forwarded.keys()],
        entries: Object.fromEntries([...forwarded].map(([name, row]) => [name, row.exportedEntry])),
        children: [
          ...(admission?.children ?? []),
          ...[...forwarded.values()].filter((row) => row.children).map((row) => row.exported),
        ],
      };
    }
    if (admission !== undefined) {
      return {
        moduleId: targetStable,
        components: admission.components ?? [],
        ...(admission.children === undefined || admission.children === null
          ? {}
          : { children: admission.children }),
      };
    }
    // ADR-0186 D-3/D-7: a validated, witnessed PRECOMPILED package module
    // answers with its declared component exports AND the declared entries, so
    // the compiler imports exactly the entry the package/validator proved.
    const packageFact = packageComponents.get(targetStable);
    if (packageFact !== undefined) {
      return {
        moduleId: packageFact.moduleId,
        components: packageFact.components,
        entries: packageFact.entries,
      };
    }
    // An island target is a ROLE conflict (ADR-0185 D-2), not an unresolved
    // module: the compiler owns that diagnostic, so answer the island fact.
    if (islandStableIds.has(targetStable)) {
      return { moduleId: targetStable, components: [], island: true };
    }
    return null;
  };
  // 7) The dev watcher's trigger/invalidations inputs (ADR-0185 HMR limitation):
  // the closure file set (change/unlink relevance), the fact-consuming module
  // files (invalidate on a fact change), and the canonical facts identity the
  // watcher compares before it invalidates anything.
  const islandSeedFacts = [...islandKindsByFile]
    .map(([file, kinds]) => ({
      moduleId: stableIdOf(file),
      kinds: ROOT_KIND_ORDER.filter((kind) => kinds.has(kind)),
    }))
    .sort((left, right) => left.moduleId.localeCompare(right.moduleId));
  resolutionFacts.sort(
    (left, right) =>
      left[0].localeCompare(right[0]) ||
      left[1].localeCompare(right[1]) ||
      left[2].localeCompare(right[2]),
  );
  const factConsumerFiles = [
    ...new Set<string>([...islandKindsByFile.keys(), ...recipeFiles, ...forwards.keys()]),
  ].sort((left, right) => left.localeCompare(right));
  return {
    modules,
    edges,
    resolve,
    reexports,
    notes,
    islandSeedCount: input.islandSeeds.length,
    recipeModuleCount: modules.size,
    files: [...walk.files],
    factConsumerFiles,
    packageComponents,
    packageConsumerKinds: packageConsumerKindsOrdered,
    packageSheetsByIsland,
    factsKey: recipeGraphFactsKey({
      islandSeeds: islandSeedFacts,
      modules,
      edges,
      resolutions: resolutionFacts,
      reexports,
      packageComponents,
      packageConsumerKinds: packageConsumerKindsOrdered,
      packageSheetsByIsland,
      notes,
    }),
  };
}
