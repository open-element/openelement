/**
 * Claim-time composition: component references, reusable-JSX insertions,
 * `{props.children}` projections, and the claim-time recipe table.
 *
 * Split from `claim-emission.ts` (Alpha18 L1). The mount-time recipe's
 * definition owner is the mount scope, which claim disposes before adoption, so
 * claim needs its own recipe objects: `emitClaimTimeRecipes` builds them and the
 * reference/insertion sites open independent projections with them.
 *
 * Re-enters the claim walk through its injected `ClaimNodeWalk` for a
 * component reference's props children (see `claim-walk-contract.ts`).
 */

import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type FunctionModelInsertionSite,
  type FunctionModelChildrenProjection,
  type FunctionModelComponentRef,
  type FunctionModelComponent,
} from '../../semantic-core/function-frontend.ts';
import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';
import { type EmitState } from './emission-state.ts';
import { type ExternalComponentTarget } from './emission-context.ts';
import { nextName, push, diag } from './emission-text.ts';
import { CLAIM_SUFFIX } from './emission-names.ts';
import { emitRecipeHeader, insertedRecipe } from './mount-recipe-emission.ts';
import { emitChildInstance } from './child-instance-lifecycle.ts';
import { crossModuleChildrenRecipeIds } from './children-channel.ts';
import {
  textSlotOrdinals,
  normalizeTextRuns,
  referencedRecipeIds,
} from './structure-emission-view.ts';
import { type ClaimContext, nodeClaimable } from './structure-claimability.ts';
import { type ElementContext } from './structure-directory.ts';
import { assertTextBoundaryContext } from './structure-text.ts';

import {
  CLAIM_ACTIVATION,
  claimError,
  emitClaimActivationCapture,
  emitClaimActivationDrain,
  emitClaimOwnerFinally,
  emitClaimQueueInit,
  emitPhase2Steps,
} from './claim-cursor.ts';
import { emitClaimHtmlNamespace } from './claim-node-write.ts';
import { type ClaimNodeWalk } from './claim-walk-contract.ts';

function emitClaimCollectedList(state: EmitState, listExpr: string, collect: boolean): void {
  if (!collect || state.claimAdoptedVar === null) return;
  const child = nextName(state, 'child');
  push(state, `for (const ${child} of ${listExpr}) ${state.claimAdoptedVar}.push(${child});`);
}

/**
 * One reusable-JSX insertion during claim. The recipe claim adopts its own
 * nodes from the active cursor; this call only opens an independent projection.
 */
export function emitClaimInsertion(
  state: EmitState,
  node: FunctionModelInsertionSite,
  parentExpr: string,
  collect: boolean,
  context: ElementContext,
): void {
  const recipeVar = state.recipeVars.get(node.recipeId);
  if (recipeVar === undefined) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `insertion site '${node.recipeId}' has no claim-time recipe`,
      node.span,
    );
    return;
  }
  const recipe = insertedRecipe(state, node.recipeId, recipeVar, context);
  const projection = nextName(state, 'projection');
  push(
    state,
    `const ${projection} = ${state.helpers.use('claimRecipe')}(${state.scopeVar}, ${recipe}, ${parentExpr});`,
    node.span,
  );
  emitClaimCollectedList(state, `${projection}.nodes`, collect);
}

/** One `{props.children}` site. The caller-supplied recipe owns the node shape. */
export function emitClaimChildrenProjection(
  state: EmitState,
  node: FunctionModelChildrenProjection,
  parentExpr: string,
  collect: boolean,
): void {
  const recipeVar = state.childrenRecipeVar;
  if (recipeVar === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_CHILDREN',
      'children projection has no claim-level `props.children` recipe read',
      node.span,
    );
    return;
  }
  const projection = nextName(state, 'childrenProjection');
  // A18-06: the caller-owned recipe's claim body walks THIS module's range, but
  // it lives in the caller's module scope, so it cannot read this module's claim
  // cursor. Hand it the live cursor OBJECT (not a copy): the caller's closure
  // seeds its own module cursor with it, advances it in place, and the object is
  // the same one this walk continues from — the adopted children keep the
  // server bytes' node identity and the child's following siblings still claim
  // at the right positions.
  push(
    state,
    `const ${projection} = ${state.helpers.use('claimRecipe')}(${state.scopeVar}, ${recipeVar}, ${parentExpr}${state.crossModuleChildren ? ', __oe_claimCursor' : ''});`,
    node.span,
  );
  emitClaimCollectedList(state, `${projection}.nodes`, collect);
}

