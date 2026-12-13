/**
 * `16b-CTX` emission: the provider registrations and owner-scope declarations
 * for the client setup factories and the server producers.
 *
 * Split out of `instance-emission.ts` (Alpha18 wave 5) as a verbatim move; the
 * entry re-exports this module's surface unchanged.
 */

import type {
  FunctionModelComponent,
  FunctionModelContextProvider,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type EmitState,
  MOUNT_HOST,
  declareReads,
  push,
  pushParts,
  recordFor,
} from './emission.ts';
import {
  CONTEXT_SCOPE_PROPERTY,
  GENERATED_CONTEXT_SCOPE_RECORD,
  SSR_CONTEXT_PARAM,
} from './instance-records.ts';
import { recipeMap } from './structure.ts';

/**
 * `16b-CTX` — emit this component's provider registrations into a retained setup
 * factory.
 *
 * Each admitted `provideContext(token, () => value)` becomes ONE registration on
 * this component's OWNER scope. The owner expression is the channel itself for a
 * generated element ROOT (so a root provider covers every depth-1 child) and
 * `host.<channel>.owner()` for a nested hostless component (so siblings are
 * isolated from each other while both still see the element's ancestors). The
 * thunk is emitted verbatim: the VALUE is re-read on connect and after every
 * declared-property commit — the lane's one change channel — instead of being
 * snapshotted here.
 *
 * `nested` is the placement fact, decided by the same rule that carries the
 * lifecycle hooks (root setup vs retained depth-1 child setup).
 */
export function emitContextProviders(
  state: EmitState,
  providers: readonly FunctionModelContextProvider[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  for (const provider of providers) {
    const token = recordFor(state, provider.token, records);
    const value = recordFor(state, provider.value, records);
    if (token === null || value === null) continue;
    if (!declareReads(state, token)) continue;
    if (!declareReads(state, value)) continue;
    pushParts(
      state,
      [
        `${GENERATED_CONTEXT_SCOPE_RECORD}.provider((`,
        { record: token },
        '), (',
        { record: value },
        '));',
      ],
      provider.span,
    );
  }
}

/**
 * `16b-CTX` — emit the component's owner-scope declaration into a retained setup
 * factory.
 *
 * The ROOT owns the element anchor. Every other component is a hostless owner,
 * so its scope is `anchor.owner()` — a child of the anchor. Two sibling hostless
 * children therefore get two distinct scopes and cannot see each other's
 * providers. Each child still inherits from the nearest owning component,
 * including a hostless owner, and can resolve the element's ancestors.
 *
 * The declaration is emitted only for a component that uses a context intrinsic,
 * so every other component's bytes are unchanged.
 */
export function emitContextScopeDeclaration(
  state: EmitState,
  component: FunctionModelComponent,
  nested: boolean,
): void {
  if (!componentUsesContextIntrinsic(component)) return;
  const channel = `${MOUNT_HOST}.${CONTEXT_SCOPE_PROPERTY}`;
  const expression = nested ? `${channel}.owner()` : channel;
  push(state, `const ${GENERATED_CONTEXT_SCOPE_RECORD} = ${expression};`, component.span);
}

/** Does one component itself use `provideContext` or `useContext`? */
export function componentUsesContextIntrinsic(component: FunctionModelComponent): boolean {
  return (
    component.contextProviders.length > 0 ||
    component.resources.some((resource) => resource.kind === 'context')
  );
}

/**
 * `16b-CTX` SERVER side — declare this producer call's owner scope.
 *
 * The scope arrives as a PARAMETER (`__oe_ssrContext`) when an enclosing
 * component reference supplies one, and is created fresh otherwise:
 *
 * - a MODULE ROOT producer (called by the host wrapper or the light serializer
 *   with no scope) creates the render's anchor — one per producer call, so two
 *   concurrent renders are independent and no request value lives in module
 *   state;
 * - a NESTED producer joins the caller as `anchor.owner()`, which is the exact
 *   server image of the client's depth-1 hostless owner: a child provider is
 *   invisible to the caller's other children while the child still resolves the
 *   anchor's providers.
 *
 * The `undefined` guard keeps a hand-written or older caller working: a producer
 * invoked without a scope behaves as the root of its own render rather than
 * reading provider state that does not exist.
 */
export function emitSsrContextScope(state: EmitState): void {
  // ONE spelling for both owner shapes, because the parameter is supplied by
  // exactly one kind of caller — a component reference rendering this component
  // as its child. With no scope this producer IS a module root and creates the
  // render's anchor; with a scope it joins that anchor as `owner()`, the server
  // image of the client's depth-1 hostless owner.
  push(
    state,
    `const ${GENERATED_CONTEXT_SCOPE_RECORD} = ${SSR_CONTEXT_PARAM} === ${state.helpers.global('undefined')} ? ${state.helpers.use('createRenderContextScope')}() : ${SSR_CONTEXT_PARAM}.owner();`,
  );
}

/**
 * `16b-CTX` SERVER side — does this component's producer need a render scope at
 * all? True when the component itself uses a context intrinsic, or when it
 * renders a component reference whose own producer does (the scope must be
 * threaded down as an argument, never read from module state).
 *
 * A component that neither provides, consumes nor references a scope-using
 * child keeps its exact pre-`16b-CTX` producer bytes: no parameter, no import,
 * no declaration.
 */
export function componentNeedsSsrContextScope(
  component: FunctionModelComponent,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
): boolean {
  return ssrScopeNeed(component, componentByName, new Set());
}

function ssrScopeNeed(
  component: FunctionModelComponent,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  stack: Set<string>,
): boolean {
  if (componentUsesContextIntrinsic(component)) return true;
  if (stack.has(component.name)) return false;
  stack.add(component.name);
  try {
    return ssrScopeNeedInNodes(component.roots, component, componentByName, stack);
  } finally {
    stack.delete(component.name);
  }
}

function ssrScopeNeedInNodes(
  nodes: readonly FunctionModelNode[],
  component: FunctionModelComponent,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  stack: Set<string>,
): boolean {
  const recipes = recipeMap(component);
  const walk = (list: readonly FunctionModelNode[]): boolean => {
    for (const node of list) {
      if (node.kind === 'fragment' || node.kind === 'element') {
        if (walk(node.children)) return true;
        continue;
      }
      if (node.kind === 'condition') {
        if (walk(node.consequent)) return true;
        if (node.alternate !== null && walk(node.alternate)) return true;
        continue;
      }
      if (node.kind === 'list') {
        if (walk(node.template)) return true;
        continue;
      }
      if (node.kind === 'component-ref') {
        const target = componentByName.get(node.name);
        if (target !== undefined && ssrScopeNeed(target, componentByName, stack)) return true;
        if (node.childrenRecipeId !== null) {
          const recipe = recipes.get(node.childrenRecipeId);
          if (recipe !== undefined && walk([recipe.target])) return true;
        }
        continue;
      }
      if (node.kind === 'insertion-site') {
        const recipe = recipes.get(node.recipeId);
        if (recipe !== undefined && walk([recipe.target])) return true;
      }
    }
    return false;
  };
  return walk(nodes);
}
