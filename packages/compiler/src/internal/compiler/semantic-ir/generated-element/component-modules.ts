/**
 * ADR-0185 D-1/D-6 — resolve the generated-element lane's imported JSX targets.
 *
 * A JSX tag the module does not declare locally may still be an ADMITTED
 * cross-module function component: `<Child label="x"/>` where `Child` is a
 * static named import of a module the host compiled as a recipe module. This
 * step turns each such tag into one `ExternalComponentTarget` (identity =
 * resolved module id + named export) or a coded refusal at the authored tag.
 *
 * The compiler never reads the filesystem and never guesses that a file is a
 * recipe module: resolution is a host capability (`componentModules`), the same
 * way the island lane receives its site fact. Everything here is a pre-emission
 * analysis over the function model — no emitted byte depends on a host answer
 * that arrived after generation started.
 */

import type {
  FunctionModelComponentRef,
  FunctionModelModule,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { IrDiagnostic } from '../types.ts';
import type { ExternalComponentTarget } from '../generated-leaf/emission.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  type GeneratedComponentModuleFact,
  type GeneratedComponentModuleResolver,
  recipeEntryName,
} from './contract.ts';

/** The emitted local binding prefix; the `__oe_` prefix is reserved for the compiler. */
export const EXTERNAL_COMPONENT_ALIAS_PREFIX = '__oe_extComponent';

export interface ResolvedExternalComponents {
  /** Authored JSX tag (the import local) → canonical target. Empty without a resolver. */
  readonly targets: ReadonlyMap<string, ExternalComponentTarget>;
  /** Authored-location refusals; any entry means no module may be emitted. */
  readonly diagnostics: readonly IrDiagnostic[];
}

/** A target before the deterministic alias index is assigned. */
type UnaliasedTarget = Omit<ExternalComponentTarget, 'alias'>;

function refusal(
  module: FunctionModelModule,
  code: string,
  message: string,
  span: FunctionModelComponentRef['span'],
): IrDiagnostic {
  return {
    severity: 'error',
    code,
    message,
    span: { ...span, file: module.file },
    origin: 'ir-object',
  };
}

/** Collect every component-ref node of a tree in authored order. */
function collectComponentRefs(
  nodes: readonly FunctionModelNode[],
  into: FunctionModelComponentRef[],
): void {
  for (const node of nodes) {
    if (node.kind === 'component-ref') {
      into.push(node);
      continue;
    }
    if (node.kind === 'element' || node.kind === 'fragment') {
      collectComponentRefs(node.children, into);
      continue;
    }
    if (node.kind === 'condition') {
      collectComponentRefs(node.consequent, into);
      if (node.alternate !== null) collectComponentRefs(node.alternate, into);
      continue;
    }
    if (node.kind === 'list') collectComponentRefs(node.template, into);
  }
}

/**
 * Resolve every non-local JSX tag to a recipe-module target.
 *
 * Legacy refusals stay legacy: a tag that is not a static import at all (a
 * runtime alias, a namespace member) keeps the existing
 * `OEIR_LEAF_UNKNOWN_COMPONENT` raised by the emitters, because there is no
 * specifier to resolve and the authored fix is different. Every tag that IS a
 * static import but cannot compose gets a coded refusal here.
 *
 * Two names (aliases) and two specifiers that resolve to one
 * `(module id, export)` produce ONE canonical target, so the emitted header has
 * exactly one import row per identity.
 */