/** A conditional branch owns an explicit cursor; nested local claims share it. */
function emitLocalClaimCall(
  state: EmitState,
  cursor: string,
  call: string,
  span: SourceSpan,
): void {
  if (state.claimCursorShared) {
    push(state, call, span);
    return;
  }
  const saved = nextName(state, 'componentCursor');
  push(state, `const ${saved} = __oe_claimCursor;`);
  push(state, `__oe_claimCursor = ${cursor};`);
  push(state, 'try {');
  state.indent += 1;
  push(state, call, span);
  state.indent -= 1;
  push(state, `} finally { __oe_claimCursor = ${saved}; }`);
}

/**
 * Claim one component reference in authored position. Mirrors the mount's
 * child scope and per-read props, but adopts existing nodes and rolls a
 * throwing claim back with `dispose(false)` so borrowed DOM stays.
 */
export function emitClaimComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  parentExpr: string,
  collect: boolean,
  cursor: string,
  phase2: Array<() => void>,
  context: ElementContext,
): void {
  const child = emitChildInstance(
    state,
    node,
    records,
    context,
    'claim',
    ({ hostVar, scopeVar, nodesVar }, props, alias) => {
      const args = `${scopeVar}, ${props}, ${hostVar}, ${parentExpr}`;
      if (alias === undefined) {
        emitLocalClaimCall(
          state,
          cursor,
          `${nodesVar} = ${node.name}${CLAIM_SUFFIX}(${args});`,
          node.span,
        );
        return;
      }
      // The imported entry owns a different module cursor. Pass the starting
      // node and resume at its explicit continuation (ABI v1).
      const result = nextName(state, 'childClaimResult');
      push(state, `const ${result} = ${alias}.claim(${args}, ${cursor}.node);`, node.span);
      push(state, `${nodesVar} = ${result}[0];`);
      push(state, `${cursor}.node = ${result}[1];`);
    },
  );
  if (!child) return;
  if (child.activate !== undefined) {
    const queue = child.retained ? phase2 : (state.claimEntry?.activate ?? phase2);
    queue.push(() => child.activate?.(child.scopeVar));
  }
  emitClaimCollectedList(state, child.nodesVar, collect);
}

/**
 * The claimability context for one component body. It takes the emission's
 * cross-module table from the caller (the body's `EmitState.emission`), so an
 * imported reference is claimable on the same terms a module-local one is and no
 * module-level registry is consulted.
 */
export function claimContextFor(
  component: FunctionModelComponent,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  externalComponents?: ReadonlyMap<string, ExternalComponentTarget>,
): ClaimContext {
  return {
    componentByName,
    stack: new Set(),
    ...(externalComponents === undefined ? {} : { externalComponents }),
  };
}

/**
 * Claim-time recipes. The mount-time recipe's definition owner is the mount
 * scope, which claim disposes before adoption, so lineage would reject it.
 * These objects exist only so `claimRecipe` can open an independent projection;
 * calling `mount` on them is a coded mismatch, not a second mount.
 */
