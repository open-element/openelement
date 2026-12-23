/**
 * Claimability: which authored shapes the generated claim can adopt in place,
 * including the composition boundary (`16b-ER` conditions and `16b-CTX`
 * consumers) and the module-level shared-cursor decision.
 */

import type {
  FunctionModelAttribute,
  FunctionModelComponent,
  FunctionModelComponentRef,
  FunctionModelModule,
  FunctionModelNode,
  FunctionModelRecipe,
} from '../../semantic-core/function-frontend.ts';
import { type ExternalComponentTarget } from './emission-context.ts';
import {
  ADMITTED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
  CONSUMED_ATTRIBUTE_CHANNELS,
} from './attribute-channels.ts';
import { ATTRIBUTE_PATTERN, TAG_PATTERN } from './emission-names.ts';
import { isDirectoryRootComponent } from './structure-directory.ts';
import { componentProjectsChildren } from './structure-emission-view.ts';
import { type TextParserContext, textContextForChild } from './structure-text.ts';

export interface ClaimContext {
  readonly componentByName: ReadonlyMap<string, FunctionModelComponent>;
  /** Components currently being tested, so a reference cycle fails closed. */
  readonly stack: Set<string>;
  /**
   * Host-resolved cross-module targets, keyed by the authored JSX
   * tag. A module without this table keeps the pre-cross-module claimability
   * answer exactly (`undefined` ⇒ an unknown tag is not claimable).
   */
  readonly externalComponents?: ReadonlyMap<string, ExternalComponentTarget>;
}

/** A parameterless local component can receive a key, but no props or children. */
export function localComponentAcceptsReference(
  component: FunctionModelComponent,
  ref: FunctionModelComponentRef,
): boolean {
  return (
    component.propsParam !== null ||
    component.propsPattern !== undefined ||
    (ref.childrenRecipeId === null &&
      !ref.forwardsChildren &&
      ref.spreadProps === undefined &&
      ref.props.every((prop) => prop.name === 'key'))
  );
}

/** Children recipes would need a definition owner per entry, not the caller's shared table. */
export function listComponentRefAdmitted(node: FunctionModelComponentRef): boolean {
  return node.childrenRecipeId === null && !node.forwardsChildren;
}

export function recipeMap(component: FunctionModelComponent): Map<string, FunctionModelRecipe> {
  return new Map(component.recipes.map((recipe) => [recipe.id, recipe] as const));
}

export function declaredRecipeIdSet(
  component: FunctionModelComponent,
  names?: Set<string>,
): Set<string> {
  const ids = new Set<string>();
  for (const resource of component.resources) {
    if (resource.recipeId === null) continue;
    ids.add(resource.recipeId);
    names?.add(resource.name);
  }
  return ids;
}

function componentOwnsReactiveResources(component: FunctionModelComponent): boolean {
  return component.resources.some(
    (resource) => resource.kind === 'signal' || resource.kind === 'computed',
  );
}

function attributesClaimable(attributes: readonly FunctionModelAttribute[]): boolean {
  for (const attribute of attributes) {
    if (attribute.kind === 'static') {
      if (!ATTRIBUTE_PATTERN.test(attribute.name)) return false;
      continue;
    }
    if (CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) continue;
    // Client-only channels install nothing structural; they are attached in
    // claim phase 2 after the walk verifies, so the shape stays claimable.
    if (CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel)) continue;
    // A property channel does NOT force mount-only any more (F16): the SSR
    // producer renders it as an attribute (see `emitSsrDynamicAttribute`), and
    // the claim path writes the property only after the walk verified the shape,
    // which is exactly the "don't clobber user input" ordering this comment used
    // to defer to an unbuilt slice.
    if (!ADMITTED_ATTRIBUTE_CHANNELS.has(attribute.channel)) return false;
  }
  return true;
}

