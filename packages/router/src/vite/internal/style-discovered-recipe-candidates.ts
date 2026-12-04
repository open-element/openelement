/**
 * BL-10 (#1818) — classify one server-rendered style-discovery WALK module by
 * the build's recipe-graph ROLE facts.
 *
 * The client build's server-rendered style discovery walks the server render
 * graph (route -> island -> shared child) to collect the static class
 * candidates the component stylesheet compiles utilities from. That walk
 * reaches the same shared children the client TRANSFORM compiles through the
 * cross-module RECIPE lane, so it must ask that lane for their candidates:
 * feeding a recipe module to the server-function compiler refused shapes the
 * recipe lane — and therefore the transform — admits (`OEC9032` own-state /
 * non-single-return, `OEC9032` destructured props, `OEC9011` JSX spread), which
 * made any page composing such a child fail to build.
 *
 * ONE policy, two hosts: the in-build recipe admission policy is the compiler's
 * exported constant, so the walk and the transform can never disagree about
 * which child shapes exist. The role fact itself is the SAME graph scan the
 * transform's lane markers come from — no module is guessed into a lane.
 *
 * A recipe module owns no authored style EDGE in this architecture (sheets are
 * declared by the island/package manifest that composes it, GH #1800); this
 * helper contributes the child's class tokens to each consumer root kind's
 * sheet scope (ADR-0185 D-5), exactly like the transform's recipe branch, and
 * the caller then skips the server-function lane entirely.
 */

import {
  compileGeneratedRecipeModuleIfAdmitted,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
  type ClassCandidateRegistry,
  type GeneratedComponentModuleResolver,
  type GeneratedRecipeModuleAdmission,
} from '@openelement/compiler';

/** Inputs for {@linkcode registerDiscoveredRecipeModuleCandidates}. */
import type { CompilerProject } from './compiler-project.ts';

export interface DiscoveredRecipeModuleInput {
  readonly file: string;
  readonly project?: CompilerProject | undefined;
  /** The module source the discovery walk already read. */
  readonly source: string;
  /** The module's STABLE compiler id (registration key + resolver importer key). */
  readonly compilerModuleId: string;
  /** The recipe-graph role fact for this module. */
  readonly admission: GeneratedRecipeModuleAdmission;
  /** The build's cross-module resolver (depth-2 children), or null. */
  readonly componentModules: GeneratedComponentModuleResolver | null;
  /** The discovery pass's class-candidate registry. */
  readonly candidates: ClassCandidateRegistry;
}

/**
 * Register one walked recipe module's static class candidates through the
 * RECIPE lane.
 *
 * Returns `true` when the recipe lane owns the module (compiled or refused):
 * the caller must then skip the server-function lane. `false` means the lane
 * DECLINED the module (not a function module), so the caller's pre-existing
 * fallthrough stays. A lane refusal is swallowed here because the transform is
 * the authoritative reporter of the authored diagnostic; this pass exists only
 * to read candidates.
 */
export function registerDiscoveredRecipeModuleCandidates(
  input: DiscoveredRecipeModuleInput,
): boolean {
  try {
    const options = {
      recipeModule: input.admission,
      ...IN_BUILD_RECIPE_MODULE_OPTIONS,
      componentModules: input.componentModules,
    };
    const compile = input.project?.compileRecipe;
    const compiled =
      compile === undefined
        ? compileGeneratedRecipeModuleIfAdmitted(input.source, input.compilerModuleId, options)
        : compile(input.source, input.compilerModuleId, input.file, options);
    if (compiled === null) return false;
    input.candidates.registerRootKinds(
      input.compilerModuleId,
      compiled.classCandidates,
      input.admission.consumers ?? [],
    );
    return true;
  } catch {
    return true;
  }
}
