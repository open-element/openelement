/**
 * @openelement/router — the authoritative cross-module component-recipe graph
 * (ADR-0185 D-1/D-2/D-5/D-6; PR2 B4).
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
 *   the precompiled/ABI boundary PR3 owns (ADR-0185 D-7);
 * - a module no island reaches adds no recipe fact, so a page/helper module that
 *   imports a component can never turn it into a recipe module;
 * - the transform that owns a module stays the authoritative reporter of that
 *   module's authored compile diagnostics; a module this scan cannot analyze
 *   contributes no edge (never a guessed one).
 */

import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';
import {
  analyzeGeneratedComponentModule,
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
import { owningPackageName } from './package-identity.ts';
import {
  cleanResolvedModuleId,
  loadPackageComponentModule,
  type PackageComponentModuleFact,
  type PackageComponentModuleImport,
} from './package-component-module.ts';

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
  /** The local island entries whose import closures define the recipe set. */
  readonly islandSeeds: readonly RecipeModuleIslandSeed[];
  /** The walk's module bound, forwarded to `walkModuleGraph` (tests only). */
  readonly maxModules?: number;
  /**
   * Dev scan-refresh cache token: Node's ESM loader caches the installed
   * package manifest module by URL, so a RE-SCAN that must observe an edited
   * manifest passes a fresh token here. Builds scan once and omit it (their
   * manifest edits are a rebuild, not an invalidate).
   */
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
  /** Reported walk boundaries (the scan's own and `walkModuleGraph`'s). */
  readonly notes: readonly ModuleWalkDiagnostic[];
  readonly islandSeedCount: number;
  readonly recipeModuleCount: number;
  /**
   * The ABSOLUTE resolved module files the walk reached, in deterministic walk
   * order (island seeds first). This is the dev watcher's change/unlink trigger
   * set: a `change`/`unlink` of any file outside it cannot change these facts
   * (the scan reads no other module), so the watcher must not re-derive then.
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
}

/** Reported scan boundaries (never silent, never fatal: a hole fails closed). */
export const RecipeModuleScanDiagnosticCode = {
  /** The walk stopped at its module bound, so the recipe set may be partial. */
  MODULE_BOUND_EXCEEDED: 'OE_RECIPE_MODULE_GRAPH_MODULE_BOUND_EXCEEDED',
} as const;

/** One static import binding used as a JSX tag that resolves to a component export. */
interface CandidateEdge {
  readonly importerFile: string;
  readonly targetFile: string;
  /** The authored specifier in the importer (what a cycle diagnostic names). */
  readonly specifier: string;
  /** The imported named export (what a cycle diagnostic names). */
  readonly imported: string;
}

/** The deterministic root-kind order for consumer sets and registry rows. */
const ROOT_KIND_ORDER: readonly RecipeRootKind[] = ['light', 'shadow'];

/**
 * Canonical, collision-free serialization of every fact a scan answers. Two
 * scans with the same string are interchangeable for every consumer (the module
 * admissions, the parent-side resolver answers, the walk boundaries and the
 * island seed set/root kinds are all encoded); nothing else the scan produces
 * is observable to the compiler lanes.
 */
function recipeGraphFactsKey(input: {
  readonly islandSeeds: ReadonlyArray<{
    readonly moduleId: string;
    readonly kinds: readonly RecipeRootKind[];
  }>;
  readonly modules: ReadonlyMap<string, GeneratedRecipeModuleAdmission>;
  readonly edges: readonly RecipeModuleEdge[];
  readonly resolutions: ReadonlyArray<readonly [string, string, string]>;
  readonly packageComponents: ReadonlyMap<string, PackageComponentModuleFact>;
  readonly packageConsumerKinds: ReadonlyMap<string, readonly RecipeRootKind[]>;
  readonly notes: readonly ModuleWalkDiagnostic[];
}): string {
  const modules = [...input.modules]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([moduleId, admission]) => [
      moduleId,
      admission.components,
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
  const packageComponents = [...input.packageComponents]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([moduleId, fact]) => [
      moduleId,
      fact.packageName,
      fact.packageVersion,
      fact.moduleSpecifier,
      fact.components,
      Object.entries(fact.entries).sort(([left], [right]) => left.localeCompare(right)),
      fact.classCandidates,
      fact.sheets.map((sheet) => sheet.specifier),
      input.packageConsumerKinds.get(moduleId) ?? [],
    ]);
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
    packageComponents,
    notes: input.notes.map((note) => [note.code, note.file ?? null]),
  });
}