/**
 * M07a static leaf, plus M07-1 composition that can adopt an existing sibling
 * list in author order, plus M08-2 condition branches whose nodes were already
 * claimable before the condition itself (text, dynamic-text pairs, attributes),
 * plus `16b-ER` nested conditions inside a condition branch.
 *
 * The `chunk` flag is the composition boundary. A direct condition arm may
 * adopt a passive local leaf using its existing parent cursor. List entries
 * own their direct child ranges and refresh child props on reuse. Projections
 * inside those entries keep their own admission boundary. `16b-ER`
 * (early-return guards) lets a CONDITION and a LIST live in a
 * condition branch: a guard chain lowers to nested conditions and a populated
 * guard branch renders its own rows, so refusing them would drop the whole
 * component to mount-only (no SSR producer, no claim parity).
 *
 * The `context` parameter is the parser context the emitted nodes land in.
 * Conditions write two comments, so a condition under RCDATA/rawtext/template/
 * noscript/foreign/foster/select ancestry is not claimable; the same rule
 * crosses a component reference. This is a claimability decision, never a
 * silent marker emitted inside a context that would not parse it.
 */
export type ClaimChunk = 'none' | 'condition' | 'condition-leaf' | 'list';
export function nodeClaimable(
  node: FunctionModelNode,
  component: FunctionModelComponent,
  ctx: ClaimContext,
  chunk: ClaimChunk = 'none',
  context: TextParserContext = { kind: 'flow' },
): boolean {
  switch (node.kind) {
    case 'text':
    case 'dynamic-text':
      return true;
    case 'fragment':
      return node.children.every((child) => nodeClaimable(child, component, ctx, chunk, context));
    case 'element': {
      if (!TAG_PATTERN.test(node.tag)) return false;
      if (!attributesClaimable(node.attributes)) return false;
      const childContext = textContextForChild(context, node.tag);
      return node.children.every((child) =>
        nodeClaimable(child, component, ctx, chunk, childContext),
      );
    }
    case 'condition': {
      // The condition markers are comments. A restricted parser context turns
      // them into literal text (or moves them outside `.childNodes`), so the
      // shape stays mount-only rather than emitting an unreadable wire.
      if (context.kind !== 'flow') return false;
      const branches = [node.consequent, ...(node.alternate === null ? [] : [node.alternate])];
      return branches.every((branch) =>
        branch.every((child) =>
          nodeClaimable(
            child,
            component,
            ctx,
            chunk === 'list'
              ? 'list'
              : (node.componentCase !== undefined ||
                    node.guardSelection?.registryLookup === true) &&
                  child.kind === 'component-ref'
                ? 'none'
                : child.kind === 'component-ref'
                  ? 'condition-leaf'
                  : 'condition',
            context,
          ),
        ),
      );
    }
    case 'list': {
      // A row group keeps comments and direct tr children in source order.
      // Other restricted contexts can relocate or expose the list markers.
      const rows =
        context.kind === 'foster' &&
        context.tag === 'tbody' &&
        node.template.every((child) => child.kind === 'element' && child.tag === 'tr');
      // A flat option list retains its entry comments inside select or optgroup.
      const options =
        context.kind === 'select' &&
        context.tag !== 'option' &&
        node.template.every((child) => child.kind === 'element' && child.tag === 'option');
      if (context.kind !== 'flow' && !rows && !options) return false;
      return node.template.every((child) => nodeClaimable(child, component, ctx, 'list', context));
    }
    case 'insertion-site': {
      if (chunk !== 'none') return false;
      if (!declaredRecipeIdSet(component).has(node.recipeId)) return false;
      const recipe = recipeMap(component).get(node.recipeId);
      if (recipe === undefined) return false;
      // No real browser/consumer proof and no SSR producer for a reusable-JSX
      // body yet, so a list inside that body stays mount-only rather than
      // widening the claim surface on paper. Lift this once the consumer test
      // exists.
      if (treeHasList([recipe.target])) return false;
      return nodeClaimable(recipe.target, component, ctx, 'none', context);
    }
    case 'children-projection':
      return chunk === 'none';
    case 'component-ref': {
      const target = ctx.componentByName.get(node.name);
      if (chunk === 'condition-leaf') {
        if (
          target === undefined ||
          target.propsPattern !== undefined ||
          target.resources.length > 0 ||
          target.lifecycle.length > 0 ||
          target.contextProviders.length > 0 ||
          treeHasComposition(target.roots) ||
          node.childrenRecipeId !== null ||
          node.spreadProps !== undefined ||
          node.forwardsChildren !== undefined
        )
          return false;
      } else if (chunk !== 'none' && !(chunk === 'list' && listComponentRefAdmitted(node))) {
        return false;
      }
      if (node.props.some((prop) => prop.name === 'children')) return false;
      const props = node.props.filter((prop) => prop.name !== 'key');
      if (!attributesClaimable(props)) return false;
      if (target === undefined) {
        // B2/A18-06: claimable on the module-local reference's terms; JSX
        // children are the caller-owned recipe, so they must be claimable too.
        const external = ctx.externalComponents?.get(node.name);
        if (external === undefined) return false;
        if (node.childrenRecipeId === null) return true;
        const recipe = recipeMap(component).get(node.childrenRecipeId);
        if (recipe === undefined) return false;
        return nodeClaimable(recipe.target, component, ctx, 'none', context);
      }
      if (!localComponentAcceptsReference(target, node)) return false;
      if (componentOwnsReactiveResources(target)) return false;
      // The directory parent would be the shared sibling list, which the
      // consumer rejects unless it is exactly one directory. Not this slice.
      if (isDirectoryRootComponent(target)) return false;
      if (!componentClaimable(target, ctx, context)) return false;
      if (node.childrenRecipeId !== null) {
        const recipe = recipeMap(component).get(node.childrenRecipeId);
        if (recipe === undefined) return false;
        return nodeClaimable(recipe.target, component, ctx, 'none', context);
      }
      if (componentProjectsChildren(target) && !node.forwardsChildren) return false;
      return true;
    }
    default:
      return false;
  }
}

