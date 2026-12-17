/** Emit reusable JSX recipes, insertion sites, children projections and static directories. */
import { appendSinkToArray, type SinkEntry } from './mount-sink.ts';

import {
  type FunctionModelNode,
  type FunctionModelRecipe,
  type FunctionModelInsertionSite,
  type FunctionModelChildrenProjection,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type EmitState } from './emission-state.ts';
import { push, nextName, diag } from './emission-text.ts';
import { MOUNT_SCOPE } from './emission-names.ts';
import { type ElementContext, namespaceCode } from './structure-directory.ts';
import {
  textSlotOrdinals,
  referencedRecipeIds,
  normalizeTextRuns,
} from './structure-emission-view.ts';
import { assertTextBoundaryContext } from './structure-text.ts';
import { emitNode } from './mount-dispatch.ts';

// A reusable JSX declaration has no insertion parent. Only recipes reachable
// under SVG need a factory, so each insertion can bind its own namespace.
function contextual(state: EmitState, id: string): boolean {
  return (
    state.declaredRecipeIds.has(id) &&
    state.emission.inheritedNamespace.has(`r:${state.component.name}:${id}`)
  );
}

export function emitRecipeHeader(
  state: EmitState,
  file: string,
  recipe: FunctionModelRecipe,
  variable: string,
): ElementContext {
  const factory = contextual(state, recipe.id) ? '(__oe_recipeNs) => ' : '';
  push(state, `const ${variable} = ${factory}${state.helpers.use('createRecipe')}({`, recipe.span);
  state.indent += 1;
  push(state, `definitionOwner: ${MOUNT_SCOPE},`);
  push(
    state,
    `source: ${JSON.stringify(`${file}#${state.component.name}:${recipe.id.replace(/^#/, '')}`)},`,
  );
  return factory ? 'recipe' : 'html';
}

export function insertedRecipe(
  state: EmitState,
  id: string,
  variable: string,
  context: ElementContext,
): string {
  return contextual(state, id) ? `${variable}(${namespaceCode(context, state.hostVar)})` : variable;
}

/** One recipe's generated names plus its model entry. */
interface PlannedRecipe {
  readonly recipe: FunctionModelRecipe;
  readonly recipeVar: string;
  readonly scopeVar: string;
  readonly nodesVar: string;
}

/**
 * Emit one `createRecipe` per referenced reusable JSX value (M06b1a-2).
 *
 * The mount body stays inline in the component chunk with its own recipe scope:
 * lowered expressions keep their A2 segments/placements (the per-chunk line
 * rebase is unchanged) and refresh subscriptions bind on the recipe instance.
 * Recipe variables are published before any body is emitted so an insertion
 * site inside another recipe body can reference any referenced recipe; the
 * recipe graph is acyclic (`analyzeMountGraph` refuses cycles before emission).
 */
export function emitRecipes(
  state: EmitState,
  file: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  const referenced = referencedRecipeIds(state.component);
  if (referenced.size === 0) return;
  const plans: PlannedRecipe[] = [];
  for (const recipe of state.component.recipes) {
    if (!referenced.has(recipe.id)) continue;
    const plan: PlannedRecipe = {
      recipe,
      recipeVar: nextName(state, 'recipe'),
      scopeVar: nextName(state, 'recipeScope'),
      nodesVar: nextName(state, 'recipeNodes'),
    };
    state.recipeVars.set(recipe.id, plan.recipeVar);
    plans.push(plan);
  }
  // One createRecipe per value, in model (authored declaration) order.
  for (const plan of plans) {
    const { recipe } = plan;
    const outerOrdinals = state.textOrdinals;
    const preparedTarget = normalizeTextRuns([recipe.target]);
    state.textOrdinals = textSlotOrdinals(preparedTarget);
    if (state.emitTextBoundaries && !assertTextBoundaryContext(state, preparedTarget)) {
      state.textOrdinals = outerOrdinals;
      return;
    }
    const context = emitRecipeHeader(state, file, recipe, plan.recipeVar);
    push(state, `mount(${plan.scopeVar}) {`, recipe.span);
    state.indent += 1;
    push(state, `const ${plan.nodesVar} = [];`);
    const outerScope = state.scopeVar;
    state.scopeVar = plan.scopeVar;
    state.recipeDepth += 1;
    const sink: SinkEntry[] = [];
    emitNode(state, recipe.target, sink, records, context);
    appendSinkToArray(state, sink, plan.nodesVar);
    state.recipeDepth -= 1;
    state.scopeVar = outerScope;
    push(state, `return ${plan.nodesVar};`);
    state.indent -= 1;
    push(state, '},');
    state.indent -= 1;
    push(state, '});');
    state.textOrdinals = outerOrdinals;
  }
}

