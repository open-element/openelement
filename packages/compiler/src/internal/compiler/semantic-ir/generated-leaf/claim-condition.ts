import { GUARD_FALLTHROUGH } from '../../semantic-core/function-model.ts';
/**
 * Claim one condition (`when` region).
 *
 * Split from `claim-emission.ts` (Alpha18 L1). Verify is read-only: the
 * anchor/end are asserted, the test is evaluated once, the selected client
 * branch is adopted through its read-only claim chunk, and subscription plus
 * writes are queued on the caller's phase-2 list. See the function comment for
 * the branch-identity rule (there is no branch id).
 *
 * Claims its branch children through the injected `ClaimNodeWalk` (see
 * `claim-walk-contract.ts`), never through an import of the walk module.
 */

import { emitRegistryDispatch, prepareConditionTest } from './condition-test-emission.ts';
import { withGuardLocals } from './guard-local-emission.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type FunctionModelBranchLocal,
  type FunctionModelCondition,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import { type EmitState } from './emission-state.ts';
import { nextName, pushParts, push, type SpanLike, originArgs } from './emission-text.ts';
import { emitDependencySubscriptions } from './emission-dependencies.ts';
import { type ElementContext } from './structure-directory.ts';
import {
  emitsRetentionReleaseText,
  emitBranchRelease,
  emitBranchRollback,
} from './mount-emission.ts';
import { emitNodesBuilder } from './mount-when-emission.ts';
import { emitTemplateNodesBuilder } from './mount-template.ts';
import { beginClaimChunk, emitPhase2Steps } from './claim-cursor.ts';
import { type ClaimNodeWalk, NO_OP_ADOPT } from './claim-walk-contract.ts';
import { canRefreshBranch, emitSameArmRefresh } from './mount-when-emission.ts';

/**
 * Claim one condition. Verify is read-only: the anchor/end are asserted, the
 * test is evaluated once, the selected client branch is adopted through its
 * read-only claim chunk (or a server-empty branch is marked for insert), and
 * the owner/nodes are registered. Subscription and writes are queued on
 * `phase2`; the caller flushes them only after the whole claim walk succeeded.
 *
 * There is no branch id. A branch is identified by the client template's own
 * structure, static attribute seed, text values and slot ordinals, which the
 * ordinary claim walk already checks. A server branch that does not match the
 * client branch is a mismatch; a server-empty branch is the only insertion
 * path, and it is explicitly non-transactional activation work.
 */
function emitBuilder(
  state: EmitState,
  functionName: string,
  scopeParam: string,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  anchor: SpanLike,
  context: ElementContext,
  retention?: { readonly refreshable: boolean },
  locals?: readonly FunctionModelBranchLocal[],
): void {
  if (
    context === 'html' &&
    retention === undefined &&
    locals === undefined &&
    emitTemplateNodesBuilder(state, functionName, scopeParam, nodes, records, anchor)
  )
    return;
  emitNodesBuilder(
    state,
    functionName,
    scopeParam,
    nodes,
    records,
    anchor,
    context,
    retention,
    locals,
  );
}

/** A branch whose static elements/text guarantee at least one server node. */
function staticallyNonEmpty(nodes: readonly FunctionModelNode[] | null): boolean {
  return (
    nodes !== null &&
    nodes.some(
      (node) =>
        node.kind === 'element' ||
        (node.kind === 'text' && node.value.length > 0) ||
        (node.kind === 'fragment' && staticallyNonEmpty(node.children)),
    )
  );
}

/** A branch tree whose claim emits no deferred work and needs no function wrapper. */
function staticallyStatic(nodes: readonly FunctionModelNode[] | null): boolean {
  return (
    nodes !== null &&
    nodes.every(
      (node) =>
        node.kind === 'text' ||
        (node.kind === 'fragment' && staticallyStatic(node.children)) ||
        (node.kind === 'element' &&
          node.attributes.every((attribute) => attribute.kind === 'static') &&
          staticallyStatic(node.children)),
    )
  );
}