export function componentClaimable(
  component: FunctionModelComponent,
  ctx: ClaimContext,
  context: TextParserContext = { kind: 'flow' },
): boolean {
  if (ctx.stack.has(component.name)) return false;
  // `16b-CTX` — a component that READS a context consumer is CLAIMABLE, because
  // the producer resolves the same value at render time the client will resolve
  // on connect: both call the ONE engine (`CompiledContextService`), one in
  // render mode and one in connection mode, from the same provider tree. There
  // is therefore no divergence to avoid and no reason to force a mount: the
  // server bytes carry the PROVIDED value and `<Name>__claim` adopts them with
  // the existing static-seed discipline (an equal value writes nothing).
  ctx.stack.add(component.name);
  try {
    return component.roots.every((node) => nodeClaimable(node, component, ctx, 'none', context));
  } finally {
    ctx.stack.delete(component.name);
  }
}

export function treeHasComposition(nodes: readonly FunctionModelNode[]): boolean {
  for (const node of nodes) {
    switch (node.kind) {
      case 'insertion-site':
      case 'children-projection':
      case 'component-ref':
        return true;
      case 'element':
      case 'fragment':
        if (treeHasComposition(node.children)) return true;
        break;
      case 'condition':
        if (treeHasComposition(node.consequent)) return true;
        if (node.alternate !== null && treeHasComposition(node.alternate)) return true;
        break;
      case 'list':
        if (treeHasComposition(node.template)) return true;
        break;
      default:
        break;
    }
  }
  return false;
}

/**
 * `true` when the node tree contains a list at any depth. Used to keep a list
 * inside a reusable-JSX recipe body out of the claim/SSR surface until that
 * composition has a real consumer test of its own.
 */
function treeHasList(nodes: readonly FunctionModelNode[]): boolean {
  for (const node of nodes) {
    switch (node.kind) {
      case 'list':
        return true;
      case 'element':
      case 'fragment':
        if (treeHasList(node.children)) return true;
        break;
      case 'condition':
        if (treeHasList(node.consequent)) return true;
        if (node.alternate !== null && treeHasList(node.alternate)) return true;
        break;
      default:
        break;
    }
  }
  return false;
}

export function moduleUsesSharedClaimCursor(
  module: FunctionModelModule,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  externalComponents?: ReadonlyMap<string, ExternalComponentTarget>,
): boolean {
  const ctx: ClaimContext = {
    componentByName,
    stack: new Set(),
    ...(externalComponents === undefined ? {} : { externalComponents }),
  };
  return module.components.some(
    (component) => componentClaimable(component, ctx) && treeHasComposition(component.roots),
  );
}