/**
 * Emit one insertion site (M06b1a-2): a temporary `DocumentFragment` target,
 * one M04 `insertRecipe` projection on the current builder scope, and a sink
 * entry spreading the projection's `nodes` into the enclosing sink in authored
 * order. The fragment is only the insertion target: M04 registers a
 * parentNode-based `removeNodes(nodes)` range cleanup, so moving the nodes into
 * their final parent keeps the default-dispose-keeps-DOM / `dispose(true)`
 * region contract.
 */
export function emitInsertionSite(
  state: EmitState,
  node: FunctionModelInsertionSite,
  sink: SinkEntry[],
  context: ElementContext,
): void {
  if (!state.declaredRecipeIds.has(node.recipeId)) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_RECIPE',
      `insertion site '${node.recipeId}' does not target a direct component-local JSX initializer; only those values are reusable recipes in this slice`,
      node.span,
    );
    return;
  }
  const recipeVar = state.recipeVars.get(node.recipeId);
  if (recipeVar === undefined) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `insertion site '${node.recipeId}' has no emitted recipe (the value is not reachable from any admitted root)`,
      node.span,
    );
    return;
  }
  const recipe = insertedRecipe(state, node.recipeId, recipeVar, context);
  const fragmentVar = nextName(state, 'insertTarget');
  const projectionVar = nextName(state, 'projection');
  push(
    state,
    `const ${fragmentVar} = ${state.helpers.global('document')}.createDocumentFragment();`,
    node.span,
  );
  push(
    state,
    `const ${projectionVar} = ${state.helpers.use('insertRecipe')}(${state.scopeVar}, ${recipe}, ${fragmentVar});`,
    node.span,
  );
  sink.push({ kind: 'projection', name: projectionVar });
}

/**
 * Emit one `{props.children}` projection (M06b2a, JSX value model §4.4): the
 * mount's single `__oe_props.children` recipe inserted through the SAME
 * `DocumentFragment` + `insertRecipe` mechanism as an insertion site, on the
 * current builder scope (a live descendant of the defining owner, so the M04
 * projection lineage admits). Every site is an independent projection — two
 * sites against one recipe variable are two owners, two instances, two
 * cleanups. Refresh of dynamic children content belongs to the children
 * recipe body's own subscriptions; nothing here re-reads the child props.
 */
export function emitChildrenProjection(
  state: EmitState,
  node: FunctionModelChildrenProjection,
  sink: SinkEntry[],
): void {
  if (state.recipeDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_NODE',
      `children projection inside a reusable JSX value body is outside the M06b2a slice: the projection would need the recipe instance scope, which exists only at insertion time`,
      node.span,
    );
    return;
  }
  const recipe = state.childrenRecipeVar;
  if (recipe === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_CHILDREN',
      'children projection has no mount-level `props.children` recipe read (internal model mismatch)',
      node.span,
    );
    return;
  }
  const fragmentVar = nextName(state, 'childrenTarget');
  const projectionVar = nextName(state, 'childrenProjection');
  push(
    state,
    `const ${fragmentVar} = ${state.helpers.global('document')}.createDocumentFragment();`,
    node.span,
  );
  push(
    state,
    `const ${projectionVar} = ${state.helpers.use('insertRecipe')}(${state.scopeVar}, ${recipe}, ${fragmentVar});`,
    node.span,
  );
  sink.push({ kind: 'projection', name: projectionVar });
}

function appendGeneratedNode(
  state: EmitState,
  target: { readonly kind: 'element' | 'array'; readonly name: string },
  nodeName: string,
): void {
  if (target.kind === 'element') push(state, `${target.name}.appendChild(${nodeName});`);
  else push(state, `${target.name}.push(${nodeName});`);
}

/**
 * Mount one pure static directory. Interiors are emitted with directories
 * suppressed, so a range does not contain another range. Called only when
 * this component emits a claim function.
 */
export function emitMountedDirectory(
  state: EmitState,
  ranges: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  target: { readonly kind: 'element' | 'array'; readonly name: string },
): void {
  ranges.forEach((range, ordinal) => {
    const span = range.span;
    const start = nextName(state, 'mark');
    push(
      state,
      `const ${start} = ${state.helpers.use('emitComment')}(${state.helpers.use('rangeMarker')}(${ordinal}));`,
      span,
    );
    appendGeneratedNode(state, target, start);
    const sink: SinkEntry[] = [];
    emitNode(state, range, sink, records, 'restricted-html');
    for (const entry of sink) {
      if (entry.kind === 'node') appendGeneratedNode(state, target, entry.name);
    }
    const end = nextName(state, 'mark');
    push(
      state,
      `const ${end} = ${state.helpers.use('emitComment')}(${state.helpers.use('rangeMarker')}(${ordinal}, true));`,
      span,
    );
    appendGeneratedNode(state, target, end);
  });
}