/** The specifier → resolved-file table the walk already proved. */
function resolutionByImporter(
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
    notes,
    islandSeedCount: input.islandSeeds.length,
    recipeModuleCount: 0,
    files: [],
    factConsumerFiles: [],
    packageComponents: new Map(),
    packageConsumerKinds: new Map(),
    factsKey: recipeGraphFactsKey({
      islandSeeds: [],
      modules: new Map(),
      edges: [],
      resolutions: [],
      packageComponents: new Map(),
      packageConsumerKinds: new Map(),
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
  const analyses = new Map<
    string,
    NonNullable<ReturnType<typeof analyzeGeneratedComponentModule>>
  >();
  for (const file of walk.files) {
    if (!isJsxModuleId(file)) continue;
    let source: string;
    try {
      source = await readFile(file, 'utf8');
    } catch {
      continue; // The walk already reported the unreadable source.
    }
    const analysis = analyzeGeneratedComponentModule(source, stableIdOf(file));
    if (analysis !== null) analyses.set(file, analysis);
  }

  // 2) Candidate edges: an imported binding used as JSX whose target module
  // exports a component-shaped function of that name. Anything else stays out:
  // the compiler refuses an unresolved/non-component target at the authored tag.
  const edgesByImporter = new Map<string, CandidateEdge[]>();
  const allEdges: CandidateEdge[] = [];
  for (const [file, analysis] of analyses) {
    const edges: CandidateEdge[] = [];
    const seen = new Set<string>();
    for (const ref of analysis.imports) {
      if (ref.form !== 'named') continue;
      const targetFile = resolved.get(file)?.get(ref.specifier);
      if (targetFile === undefined) continue;
      const target = analyses.get(targetFile);
      if (target === undefined || !target.components.includes(ref.imported)) continue;
      // Self-resolution is the compiler's own role-conflict refusal; it is not a
      // recipe dependency edge.
      if (targetFile === file) continue;
      const key = `${ref.specifier}\u0000${ref.imported}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const edge = {
        importerFile: file,
        targetFile,
        specifier: ref.specifier,
        imported: ref.imported,
      };
      edges.push(edge);
      allEdges.push(edge);
    }
    if (edges.length > 0) edgesByImporter.set(file, edges);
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
      components.add(edge.imported);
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

  // 4b) PRECOMPILED component packages (A18-04 I2; ADR-0186 D-2/D-3/D-7). The
  // same reachability that admits LOCAL recipe modules decides which installed
  // package modules this build COMPOSES: a JSX-used named import whose
  // bundler-resolved target is not an analyzed JSX module, is owned by a
  // DIFFERENT installed package than its importer, and is reached from an
  // island or an already-admitted recipe module. Only then does the host do
  // package I/O (manifest read, module read, compiler validation, sheet
  // existence) — an installed package nothing composes is never read, so an
  // unused package can never fail a build.
  //
  // ORDERING (recorded, not incidental): this I/O is ASYNC and happens HERE,
  // during the scan; the compiler's `generatedComponentModule` capability is
  // SYNCHRONOUS and is answered later from the cached facts (see `resolve`
  // below). The compiler transform never reads a file and never waits.
  const packageFacts = new Map<string, PackageComponentModuleFact>();
  const packageConsumerKinds = new Map<string, Set<RecipeRootKind>>();
  {
    const reachableImporters: string[] = [...islandKindsByFile.keys(), ...recipeFiles];
    const packageLoadCache = new Map<string, Promise<PackageComponentModuleFact | null>>();
    const seenReach = new Set<string>();
    for (const importerFile of reachableImporters) {
      const analysis = analyses.get(importerFile);
      if (analysis === undefined) continue;
      const importerPackage = owningPackageName(importerFile);
      const bySpecifier = resolved.get(importerFile);
      if (bySpecifier === undefined) continue;
      for (const ref of analysis.imports) {
        if (ref.form !== 'named') continue;
        const target = bySpecifier.get(ref.specifier);
        if (target === undefined) continue;
        const targetFile = cleanResolvedModuleId(target);
        if (targetFile.startsWith('\0')) continue;
        if (targetFile === cleanResolvedModuleId(importerFile)) continue;
        // A JSX module the scan already analyzed is the in-build recipe lane's
        // target (a local or linked-source module), never package I/O.
        if (analyses.has(targetFile)) continue;
        const targetPackage = owningPackageName(targetFile);
        if (targetPackage === undefined) continue;
        // Same owning package = ordinary source of the importer's package
        // (e.g. a plain `.js` helper used as a tag): the compiler's authored
        // refusal owns it, not the package boundary.
        if (targetPackage === importerPackage) continue;
        const reachKey = `${importerFile}\u0000${targetFile}`;
        if (seenReach.has(reachKey)) continue;
        seenReach.add(reachKey);
        const reach: PackageComponentModuleImport = {
          importerFile,
          specifier: ref.specifier,
          imported: ref.imported,
          resolvedFile: targetFile,
        };
        const fact = await loadPackageComponentModule({
          root: input.root,
          ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
          resolve: input.resolve,
          reach,
          ...(input.cacheBusting === undefined ? {} : { cacheBusting: input.cacheBusting }),
          cache: packageLoadCache,
        });
        if (fact === null) continue;
        packageFacts.set(fact.moduleId, fact);
        const kinds = packageConsumerKinds.get(fact.moduleId) ?? new Set<RecipeRootKind>();
        for (const kind of consumers.get(importerFile) ?? []) kinds.add(kind);
        packageConsumerKinds.set(fact.moduleId, kinds);
      }
    }
  }
  const packageComponents = new Map<string, PackageComponentModuleFact>(
    [...packageFacts].sort(([left], [right]) => left.localeCompare(right)),
  );
  const packageConsumerKindsOrdered = new Map<string, readonly RecipeRootKind[]>();
  for (const moduleId of packageComponents.keys()) {
    const kinds = packageConsumerKinds.get(moduleId) ?? new Set<RecipeRootKind>();
    packageConsumerKindsOrdered.set(
      moduleId,
      ROOT_KIND_ORDER.filter((kind) => kinds.has(kind)),
    );
  }

  // 5) Cycles among recipe modules. Each module on a cycle carries the authored
  // import that contributes its edge, so the recipe lane can refuse at THAT
  // statement; one deterministic cycle is reported (first in sorted DFS order).
  const edgeIdentity = (edge: CandidateEdge): { specifier: string; imported: string } => ({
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
    modules.set(stable, {
      components: [...(componentsByFile.get(file) ?? [])].sort(),
      consumers: ROOT_KIND_ORDER.filter((kind) => kinds.has(kind)),
      ...(cycleByStable.has(stable) ? { cycle: cycleByStable.get(stable)! } : {}),
    });
  }
  const resolutionByStable = new Map<string, string>();
  for (const [importer, bySpecifier] of resolved) {
    const importerStable = stableIdOf(importer);
    for (const [specifier, target] of bySpecifier) {
      resolutionByStable.set(`${importerStable}\u0000${specifier}`, stableIdOf(target));
    }
  }
  const islandStableIds = new Set([...islandKindsByFile.keys()].map(stableIdOf));
  const edges: RecipeModuleEdge[] = allEdges
    .filter(
      (edge) =>
        (islandKindsByFile.has(edge.importerFile) || recipeFiles.has(edge.importerFile)) &&
        recipeFiles.has(edge.targetFile),
    )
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
    if (admission !== undefined) {
      return { moduleId: targetStable, components: admission.components ?? [] };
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
  const resolutionFacts: Array<readonly [string, string, string]> = [];
  for (const [importer, bySpecifier] of resolved) {
    const importerStable = stableIdOf(importer);
    for (const [specifier, target] of bySpecifier) {
      resolutionFacts.push([importerStable, specifier, stableIdOf(target)]);
    }
  }
  resolutionFacts.sort(
    (left, right) =>
      left[0].localeCompare(right[0]) ||
      left[1].localeCompare(right[1]) ||
      left[2].localeCompare(right[2]),
  );
  const factConsumerFiles = [
    ...new Set<string>([...islandKindsByFile.keys(), ...recipeFiles]),
  ].sort((left, right) => left.localeCompare(right));
  return {
    modules,
    edges,
    resolve,
    notes,
    islandSeedCount: input.islandSeeds.length,
    recipeModuleCount: modules.size,
    files: [...walk.files],
    factConsumerFiles,
    packageComponents,
    packageConsumerKinds: packageConsumerKindsOrdered,
    factsKey: recipeGraphFactsKey({
      islandSeeds: islandSeedFacts,
      modules,
      edges,
      resolutions: resolutionFacts,
      packageComponents,
      packageConsumerKinds: packageConsumerKindsOrdered,
      notes,
    }),
  };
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

/**
 * The mutable per-build/per-dev-server holder the hosts create BEFORE the
 * compiler plugin options exist and fill in `buildStart` (the recipe scan is
 * resolver-driven, and a Vite plugin's options are fixed at creation time). The
 * compiler transform runs only after every `buildStart` hook, so the holder is
 * always populated before the first module is compiled.
 */
export interface RecipeModuleGraphHost {
  current: RecipeModuleGraphScan | null;
}

/** Create one host's empty recipe-graph holder. */
export function createRecipeModuleGraphHost(): RecipeModuleGraphHost {
  return { current: null };
}

/** What {@link recipeModuleGraphPlugin}'s scan needs from its host. */
export interface RecipeModuleGraphPluginOptions {
  readonly root: string;
  readonly workspaceRoot?: string;
  /** The host's holder; its `current` is replaced by the finished scan. */
  readonly host: RecipeModuleGraphHost;
  /** The island entries as the same host admits them (files + root kinds). */
  readonly islandSeeds: () => readonly RecipeModuleIslandSeed[];
}

/**
 * The `buildStart` scan plugin for the Router's two INLINE builds (client and
 * SSR). It must be mounted BEFORE the compiler plugin: Vite/rolldown runs every
 * `buildStart` hook before the first `transform`, so the recipe facts are complete
 * before any island is compiled — and it is the only writer of the build's facts.
 */
export function recipeModuleGraphPlugin(options: RecipeModuleGraphPluginOptions): Plugin {
  return {
    name: 'open:recipe-module-graph',
    enforce: 'pre',
    async buildStart() {
      const scan = await scanRecipeModuleGraph({
        root: options.root,
        workspaceRoot: options.workspaceRoot,
        resolve: {
          resolve: (specifier, importer) => this.resolve(specifier, importer),
        },
        islandSeeds: options.islandSeeds(),
      });
      options.host.current = scan;
      for (const note of scan.notes) {
        this.warn(
          `[${note.code}] ${note.message}${note.file === undefined ? '' : ` (${note.file})`}`,
        );
      }
      if (scan.recipeModuleCount > 0) {
        this.info(
          `Cross-module recipe graph: ${scan.recipeModuleCount} recipe module(s) reached from ` +
            `${scan.islandSeedCount} island(s)`,
        );
      }
    },
  };
}
