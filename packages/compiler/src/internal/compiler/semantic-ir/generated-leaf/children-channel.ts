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
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import { externalComponentOf } from './emission.ts';

/**
 * A18-06: the recipe ids of the `props.children` recipes this component passes
 * to a CROSS-MODULE component reference. Those recipes' claim bodies run in THIS
 * module's scope but walk a DIFFERENT module's DOM range, so they cannot read
 * this module's claim cursor: they accept the caller's live cursor object as an
 * explicit argument and seed their own module cursor with it for the walk. The
 * module-local children recipes keep the shipped shared-cursor shape (their
 * caller is this module itself).
 */
export function crossModuleChildrenRecipeIds(component: FunctionModelComponent): Set<string> {
  const ids = new Set<string>();
  const walk = (nodes: readonly FunctionModelNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'component-ref') {
        if (
          node.childrenRecipeId !== null &&
          externalComponentOf(component, node.name) !== undefined
        ) {
          ids.add(node.childrenRecipeId);
        }
        continue;
      }
      if (node.kind === 'element' || node.kind === 'fragment') {
        walk(node.children);
        continue;
      }
      if (node.kind === 'condition') {
        walk(node.consequent);
        if (node.alternate !== null) walk(node.alternate);
        continue;
      }
      if (node.kind === 'list') walk(node.template);
    }
  };
  walk(component.roots);
  return ids;
}