export function resolveExternalComponents(
  module: FunctionModelModule,
  importerModuleId: string,
  resolve: GeneratedComponentModuleResolver | null,
): ResolvedExternalComponents {
  if (resolve === null) return { targets: new Map(), diagnostics: [] };
  const localNames = new Set(module.components.map((component) => component.name));
  const importsByLocal = new Map((module.imports ?? []).map((entry) => [entry.local, entry]));
  const readsByName = new Set<string>();
  for (const record of module.expressions.expressions) {
    for (const read of record.reads) readsByName.add(read.name);
  }
  const refs: FunctionModelComponentRef[] = [];
  const recipeRefs: FunctionModelComponentRef[] = [];
  for (const component of module.components) {
    collectComponentRefs(component.roots, refs);
    for (const recipe of component.recipes) {
      collectComponentRefs([recipe.target], recipeRefs);
    }
  }
  const diagnostics: IrDiagnostic[] = [];
  // Recipe bodies first: an imported tag inside a reusable JSX value is outside
  // the slice even when it would resolve, so it never reaches the import table.
  for (const ref of recipeRefs) {
    if (localNames.has(ref.name)) continue;
    if (!importsByLocal.has(ref.name)) continue;
    diagnostics.push(
      refusal(
        module,
        'OEIR_LEAF_UNSUPPORTED_COMPONENT',
        `cross-module component '<${ref.name}>' inside a reusable JSX value body is outside the B2 slice; keep the reference in the component's own JSX`,
        ref.span,
      ),
    );
  }
  const facts = new Map<string, GeneratedComponentModuleFact | null | undefined>();
  const identityOfLocal = new Map<string, string>();
  const canonical = new Map<string, UnaliasedTarget>();
  for (const ref of refs) {
    if (localNames.has(ref.name)) continue;
    const binding = importsByLocal.get(ref.name);
    if (binding === undefined) continue;
    const cacheKey = `${importerModuleId}\u0000${binding.specifier}`;
    if (!facts.has(cacheKey)) facts.set(cacheKey, resolve(binding.specifier, importerModuleId));
    const fact = facts.get(cacheKey);
    if (fact === null || fact === undefined) {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_UNRESOLVED,
          `component '<${ref.name}>' is imported from ${JSON.stringify(binding.specifier)}, but the host resolved no recipe module in this build; only modules this build compiles are composable`,
          ref.span,
        ),
      );
      continue;
    }
    if (fact.moduleId === importerModuleId || fact.island === true) {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
          fact.moduleId === importerModuleId
            ? `component '<${ref.name}>' resolves to this module itself; a module cannot be both the island and its own cross-module recipe`
            : `component '<${ref.name}>' resolves to ${JSON.stringify(fact.moduleId)}, which the host also admitted as a generated element island; island and recipe roles are exclusive`,
          ref.span,
        ),
      );
      continue;
    }
    if (binding.form !== 'named') {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
          `component '<${ref.name}>' is a ${binding.form} import; a cross-module component needs a static NAMED import so its identity is the exported name (default is the module's role slot, and namespace members are not statically bound in this slice)`,
          ref.span,
        ),
      );
      continue;
    }
    if (readsByName.has(ref.name)) {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
          `component '<${ref.name}>' is also read as a value; a cross-module component import is used only as a JSX tag in this slice (the parent's emitted module no longer carries the authored binding)`,
          ref.span,
        ),
      );
      continue;
    }
    if (!fact.components.includes(binding.imported)) {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_EXPORT_REFUSED,
          `component '<${ref.name}>' names export '${binding.imported}' of ${JSON.stringify(fact.moduleId)}, which the recipe module did not admit as a function component; a listed export must be a named function component`,
          ref.span,
        ),
      );
      continue;
    }
    const identity = `${fact.moduleId}#${binding.imported}`;
    identityOfLocal.set(ref.name, identity);
    if (!canonical.has(identity)) {
      canonical.set(identity, {
        identity,
        entryName: recipeEntryName(binding.imported),
        // The FIRST authored specifier for this identity is the emitted one; the
        // resolved identity stays the dedupe key.
        specifier: binding.specifier,
        componentName: binding.imported,
      });
    }
  }
  // Deterministic alias assignment: identities sorted, so the emitted bytes do
  // not depend on reference order.
  const aliased = new Map<string, ExternalComponentTarget>();
  let index = 0;
  for (const identity of [...canonical.keys()].sort()) {
    aliased.set(identity, {
      ...canonical.get(identity)!,
      alias: `${EXTERNAL_COMPONENT_ALIAS_PREFIX}${index}`,
    });
    index += 1;
  }
  const targets = new Map<string, ExternalComponentTarget>();
  for (const [local, identity] of identityOfLocal) targets.set(local, aliased.get(identity)!);
  return { targets, diagnostics };
}
