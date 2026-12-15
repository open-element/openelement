/**
 * The `props.children` channel's cross-module recipe seam (A18-06 / #1818).
 *
 * A caller-owned children recipe's claim body runs in the CALLER module's scope
 * but walks the CHILD module's DOM range. The child module therefore hands its
 * live claim cursor object to that recipe (see `claim-emission.ts`); the caller
 * module's recipe body accepts it (`emitClaimTimeRecipes`). This module owns the
 * one detection both sides read: which children recipes in a component are
 * passed to a CROSS-MODULE reference.
 */
import {
  type FunctionModelComponent,
  type FunctionModelComponentRef,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { EmitState } from './emission-state.ts';
import { push } from './emission-text.ts';
import { MOUNT_PROPS } from './emission-names.ts';
import type { ExternalComponentTarget } from './emission-context.ts';

/**
 * A18-06: the recipe ids of the `props.children` recipes this component passes
 * to a CROSS-MODULE component reference. Those recipes' claim bodies run in THIS
 * module's scope but walk a DIFFERENT module's DOM range, so they cannot read
 * this module's claim cursor: they accept the caller's live cursor object as an
 * explicit argument and seed their own module cursor with it for the walk. The
 * module-local children recipes keep the shipped shared-cursor shape (their
 * caller is this module itself).
 */
export function crossModuleChildrenRecipeIds(
  component: FunctionModelComponent,
  components: ReadonlyMap<string, FunctionModelComponent>,
  externalComponents: ReadonlyMap<string, ExternalComponentTarget> | undefined,
): Set<string> {
  const crossesBoundary = (
    owner: FunctionModelComponent,
    ref: FunctionModelComponentRef,
    visited: Set<FunctionModelComponent>,
  ): boolean => {
    if (externalComponents?.get(ref.name) !== undefined) return true;
    const child = components.get(ref.name);
    if (child === undefined || visited.has(child)) return false;
    visited.add(child);
    let crosses = false;
    walkReferences(child.roots, (forwarded) => {
      if (forwarded.forwardsChildren && crossesBoundary(child, forwarded, visited)) crosses = true;
    });
    return crosses;
  };
  const ids = new Set<string>();
  walkReferences(component.roots, (ref) => {
    if (ref.childrenRecipeId !== null && crossesBoundary(component, ref, new Set())) {
      ids.add(ref.childrenRecipeId);
    }
  });
  return ids;
}

function walkReferences(
  nodes: readonly FunctionModelNode[],
  visit: (ref: FunctionModelComponentRef) => void,
): void {
  for (const node of nodes) {
    if (node.kind === 'component-ref') visit(node);
    else if (node.kind === 'element' || node.kind === 'fragment')
      walkReferences(node.children, visit);
    else if (node.kind === 'condition') {
      walkReferences(node.consequent, visit);
      if (node.alternate !== null) walkReferences(node.alternate, visit);
    } else if (node.kind === 'list') walkReferences(node.template, visit);
  }
}

/** Mount and claim read the same caller-owned recipe before projecting children. */
export function emitChildrenRecipeGuard(state: EmitState, componentName: string): void {
  const recipe = state.childrenRecipeVar;
  if (recipe === null) return;
  push(state, `const ${recipe} = ${MOUNT_PROPS}.children;`);
  push(
    state,
    `if (${recipe} == null || typeof ${recipe} !== "object" || typeof ${recipe}.mount !== "function" || ${recipe}.definitionOwner == null) throw new ${state.helpers.global('Error')}("OEIR_LEAF_MISSING_CHILDREN: component '<${componentName}>' projects props.children but the mounted instance was given no children recipe");`,
  );
}
