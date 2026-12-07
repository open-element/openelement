/**
 * The structural views the emitters share: referenced recipes, text-run
 * normalization, dynamic-text ordinals and the light-root slot anchors.
 *
 * Split out of `structure.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import {
  type FunctionModelComponent,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import { type EmitState, diag } from './emission.ts';

/**
 * Collect the recipe ids referenced by at least one insertion site reachable
 * from the component roots (M06b1a-2). Delivery is transitive: a site inside a
 * recipe body keeps the referenced recipe alive, while a direct declaration no
 * admitted site reaches is not emitted at all.
 */
export function referencedRecipeIds(component: FunctionModelComponent): Set<string> {
  const byId = new Map(component.recipes.map((recipe) => [recipe.id, recipe] as const));
  const referenced = new Set<string>();
  const pending: string[] = [];
  const collect = (nodes: readonly FunctionModelNode[]): void => {
    for (const node of nodes) {
      switch (node.kind) {
        case 'insertion-site':
          if (!referenced.has(node.recipeId)) {
            referenced.add(node.recipeId);
            pending.push(node.recipeId);
          }
          break;
        case 'component-ref':
          // A component reference with JSX children passes its children recipe
          // as `props.children` (M06b2a): it must be emitted wherever the ref is.
          if (node.childrenRecipeId !== null && !referenced.has(node.childrenRecipeId)) {
            referenced.add(node.childrenRecipeId);
            pending.push(node.childrenRecipeId);
          }
          break;
        case 'element':
        case 'fragment':
          collect(node.children);
          break;
        case 'condition':
          collect(node.consequent);
          if (node.alternate !== null) collect(node.alternate);
          break;
        case 'list':
          collect(node.template);
          break;
        default:
          break;
      }
    }
  };
  collect(component.roots);
  while (pending.length > 0) {
    const recipe = byId.get(pending.pop()!);
    if (recipe !== undefined) collect([recipe.target]);
  }
  return referenced;
}

/**
 * Does this component's mount project `props.children`? Only roots (and their
 * condition/list builders) count: a projection inside a reusable recipe body is
 * refused (`recipeDepth`), so the mount-level read is needed exactly when a
 * projection is reachable from the roots (M06b2a).
 */
export function componentProjectsChildren(component: FunctionModelComponent): boolean {
  const walk = (nodes: readonly FunctionModelNode[]): boolean => {
    for (const node of nodes) {
      switch (node.kind) {
        case 'children-projection':
          return true;
        case 'component-ref':
          if (node.forwardsChildren) return true;
          break;
        case 'element':
        case 'fragment':
          if (walk(node.children)) return true;
          break;
        case 'condition':
          if (walk(node.consequent)) return true;
          if (node.alternate !== null && walk(node.alternate)) return true;
          break;
        case 'list':
          if (walk(node.template)) return true;
          break;
        default:
          break;
      }
    }
    return false;
  };
  return walk(component.roots);
}

/**
 * M08 static text-run normalization. Fragments have no DOM identity, so they
 * are flattened first; then each maximal run of adjacent `text` nodes becomes
 * one shallow copy with the concatenated value and the first node's span. Only
 * static text is merged: dynamic text is a slot identity and a pair boundary,
 * never part of a run.
 *
 * The rule is a view, not an IR mutation: callers receive a new list and the
 * model stays authored. It is idempotent, so a surface may normalize again
 * without changing the result.
 */
export function normalizeTextRuns(nodes: readonly FunctionModelNode[]): FunctionModelNode[] {
  const flat: FunctionModelNode[] = [];
  const append = (list: readonly FunctionModelNode[]): void => {
    for (const node of list) {
      if (node.kind === 'fragment') {
        append(node.children);
        continue;
      }
      if (node.kind === 'text') {
        const previous = flat[flat.length - 1];
        if (previous !== undefined && previous.kind === 'text') {
          flat[flat.length - 1] = {
            kind: 'text',
            value: previous.value + node.value,
            span: previous.span,
          };
          continue;
        }
      }
      flat.push(node);
    }
  };
  append(nodes);
  return flat;
}

/** The child-list view a claimable chunk uses; pure-mount chunks stay authored. */
export function emissionNodes(
  state: EmitState,
  nodes: readonly FunctionModelNode[],
): readonly FunctionModelNode[] {
  return state.emitTextBoundaries ? normalizeTextRuns(nodes) : nodes;
}

/**
 * Chunk-local pre-order ordinals for dynamic text slots. The walk descends
 * through elements and fragments only: a component reference, insertion site,
 * children projection, condition or list starts/owns another chunk and does not
 * consume an ordinal in this one. Mount, claim and SSR call the same helper, so
 * they agree on the sequence without sharing emission-order state.
 */
