/**
 * recipe-package-components.ts — the PACKAGE-BOUNDARY half of the recipe scan
 * (A18-04 I2/I3; ADR-0186 D-2/D-3/D-5/D-7).
 *
 * The recipe scan (`recipe-module-graph.ts`) owns the in-build walk: islands,
 * local recipe modules, edges and consumer root kinds. This module owns what the
 * walk proves about INSTALLED component packages, extracted so the scan file
 * stays one screen of graph logic instead of also carrying the package
 * filesystem/validation protocol:
 *
 * 1. discovery scope (I2): only a JSX-used named import whose bundler-resolved
 *    target is not an analyzed JSX module, is owned by a DIFFERENT installed
 *    package than its importer, and is reached from an island or an already
 *    admitted recipe module is read. An installed package nothing composes is
 *    never touched, so a bad unused package can never fail a build.
 * 2. validation (I2): the package I/O, the ONE shared manifest loader, the ONE
 *    compiler validator, the declared-entry witness and the declared-sheet
 *    resolution are all `package-component-module.ts`'s — this module calls it
 *    once per reached module and caches per scan.
 * 3. sheet attribution (I3): the declared sheets of every reached package
 *    component belong to the stylesheet scope of every ISLAND whose closure
 *    reaches it (ADR-0185 D-5). The attribution is a breadth-first pass over the
 *    same local recipe adjacency, collecting each reached importer's package
 *    facts and deduplicating sheets by resolved file.
 *
 * Async: the I/O happens during the scan; the compiler's synchronous
 * `generatedComponentModule` capability is answered later from the cached facts.
 */

import {
  cleanResolvedModuleId,
  loadPackageComponentModule,
  type PackageComponentModuleFact,
  type PackageComponentModuleImport,
  type PackageComponentSheet,
} from './package-component-module.ts';
import type { ModuleWalkResolver } from './module-graph-walk.ts';
import { owningPackageName } from './package-identity.ts';
import type { RecipeRootKind } from './recipe-module-graph.ts';

/** The deterministic root-kind order for consumer sets and registry rows. */
export const ROOT_KIND_ORDER: readonly RecipeRootKind[] = ['light', 'shadow'];

/** The compiler analysis projection this pass reads (its JSX-used imports). */
export interface PackageReachAnalysis {
  readonly imports: readonly {
    readonly form: string;
    readonly specifier: string;
    readonly imported: string;
  }[];
}

/** Inputs for {@link scanPackageComponentBoundary}. */
export interface PackageComponentScanInput {
  /** The Vite project root (stable module-id anchor). */
  readonly root: string;
  /** The workspace root, when the host knows it (the second identity anchor). */
  readonly workspaceRoot?: string;
  /** The BUILD's resolver (`this.resolve`), never a path convention. */
  readonly resolve: ModuleWalkResolver;
  /** DEV-only per-scan cache token (see `loadPackageComponentModule`). */
  readonly cacheBusting?: string;
  /** The island entry files the walk started from. */
  readonly islandFiles: readonly string[];
  /** The admitted in-build recipe modules. */
  readonly recipeFiles: ReadonlySet<string>;
  /** Compiler analysis per JSX module the walk reached. */
  readonly analyses: ReadonlyMap<string, PackageReachAnalysis>;
  /** The walk's specifier → resolved-file table per importer. */
  readonly resolved: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Consumer root kinds per walked module (the sheet-scope attribution). */
  readonly consumers: ReadonlyMap<string, ReadonlySet<RecipeRootKind>>;
  /** The LOCAL recipe edges (importer file → admitted recipe target files). */
  readonly localRecipeImports: ReadonlyMap<string, readonly string[]>;
  /** The scan's stable module-id derivation (one anchor, one spelling). */
  readonly stableIdOf: (file: string) => string;
}

