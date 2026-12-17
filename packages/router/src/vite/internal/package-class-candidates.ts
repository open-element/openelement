/**
 * @openelement/router — class-candidate admission for PRECOMPILED component
 * packages (A18-04 I2; ADR-0186 D-5, ADR-0185 D-5).
 *
 * A precompiled package's compiled module carries NO recoverable class facts in
 * its shipped bytes: the tokens are declared on the componentManifest row and
 * admitted by the consumer's utility scan. The package component also has no
 * root of its own, so its tokens belong to the sheet scope of EACH root kind
 * whose import closure composes it — the same attribution a local recipe module
 * gets (`ClassCandidateRegistry.registerRootKinds`).
 *
 * The trap this module closes is an ORDERING one, measured in the existing
 * writers: three registration paths write an "authoritative" empty fact for
 * every module they see that is not a local generated/recipe/server module —
 *   - the compiler plugin's transform (`plugin.ts`, the shipped-artifact
 *     `compiledArtifactClassCandidates(code, id) ?? []` branch),
 *   - the server-rendered discovery walk (`style-assets-server-edges.ts`,
 *     `registerArtifactCandidates`),
 *   - the dev transform (`plugin-hmr.ts`, the same `?? []` branch).
 * For a package module those paths find no embedded facts and would overwrite
 * the manifest-declared tokens with "none". The guard therefore translates a
 * write for a KNOWN package component module into the manifest facts, keyed by
 * the fact's stable module id, so the last writer still states the truth and no
 * local module's fact is ever touched.
 *
 * This is a registry VIEW, not a second registry: every call delegates to the
 * host's one `ClassCandidateRegistry`, and the guard only rewrites the module
 * key/values for modules the recipe scan proved to be package components.
 */

import type { ClassCandidateRegistry, GeneratedRecipeRootKind } from '@openelement/compiler';
import {
  cleanResolvedModuleId,
  type PackageComponentModuleFact,
} from './package-component-module.ts';

/** The package facts a guard answers from (one scanned graph, no global state). */
export interface PackageCandidateFacts {
  readonly packageComponents: ReadonlyMap<string, PackageComponentModuleFact>;
  readonly packageConsumerKinds: ReadonlyMap<string, readonly GeneratedRecipeRootKind[]>;
}

/**
 * Resolve a write's module id to a scanned package fact. Two spellings are
 * accepted because the writers see the raw bundler id while the scan keys on
 * the resolved file: the cleaned absolute file (the scan's own resolution) and
 * the stable project-relative id (the compiler's identity anchor).
 */
export function packageFactForModuleId(
  facts: PackageCandidateFacts | null | undefined,
  moduleId: string,
  stableIdOf: (file: string) => string,
): PackageComponentModuleFact | undefined {
  if (facts === null || facts === undefined) return undefined;
  const clean = cleanResolvedModuleId(moduleId);
  for (const fact of facts.packageComponents.values()) {
    if (fact.moduleFile === clean) return fact;
  }
  return facts.packageComponents.get(stableIdOf(clean));
}

/**
 * Admit one package module's declared tokens for the sheet scope of every root
 * kind that composes it. The fact's stable module id is the registry key (both
 * the proactive scan registration and every transform-time write land on it),
 * so one module contributes one row and no spelling can shadow another.
 */
export function registerPackageComponentCandidates(
  registry: ClassCandidateRegistry,
  facts: PackageCandidateFacts | null | undefined,
  fact: PackageComponentModuleFact,
): void {
  registry.registerRootKinds(
    fact.moduleId,
    fact.classCandidates,
    facts?.packageConsumerKinds.get(fact.moduleId) ?? [],
  );
}

/**
 * Wrap one host registry so a write for a KNOWN package component module states
 * the manifest-declared class tokens instead of the shipped-artifact "none".
 * Local modules delegate unchanged (authoritative writes, deletions included).
 */
export function guardPackageComponentClassCandidates(
  registry: ClassCandidateRegistry,
  facts: () => PackageCandidateFacts | null | undefined,
  stableIdOf: (file: string) => string,
): ClassCandidateRegistry {
  const admittedFor = (moduleId: string): PackageComponentModuleFact | undefined =>
    packageFactForModuleId(facts(), moduleId, stableIdOf);
  return {
    register(moduleId, candidates, options) {
      const fact = admittedFor(moduleId);
      if (fact === undefined) {
        registry.register(moduleId, candidates, options);
        return;
      }
      registerPackageComponentCandidates(registry, facts(), fact);
    },
    registerRootKinds(moduleId, candidates, rootKinds) {
      const fact = admittedFor(moduleId);
      if (fact === undefined) {
        registry.registerRootKinds(moduleId, candidates, rootKinds);
        return;
      }
      registerPackageComponentCandidates(registry, facts(), fact);
    },
    remove(moduleId) {
      registry.remove(moduleId);
    },
    forModule(moduleId) {
      return registry.forModule(moduleId);
    },
    all() {
      return registry.all();
    },
    allShadow() {
      return registry.allShadow();
    },
    allLight() {
      return registry.allLight();
    },
    has() {
      return registry.has();
    },
  };
}