export function textSlotOrdinals(
  nodes: readonly FunctionModelNode[],
): ReadonlyMap<FunctionModelNode, number> {
  const ordinals = new Map<FunctionModelNode, number>();
  let next = 0;
  const visit = (list: readonly FunctionModelNode[]): void => {
    for (const node of list) {
      if (node.kind === 'dynamic-text') {
        ordinals.set(node, next);
        next += 1;
        continue;
      }
      if (node.kind === 'element' || node.kind === 'fragment') visit(node.children);
    }
  };
  visit(nodes);
  return ordinals;
}

/** The slot ordinal for one node, or an internal diagnostic when unmapped. */
export function textOrdinal(state: EmitState, node: FunctionModelNode): number | null {
  const ordinal = state.textOrdinals.get(node);
  if (ordinal === undefined) {
    diag(
      state,
      'OEIR_LEAF_TEXT_BOUNDARY_UNMAPPED',
      'internal: dynamic text has no chunk-local ordinal; refusing to guess a marker',
      node.span,
    );
    return null;
  }
  return ordinal;
}

/**
 * Pre-order ordinals for every `<slot>` an SSR producer emits from `nodes`,
 * descending into condition branches and list templates.
 *
 * This is the SSR view, not the mount/claim chunk view: the SSR producers INLINE
 * both node kinds into the SAME function, so their slots share one ordinal
 * sequence. A reusable-JSX body is emitted as its own render function and is
 * therefore not part of this map (it gets none — see `emitSsrRecipeHelpers`).
 */
export type SlotAnchors = ReadonlyMap<FunctionModelNode, number>;

export function ssrSlotAnchorOrdinals(nodes: readonly FunctionModelNode[]): SlotAnchors {
  const ordinals = new Map<FunctionModelNode, number>();
  let next = 0;
  const visit = (list: readonly FunctionModelNode[]): void => {
    for (const node of list) {
      if (node.kind === 'element') {
        if (node.tag === 'slot') {
          ordinals.set(node, next);
          next += 1;
        }
        visit(node.children);
        continue;
      }
      if (node.kind === 'fragment') visit(node.children);
      else if (node.kind === 'condition') {
        visit(node.consequent);
        if (node.alternate !== null) visit(node.alternate);
      } else if (node.kind === 'list') visit(node.template);
    }
  };
  visit(nodes);
  return ordinals;
}

/**
 * Walk the whole component once, before emission, to answer the two questions
 * the per-chunk maps cannot answer:
 *
 * - does this light root contain a `<slot>` at all? (none → emit nothing)
 * - does every `<slot>` declare a STATIC `name`? The anchor carries the name in
 *   its marker text so the serializer needs no second lookup, and a `name={…}`
 *   binding has no compile-time value to carry — the module is refused rather
 *   than baking a guess that would point a projection at a slot the producer
 *   never named.
 *
 * A shadow root's children are distributed by the platform (`<slot>` in the
 * shadow tree plus light DOM after the template), and a hostless leaf module is
 * not a host at all, so both answers are "emit nothing" and keep their
 * pre-slice bytes.
 */
export function lightSlotAnchorsEnabled(state: EmitState, lightRoot: boolean): boolean {
  if (!lightRoot) return false;
  let found = false;
  let refused = false;
  const visit = (list: readonly FunctionModelNode[]): void => {
    for (const node of list) {
      if (node.kind === 'element') {
        if (node.tag === 'slot') {
          found = true;
          if (slotNameOf(node) === null) {
            refused = true;
            diag(
              state,
              'OEIR_LEAF_UNSUPPORTED_SLOT_NAME',
              'a light-root <slot> must declare a static name: the slot anchor carries the name ' +
                'in its marker text so the serializer needs no second lookup, and a dynamic ' +
                'name={…} binding has no compile-time value to carry',
              node.span,
            );
          }
        }
        visit(node.children);
        continue;
      }
      if (node.kind === 'fragment') visit(node.children);
      else if (node.kind === 'condition') {
        visit(node.consequent);
        if (node.alternate !== null) visit(node.alternate);
      } else if (node.kind === 'list') visit(node.template);
    }
  };
  visit(state.component.roots);
  return found && !refused;
}

/**
 * The slot name one `<slot>` element declares, read the way the element lane's
 * `slotNameOf` reads it: the static `name` attribute's value, `''` (the default
 * slot) when there is none. `null` is the "no compile-time name" case — a
 * dynamic `name={…}` — which the anchor cannot carry.
 */
export function slotNameOf(node: FunctionModelNode): string | null {
  if (node.kind !== 'element') return null;
  let name = '';
  for (const attribute of node.attributes) {
    if (attribute.name !== 'name') continue;
    if (attribute.kind !== 'static') return null;
    name = attribute.value;
  }
  return name;
}