export function emitClaimTimeRecipes(
  state: EmitState,
  file: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  walk: ClaimNodeWalk,
): void {
  const referenced = referencedRecipeIds(state.component);
  if (referenced.size === 0) return;
  const ctx: ClaimContext = claimContextFor(
    state.component,
    state.componentByName,
    state.emission.externalComponents?.byName,
  );
  const crossModuleChildren = crossModuleChildrenRecipeIds(
    state.component,
    state.componentByName,
    state.emission.externalComponents?.byName,
  );
  for (const recipe of state.component.recipes) {
    if (state.diagnostics.length > 0) return;
    if (!referenced.has(recipe.id)) continue;
    if (!nodeClaimable(recipe.target, state.component, ctx)) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_NODE',
        `recipe '${recipe.id}' is outside the M07-1 claim slice`,
        recipe.span,
      );
      return;
    }
    const outerOrdinals = state.textOrdinals;
    const preparedTarget = normalizeTextRuns([recipe.target]);
    state.textOrdinals = textSlotOrdinals(preparedTarget);
    if (!assertTextBoundaryContext(state, preparedTarget)) {
      state.textOrdinals = outerOrdinals;
      return;
    }
    const recipeVar = nextName(state, 'claimRecipe');
    state.recipeVars.set(recipe.id, recipeVar);
    const scopeParam = nextName(state, 'recipeScope');
    const propsParam = nextName(state, 'recipeProps');
    const parentParam = nextName(state, 'recipeParent');
    const adoptedVar = nextName(state, 'adopted');
    const context = emitRecipeHeader(state, file, recipe, recipeVar);
    push(
      state,
      `mount() { throw ${claimError(state, 'claim-time recipe has no mount', recipe.span)}; },`,
    );
    // A cross-module children recipe accepts the caller's live cursor object so
    // the walk starts at the caller's position and the caller's own cursor keeps
    // advancing (the object is shared, not copied). The restore below returns
    // this module's cursor to whatever it was before the external walk.
    const cursorParam = crossModuleChildren.has(recipe.id) ? nextName(state, 'recipeCursor') : null;
    const savedCursorVar = cursorParam === null ? null : nextName(state, 'savedCursor');
    push(
      state,
      `claim(${scopeParam}, ${propsParam}, ${parentParam}${cursorParam === null ? '' : `, ${cursorParam}`}) {`,
      recipe.span,
    );
    state.indent += 1;
    if (cursorParam !== null && savedCursorVar !== null) {
      push(state, `const ${savedCursorVar} = __oe_claimCursor;`);
      push(
        state,
        `if (${cursorParam} !== ${state.helpers.global('undefined')} && ${cursorParam} !== null) __oe_claimCursor = ${cursorParam};`,
      );
    }
    const outerScope = state.scopeVar;
    const outerAdopted = state.claimAdoptedVar;
    const outerActivation = state.claimActivationVar;
    state.scopeVar = scopeParam;
    state.claimAdoptedVar = adoptedVar;
    // This claim is either a top-level claim (it owns and drains the queue) or
    // part of an enclosing verify walk (it appends to that owner's queue). It
    // must never flush before the enclosing root structure check.
    state.claimActivationVar = CLAIM_ACTIVATION;
    const phase2: Array<() => void> = [];
    const activationSteps = emitClaimQueueInit(state, parentParam);
    push(state, `const ${adoptedVar} = [];`);
    push(state, 'try {');
    state.indent += 1;
    // A claim-time recipe body is emitted inside the claim chunk but it is a
    // reusable-JSX body, not the root retaining body: no ledger text and no
    // release text may be emitted inside it.
    state.claimTimeRecipeDepth += 1;
    emitClaimHtmlNamespace(state, parentParam, '/', recipe.span, context);
    walk(
      state,
      [recipe.target],
      '__oe_claimCursor',
      '',
      records,
      phase2,
      (name) => {
        push(state, `${adoptedVar}.push(${name});`);
      },
      (name, condition) => {
        push(state, `if (${condition}) ${adoptedVar}.push(${name});`);
      },
      parentParam,
      true,
      context,
    );
    push(
      state,
      `if (__oe_cursorOwned && __oe_claimCursor.node !== null) throw ${claimError(state, 'extra node at /', recipe.span)};`,
    );
    emitPhase2Steps(state, phase2);
    emitClaimActivationCapture(state, activationSteps);
    state.indent -= 1;
    emitClaimOwnerFinally(
      state,
      savedCursorVar === null ? undefined : `__oe_claimCursor = ${savedCursorVar};`,
    );
    emitClaimActivationDrain(state, activationSteps);
    state.claimTimeRecipeDepth -= 1;
    push(state, `return ${adoptedVar};`);
    state.scopeVar = outerScope;
    state.claimAdoptedVar = outerAdopted;
    state.claimActivationVar = outerActivation;
    state.indent -= 1;
    push(state, '},');
    state.indent -= 1;
    push(state, '});');
    state.textOrdinals = outerOrdinals;
  }
}