export function emitConditionClaim(
  state: EmitState,
  node: FunctionModelCondition,
  cursor: string,
  path: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  phase2: Array<() => void>,
  adopt: (name: string) => void,
  context: ElementContext,
  walk: ClaimNodeWalk,
): void {
  const slot = prepareConditionTest(state, node, records, true);
  if (slot === null) return;
  const registry = slot.registryArms;
  const entry = state.claimEntry;
  const activation = entry?.activate ?? phase2;
  const here = path;
  const anchorVar = nextName(state, 'whenAnchor');
  push(state, `const ${anchorVar} = ${cursor}.node;`, node.span);
  push(
    state,
    `${state.helpers.use('assertWhenAnchor')}(${anchorVar}, ${JSON.stringify(`${here}/anchor`)}${originArgs(node.span, state)});`,
    node.span,
  );
  push(state, `${cursor}.node = ${anchorVar}.nextSibling;`);

  // Mount-style create builders for later toggles and for the server-empty
  // insert path. They are emitted once per condition into the same chunk the
  // claim lives in; their scope parameter is the branch owner, so subscriptions
  // and writes they create are owned by that branch.
  const hasThen = node.consequent.length > 0 || node.consequentLocals !== undefined;
  const hasElse =
    registry === undefined &&
    ((node.alternate !== null && node.alternate.length > 0) || node.alternateLocals !== undefined);
  // When every non-empty branch statically guarantees at least one node, a
  // server-empty branch cannot occur in a valid render; a corrupted/truncated
  // branch fails the ordinary claim walk closed instead of inserting nodes.
  const canOmitInsert =
    state.emission.compactDom === true &&
    node.consequentLocals === undefined &&
    node.alternateLocals === undefined &&
    (!hasThen || staticallyNonEmpty(node.consequent)) &&
    (!hasElse || staticallyNonEmpty(node.alternate));
  let thenCreate = hasThen ? nextName(state, 'whenThen') : null;
  let thenArgs = '';
  let elseCreate: string | null = null;
  let elseArgs = '';
  const refreshThen =
    entry !== null &&
    registry === undefined &&
    node.consequentLocals === undefined &&
    canRefreshBranch(state, node.consequent, records);
  const refreshElse =
    entry !== null &&
    node.alternate !== null &&
    node.alternateLocals === undefined &&
    canRefreshBranch(state, node.alternate, records);
  const builderOptions = (refreshable: boolean): { refreshable: boolean } | undefined =>
    entry === null ? undefined : { refreshable };
  if (thenCreate !== null) {
    const shared = state.emission.hoistedBuilders?.get(node.consequent);
    if (shared !== undefined) {
      thenCreate = shared;
      thenArgs = ', __oe_props, __oe_host';
    } else if (registry !== undefined) {
      emitRegistryDispatch(state, thenCreate, registry, 'whenThen', (builder, ref) => {
        emitBuilder(
          state,
          builder,
          nextName(state, 'whenThenScope'),
          [ref],
          records,
          node.span,
          context,
          builderOptions(false),
        );
      });
    } else {
      emitBuilder(
        state,
        thenCreate,
        nextName(state, 'whenThenScope'),
        node.consequent,
        records,
        node.span,
        context,
        builderOptions(refreshThen),
        node.consequentLocals,
      );
    }
  }
  elseCreate = hasElse ? nextName(state, 'whenElse') : null;
  if (elseCreate !== null) {
    const shared = state.emission.hoistedBuilders?.get(node.alternate!);
    if (shared !== undefined) {
      elseCreate = shared;
      elseArgs = ', __oe_props, __oe_host';
    } else {
      emitBuilder(
        state,
        elseCreate,
        nextName(state, 'whenElseScope'),
        node.alternate!,
        records,
        node.span,
        context,
        builderOptions(refreshElse),
        node.alternateLocals,
      );
    }
  }

  // Read-only adoption chunks for the client branches. A branch with no nodes
  // has no builder: its whole verify is the end-marker check below.
  const compactBase =
    state.emission.compactDom === true &&
    entry === null &&
    canOmitInsert &&
    registry === undefined &&
    node.guardSelection === undefined &&
    node.consequentLocals === undefined &&
    node.alternateLocals === undefined &&
    !emitsRetentionReleaseText(state);
  const inlineThen = compactBase && hasThen && staticallyStatic(node.consequent);
  const inlineElse = compactBase && hasElse && staticallyStatic(node.alternate);
  let thenClaimInfo = { returnsObject: false, hasActivate: false };
  let elseClaimInfo = { returnsObject: false, hasActivate: false };
  const thenClaim = hasThen && !inlineThen ? nextName(state, 'whenThenClaim') : null;
  if (registry !== undefined && thenClaim !== null) {
    emitRegistryDispatch(state, thenClaim, registry, 'whenThenClaim', (builder, ref) => {
      emitClaimConditionBranchBuilder(
        state,
        builder,
        nextName(state, 'whenThenClaimScope'),
        cursor,
        [ref],
        records,
        `${here}/then`,
        node.span,
        context,
        walk,
      );
    });
  } else if (thenClaim !== null) {
    thenClaimInfo = emitClaimConditionBranchBuilder(
      state,
      thenClaim,
      nextName(state, 'whenThenClaimScope'),
      cursor,
      node.consequent,
      records,
      `${here}/then`,
      node.span,
      context,
      walk,
      node.consequentLocals,
    );
  }
  const elseClaim = hasElse && !inlineElse ? nextName(state, 'whenElseClaim') : null;
  if (elseClaim !== null) {
    elseClaimInfo = emitClaimConditionBranchBuilder(
      state,
      elseClaim,
      nextName(state, 'whenElseClaimScope'),
      cursor,
      node.alternate!,
      records,
      `${here}/else`,
      node.span,
      context,
      walk,
      node.alternateLocals,
    );
  }
  const anyBranchObject = thenClaimInfo.returnsObject || elseClaimInfo.returnsObject;
  const anyBranchActivate = thenClaimInfo.hasActivate || elseClaimInfo.hasActivate;

  const testVar = nextName(state, 'whenTest');
  pushParts(state, [`const ${testVar} = (`, ...slot.parts, ');'], node.span);
  const activeVar = nextName(state, 'whenActive');
  const selectsReturn = registry !== undefined || node.guardSelection !== undefined;
  const returnsIn = (value: string): string =>
    selectsReturn ? `${value} > ${GUARD_FALLTHROUGH}` : `${value} === 1`;
  const emptyActive = elseCreate === null ? 0 : 2;
  push(state, `let ${activeVar} = ${selectsReturn ? testVar : `${testVar} ? 1 : ${emptyActive}`};`);
  const ownerVar = nextName(state, 'whenOwner');
  const nodesVar = nextName(state, 'whenNodes');
  const adoptedVar = anyBranchObject ? nextName(state, 'whenAdopted') : '';
  const insertVar = nextName(state, 'whenInsert');
  push(state, `let ${ownerVar} = null;`);
  push(state, `let ${nodesVar} = [];`);
  if (anyBranchObject) push(state, `let ${adoptedVar} = null;`);
  if (!canOmitInsert) push(state, `let ${insertVar} = false;`);

  const verifyBranch = (
    activeValue: number,
    claimFn: string | null,
    returnsObject: boolean,
    inlineNodes?: readonly FunctionModelNode[],
    inlinePath?: string,
  ): void => {
    if (claimFn === null && inlineNodes === undefined) return;
    push(
      state,
      `if (${activeValue === 1 ? returnsIn(activeVar) : `${activeVar} === ${activeValue}`}) {`,
    );
    state.indent += 1;
    if (!canOmitInsert) {
      push(state, `if (${state.helpers.use('isWhenEndMarker')}(${cursor}.node)) {`);
      state.indent += 1;
      push(state, `${insertVar} = true;`);
      state.indent -= 1;
      push(state, `} else {`);
      state.indent += 1;
    }
    push(state, `${ownerVar} = ${state.scopeVar}.child();`);
    push(state, 'try {');
    state.indent += 1;
    if (inlineNodes !== undefined) {
      const {
        nodesVar: inlineNodesVar,
        adopt: adoptInline,
        restore,
      } = beginClaimChunk(state, ownerVar, null, inlineNodes, 'branchNodes');
      adoptInline(walk, cursor, inlinePath!, records, context);
      restore();
      push(state, `${nodesVar} = ${inlineNodesVar};`, node.span);
    } else {
      const claim = registry === undefined ? claimFn : `${claimFn}[${activeVar}]`;
      if (returnsObject) {
        push(state, `${adoptedVar} = ${claim}(${ownerVar}, ${cursor});`, node.span);
      } else {
        push(state, `${nodesVar} = ${claim}(${ownerVar}, ${cursor});`, node.span);
      }
    }
    state.indent -= 1;
    push(state, `} catch (error) { ${ownerVar}.dispose(false); throw error; }`);
    if (returnsObject) push(state, `${nodesVar} = ${adoptedVar}.nodes;`);
    if (!canOmitInsert) {
      state.indent -= 1;
      push(state, '}');
    }
    state.indent -= 1;
    push(state, '}');
  };
  verifyBranch(
    1,
    thenClaim,
    thenClaimInfo.returnsObject,
    inlineThen ? node.consequent : undefined,
    `${here}/then`,
  );
  verifyBranch(
    2,
    elseClaim,
    elseClaimInfo.returnsObject,
    inlineElse ? node.alternate! : undefined,
    `${here}/else`,
  );

  push(
    state,
    `${state.helpers.use('assertWhenEndMarker')}(${cursor}.node, ${JSON.stringify(`${here}/end`)}${originArgs(node.span, state)});`,
    node.span,
  );
  const endVar = nextName(state, 'whenEnd');
  push(state, `const ${endVar} = ${cursor}.node;`);
  push(state, `${cursor}.node = ${endVar}.nextSibling;`);
  push(state, `if (${ownerVar} === null) ${ownerVar} = ${state.scopeVar}.child();`);
  push(
    state,
    `${ownerVar}.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(${nodesVar}));`,
    node.span,
  );

  // Adopt the markers and any existing branch nodes. Server-empty insertion
  // happens in phase 2, so its created nodes are intentionally not part of this
  // adopted list; the two markers are the stable root-level nodes.
  const childVar = nextName(state, 'whenChild');
  if (adopt !== NO_OP_ADOPT) {
    adopt(anchorVar);
    push(state, `for (const ${childVar} of ${nodesVar}) {`);
    adopt(childVar);
    push(state, '}');
    adopt(endVar);
  }

  // The update path mirrors mount: dispose the old branch owner (range cleanup
  // removes only that branch's adopted/created nodes), create the next branch on
  // a fresh child scope and insert it before the end marker. The end marker
  // itself belongs to the enclosing claim owner.
  const refreshVar = nextName(state, 'whenRefresh');
  const create = (arm: string) => (registry === undefined ? thenCreate : `${thenCreate}[${arm}]`);
  const empty = entry === null ? '[]' : '{ nodes: [], refresh: null }';
  const compact =
    state.emission.compactDom === true &&
    entry === null &&
    canOmitInsert &&
    registry === undefined &&
    node.guardSelection === undefined &&
    !anyBranchObject &&
    !anyBranchActivate &&
    node.consequentLocals === undefined &&
    node.alternateLocals === undefined &&
    !emitsRetentionReleaseText(state);
  if (compact) {
    const ownerArg = nextName(state, 'whenBranchOwner');
    const nextArg = nextName(state, 'whenNext');
    const thenCall = thenCreate === null ? '[]' : `${thenCreate}(${ownerArg}${thenArgs})`;
    const elseCall = elseCreate === null ? '[]' : `${elseCreate}(${ownerArg}${elseArgs})`;
    pushParts(state, [
      `const ${refreshVar} = ${state.helpers.use('createWhen')}(${state.scopeVar}, ${endVar}, () => (`,
      ...slot.parts,
      `) ? 1 : ${emptyActive}, (${ownerArg}, ${nextArg}) => ${returnsIn(nextArg)} ? ${thenCall} : ${elseCall}, ${activeVar}, ${ownerVar});`,
    ]);
  } else {
    const nextVar = nextName(state, 'whenNext');
    const branchOwnerVar = nextName(state, 'whenBranchOwner');
    const branchNodesVar = nextName(state, 'whenBranchNodes');
    const refreshParentVar = nextName(state, 'whenParent');
    push(state, `function ${refreshVar}(force) {`, node.span);
    state.indent += 1;
    pushParts(
      state,
      [`const ${nextVar} = (`, ...slot.parts, selectsReturn ? ');' : `) ? 1 : ${emptyActive};`],
      node.span,
    );
    push(state, `if (!force && ${nextVar} === ${activeVar}) return;`);
    if (entry !== null) {
      emitSameArmRefresh(state, anchorVar, endVar, activeVar, ownerVar, adoptedVar, nextVar);
      push(state, `${adoptedVar} = null;`);
    }
    push(state, `${activeVar} = -1;`);
    if (emitsRetentionReleaseText(state)) {
      emitBranchRelease(state, ownerVar);
    } else {
      push(state, `if (${ownerVar} !== null) ${ownerVar}.dispose(true);`);
    }
    push(state, `${ownerVar} = null;`);
    push(state, `const ${branchOwnerVar} = ${state.scopeVar}.child();`);
    push(state, `let ${branchNodesVar};`);
    const builtVar = entry === null ? branchNodesVar : nextName(state, 'whenBuilt');
    if (entry !== null) push(state, `let ${builtVar};`);
    push(state, 'try {');
    state.indent += 1;
    const mount = create(nextVar);
    const thenCall =
      mount === null
        ? empty
        : `${mount}(${branchOwnerVar}${registry === undefined ? thenArgs : ''})`;
    const elseCall = elseCreate === null ? empty : `${elseCreate}(${branchOwnerVar}${elseArgs})`;
    push(
      state,
      `${builtVar} = ${state.helpers.use('runUntracked')}(() => ${returnsIn(nextVar)} ? ${thenCall} : ${elseCall});`,
    );
    state.indent -= 1;
    if (emitsRetentionReleaseText(state)) {
      emitBranchRollback(state, branchOwnerVar, activeVar);
    } else {
      push(
        state,
        `} catch (error) { ${activeVar} = -1; ${branchOwnerVar}.dispose(true); throw error; }`,
      );
    }
    if (entry !== null) {
      push(state, `${branchNodesVar} = ${builtVar}.nodes; ${adoptedVar} = ${builtVar};`);
    }
    push(
      state,
      `${branchOwnerVar}.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(${branchNodesVar}));`,
    );
    push(state, `const ${refreshParentVar} = ${endVar}.parentNode;`);
    push(
      state,
      `if (${refreshParentVar} !== null) { for (const ${childVar} of ${branchNodesVar}) ${refreshParentVar}.insertBefore(${childVar}, ${endVar}); }`,
    );
    push(
      state,
      `${nodesVar} = ${branchNodesVar}; ${ownerVar} = ${branchOwnerVar}; ${activeVar} = ${nextVar};`,
    );
    state.indent -= 1;
    push(state, '}');
  }

  if (anyBranchActivate) {
    activation.push(() => {
      push(state, `${adoptedVar}?.activate?.();`);
    });
  }
  if (slot.dependencies.length > 0) {
    activation.push(() => {
      emitDependencySubscriptions(state, slot.dependencies, refreshVar, node.span, {
        ignoreSignalValue: true,
      });
    });
  }
  if (!canOmitInsert && (thenCreate !== null || elseCreate !== null)) {
    activation.push(() => {
      push(state, `if (${insertVar}) {`);
      state.indent += 1;
      const insertNodesVar = nextName(state, 'whenInsertNodes');
      const insertParentVar = nextName(state, 'whenInsertParent');
      push(state, `let ${insertNodesVar};`);
      push(state, 'try {');
      state.indent += 1;
      const insert = create(activeVar);
      const insertThen =
        insert === null ? empty : `${insert}(${ownerVar}${registry === undefined ? thenArgs : ''})`;
      const insertElse = elseCreate === null ? empty : `${elseCreate}(${ownerVar}${elseArgs})`;
      if (entry === null || adoptedVar === '') {
        push(
          state,
          `${insertNodesVar} = ${returnsIn(activeVar)} ? ${insertThen} : ${insertElse}${entry === null || adoptedVar === '' ? '' : '.nodes'};`,
        );
      } else {
        push(
          state,
          `${adoptedVar} = ${returnsIn(activeVar)} ? ${insertThen} : ${insertElse}; ${insertNodesVar} = ${adoptedVar}.nodes;`,
        );
      }
      state.indent -= 1;
      push(state, `} catch (error) { ${ownerVar}.dispose(true); throw error; }`);
      push(state, `const ${insertParentVar} = ${endVar}.parentNode;`);
      push(
        state,
        `if (${insertParentVar} !== null) { for (const ${childVar} of ${insertNodesVar}) ${insertParentVar}.insertBefore(${childVar}, ${endVar}); }`,
      );
      push(state, `${nodesVar} = ${insertNodesVar};`);
      state.indent -= 1;
      push(state, '}');
    });
  }
  entry?.refreshes.push(refreshVar);
}