/** What the package boundary proved. */
export interface PackageComponentScanResult {
  /** One validated, witnessed fact per composed installed package module. */
  readonly packageComponents: ReadonlyMap<string, PackageComponentModuleFact>;
  /** The root kinds whose closure reaches each package module, ordered. */
  readonly packageConsumerKinds: ReadonlyMap<string, readonly RecipeRootKind[]>;
  /** Declared sheets per ISLAND (keyed by its stable module id). */
  readonly packageSheetsByIsland: ReadonlyMap<string, readonly PackageComponentSheet[]>;
}

/**
 * Load, validate and attribute every PRECOMPILED package module this scan
 * composes. Throws a coded package diagnostic on every fail-closed condition
 * (the validator's caller owns the error families; see
 * `package-component-module.ts`).
 */
export async function scanPackageComponentBoundary(
  input: PackageComponentScanInput,
): Promise<PackageComponentScanResult> {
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
  /** The package facts each reaching module (island or recipe module) imports. */
  const packageFactsByImporter = new Map<string, PackageComponentModuleFact[]>();
  {
    const reachableImporters: string[] = [...input.islandFiles, ...input.recipeFiles];
    const packageLoadCache = new Map<string, Promise<PackageComponentModuleFact | null>>();
    const seenReach = new Set<string>();
    for (const importerFile of reachableImporters) {
      const analysis = input.analyses.get(importerFile);
      if (analysis === undefined) continue;
      const importerPackage = owningPackageName(importerFile);
      const bySpecifier = input.resolved.get(importerFile);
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
        if (input.analyses.has(targetFile)) continue;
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
        const factsAtImporter = packageFactsByImporter.get(importerFile) ?? [];
        factsAtImporter.push(fact);
        packageFactsByImporter.set(importerFile, factsAtImporter);
        const kinds = packageConsumerKinds.get(fact.moduleId) ?? new Set<RecipeRootKind>();
        for (const kind of input.consumers.get(importerFile) ?? []) kinds.add(kind);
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

  // 4c) SHEET ATTRIBUTION (A18-04 I3; ADR-0186 D-5). A package component has no
  // root of its own, so its declared sheets belong to the stylesheet scope of
  // every island whose import closure reaches it. The closure is the SAME one
  // the recipe admission already walked: island -> local recipe modules ->
  // direct package imports. One breadth-first pass per island over the local
  // recipe adjacency, collecting the package facts each reached module imports.
  // A sheet one package declares twice (or two reached packages declaring the
  // same file) is ONE sheet: the dedupe key is the resolved file, so the
  // consumer emits one asset and one link per file.
  const packageSheetsByIslandByFile = new Map<string, readonly PackageComponentSheet[]>();
  {
    for (const islandFile of input.islandFiles) {
      const visited = new Set<string>([islandFile]);
      const queue = [islandFile];
      const sheets = new Map<string, PackageComponentSheet>();
      while (queue.length > 0) {
        const file = queue.shift()!;
        for (const fact of packageFactsByImporter.get(file) ?? []) {
          for (const sheet of fact.sheets) {
            if (!sheets.has(sheet.file)) sheets.set(sheet.file, sheet);
          }
        }
        for (const target of input.localRecipeImports.get(file) ?? []) {
          if (visited.has(target)) continue;
          visited.add(target);
          queue.push(target);
        }
      }
      if (sheets.size === 0) continue;
      packageSheetsByIslandByFile.set(
        islandFile,
        [...sheets.values()].sort((left, right) =>
          left.file < right.file ? -1 : left.file > right.file ? 1 : 0,
        ),
      );
    }
  }

  // The scan's public answer is keyed by the island's STABLE module id (the
  // identity every other fact in this scan uses), so the host joins on the same
  // spelling the compiler derives — never on a seed path spelling.
  const packageSheetsByIsland = new Map<string, readonly PackageComponentSheet[]>(
    [...packageSheetsByIslandByFile]
      .map(([islandFile, sheets]) => [input.stableIdOf(islandFile), sheets] as const)
      .sort(([left], [right]) => left.localeCompare(right)),
  );

  return {
    packageComponents,
    packageConsumerKinds: packageConsumerKindsOrdered,
    packageSheetsByIsland,
  };
}