/**
 * One condition-branch claim chunk. The emitted function is the read-only half
 * of the condition claim: it walks the client branch template against the
 * shared `{node}` cursor, adopts its nodes, and returns an `activate` closure
 * whose body is emitted only from the caller's phase-2 steps. Calling the
 * function therefore performs no subscription and no DOM write; the claim walk
 * for the enclosing tree stays read-only until the root flush.
 *
 * The function is a chunk: its text-slot ordinals restart at 0 and its static
 * top-level runs use the same normalized view as mount/SSR. Its internal cursor
 * is the explicit parameter. A direct local component call temporarily gives
 * that cursor to the shared claim function; deferred writes and subscriptions
 * stay with the appropriate activation queue.
 */
function emitClaimConditionBranchBuilder(
  state: EmitState,
  functionName: string,
  scopeParam: string,
  cursorParam: string,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  path: string,
  anchor: SpanLike,
  context: ElementContext,
  walk: ClaimNodeWalk,
  locals?: readonly FunctionModelBranchLocal[],
): { readonly returnsObject: boolean; readonly hasActivate: boolean } {
  push(state, `function ${functionName}(${scopeParam}, ${cursorParam}) {`, anchor);
  state.indent += 1;
  const branch =
    state.claimEntry === null
      ? null
      : { refreshes: [] as string[], activate: [] as Array<() => void> };
  const { nodesVar, phase2, adopt, restore } = beginClaimChunk(
    state,
    scopeParam,
    branch,
    nodes,
    'branchNodes',
  );
  withGuardLocals(state, locals, records, () => adopt(walk, cursorParam, path, records, context));
  // List entries can refresh an adopted arm later, so its refresh closures
  // must be declared alongside activate, which alone installs their effects.
  if (branch !== null) emitPhase2Steps(state, phase2);
  const activateSteps = branch === null ? phase2 : branch.activate;
  const hasActivation = phase2.length > 0 || activateSteps.length > 0;
  const hasRefresh = branch !== null && locals === undefined && branch.refreshes.length > 0;
  if (hasActivation) {
    push(state, 'function activate() {');
    state.indent += 1;
    emitPhase2Steps(state, activateSteps);
    state.indent -= 1;
    push(state, '}');
  }
  const returnsObject = hasActivation || hasRefresh || branch !== null;
  if (!returnsObject) {
    push(state, `return ${nodesVar};`);
  } else {
    const activate = hasActivation ? 'activate' : '';
    const refresh = hasRefresh
      ? `refresh() { ${branch!.refreshes.map((name) => `${name}(true);`).join(' ')} }`
      : '';
    push(
      state,
      `return { nodes: ${nodesVar}${activate === '' ? '' : `, ${activate}`}${refresh === '' ? '' : `, ${refresh}`} };`,
    );
  }
  restore();
  state.indent -= 1;
  push(state, '}');
  return { returnsObject, hasActivate: hasActivation };
}
