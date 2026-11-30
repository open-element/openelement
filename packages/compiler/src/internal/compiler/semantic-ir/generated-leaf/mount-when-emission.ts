/** Emit conditional (`when`) replacement, branch ownership and nested builders. */
import { appendSinkToArray, type SinkEntry } from './mount-sink.ts';

import {
  type FunctionModelNode,
  type FunctionModelCondition,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type EmitState,
  push,
  INTERNAL_PREFIX,
  type SpanLike,
  nextName,
  recordFor,
  declareReads,
  dependencyNames,
  pushParts,
  emitDependencySubscriptions,
  registerRefresh,
} from './emission.ts';
import { emissionNodes, textSlotOrdinals } from './structure.ts';
import { emitNode } from './mount-emission.ts';

/**
 * Emit one nested generated builder function that returns a node array. The
 * builder gets its own scope variable so its resources register on the branch /
 * entry owner, and lowered expressions inside keep the M03 placement ledger.
 */
export function emitNodesBuilder(
  state: EmitState,
  functionName: string,
  scopeParam: string,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  anchor: SpanLike,
): void {
  push(state, `function ${functionName}(${scopeParam}) {`, anchor);
  state.indent += 1;
  const outerScope = state.scopeVar;
  const outerOrdinals = state.textOrdinals;
  const prepared = emissionNodes(state, nodes);
  state.scopeVar = scopeParam;
  // Every generated builder is its own chunk: text-slot ordinals restart at 0
  // and top-level static runs use the same normalized view the claim/SSR walk
  // will consume. The save/restore is per builder, matching the recipe path.
  state.textOrdinals = textSlotOrdinals(prepared);
  push(state, `const ${INTERNAL_PREFIX}nodes = [];`);
  // B3: a branch builder is its own function scope. Refresh functions emitted
  // inside it are not visible to an enclosing list entry's `update(next)` hook,
  // so they must not join that collector. The condition's own refresh (which is
  // registered with the entry) force-rebuilds the branch when the entry updates,
  // which re-runs these branch-internal writes against the re-bound parameter.
  const outerCollector = state.refreshStack.length;
  state.refreshStack.push([]);
  try {
    for (const node of prepared) {
      const sink: SinkEntry[] = [];
      emitNode(state, node, sink, records);
      appendSinkToArray(state, sink, `${INTERNAL_PREFIX}nodes`);
    }
  } finally {
    state.refreshStack.length = outerCollector;
  }
  push(state, `return ${INTERNAL_PREFIX}nodes;`);
  state.textOrdinals = outerOrdinals;
  state.scopeVar = outerScope;
  state.indent -= 1;
  push(state, '}');
}

/**
 * 16b-LC retained-child R1/R4: remove one `when` branch owner and release every retained
 * child indexed under it (the branch is the structural owner of retained refs
 * emitted inside it).
 *
 * Cleanup FIRST, release SECOND, and both always run (B2): a throwing retained
 * setup cleanup must never skip the branch's own `dispose(true)` range removal.
 * The pre-existing dispose error wins when both throw; release errors surface
 * only when the dispose was clean.
 */
export function emitBranchRelease(state: EmitState, ownerVar: string): void {
  const failureVar = nextName(state, 'releaseFailure');
  push(state, `if (${ownerVar} !== null) {`);
  state.indent += 1;
  push(state, `let ${failureVar} = null;`);
  push(state, `try { ${ownerVar}.dispose(true); } catch (failure) { ${failureVar} = failure; }`);
  push(
    state,
    `try { releaseUnderStructuralScope(${ownerVar}); } catch (failure) { ${failureVar} ??= failure; }`,
  );
  push(state, `if (${failureVar} !== null) throw ${failureVar};`);
  state.indent -= 1;
  push(state, `}`);
}

/**
 * 16b-LC retained-child R2/R5: a `when` refresh failed while constructing the NEW branch.
 * Attempt the branch owner's `dispose(true)` and the structural release, drop
 * both cleanup errors and rethrow the ORIGINAL construction error (B2).
 */
export function emitBranchRollback(
  state: EmitState,
  branchOwnerVar: string,
  activeVar?: string,
): void {
  push(state, `} catch (error) {`);
  state.indent += 1;
  // The branch state is unknown after a failed rebuild: reset the active marker
  // BEFORE rethrowing so a later signal (even one carrying the same test value)
  // retries instead of being suppressed by the `next === active` guard. This
  // keeps retry-on-next-write semantics without treating the signal VALUE as an
  // explicit force.
  if (activeVar !== undefined) push(state, `${activeVar} = -1;`);
  push(state, `try { ${branchOwnerVar}.dispose(true); } catch { /* construction error wins */ }`);
  push(
    state,
    `try { releaseUnderStructuralScope(${branchOwnerVar}); } catch { /* construction error wins */ }`,
  );
  push(state, `throw error;`);
  state.indent -= 1;
  push(state, `}`);
}

/** True when this emission site sits in the ROOT retaining body itself. */
export function emitsRetentionReleaseText(state: EmitState): boolean {
  return (
    state.retainBody &&
    state.recipeDepth === 0 &&
    state.claimTimeRecipeDepth === 0 &&
    state.listDepth === 0
  );
}

/**
 * Emit `when`/branch replacement through the M04 disposal mapping.
 */
export function emitCondition(
  state: EmitState,
  node: FunctionModelCondition,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  const record = recordFor(state, node.test, records);
  if (record === null || !declareReads(state, record)) return;
  const dependencies = dependencyNames(state, record);
  if (dependencies === null) return;
  const id = state.counter.value++;
  const anchorVar = `${INTERNAL_PREFIX}whenAnchor${id}`;
  const endVar = `${INTERNAL_PREFIX}whenEnd${id}`;
  const activeVar = `${INTERNAL_PREFIX}whenActive${id}`;
  const ownerVar = `${INTERNAL_PREFIX}whenOwner${id}`;
  const refreshVar = `${INTERNAL_PREFIX}whenRefresh${id}`;
  const consequentFn = node.consequent.length > 0 ? `${INTERNAL_PREFIX}whenThen${id}` : null;
  const alternateFn =
    node.alternate !== null && node.alternate.length > 0 ? `${INTERNAL_PREFIX}whenElse${id}` : null;

  push(state, `const ${anchorVar} = emitComment(MARKERS.when);`, node.span);
  sink.push({ kind: 'node', name: anchorVar });
  if (consequentFn !== null) {
    emitNodesBuilder(
      state,
      consequentFn,
      `${INTERNAL_PREFIX}whenThenScope${id}`,
      node.consequent,
      records,
      node.span,
    );
  }
  if (alternateFn !== null) {
    emitNodesBuilder(
      state,
      alternateFn,
      `${INTERNAL_PREFIX}whenElseScope${id}`,
      node.alternate!,
      records,
      node.span,
    );
  }

  push(state, `let ${activeVar} = -1;`);
  push(state, `let ${ownerVar} = null;`);
  push(state, `function ${refreshVar}(force) {`, node.span);
  state.indent += 1;
  const select = alternateFn === null ? `? 1 : 0` : `? 1 : 2`;
  pushParts(state, [`const ${INTERNAL_PREFIX}next = (`, { record }, `) ${select};`]);
  push(state, `if (!force && ${INTERNAL_PREFIX}next === ${activeVar}) return;`);
  // The old branch is about to be released: mark the branch state unknown FIRST
  // so a throwing release leaves a retryable condition instead of an `active`
  // marker that suppresses the next refresh.
  push(state, `${activeVar} = -1;`);
  if (emitsRetentionReleaseText(state)) {
    emitBranchRelease(state, ownerVar);
  } else {
    push(state, `if (${ownerVar} !== null) ${ownerVar}.dispose(true);`);
  }
  push(state, `${ownerVar} = null;`);
  push(state, `const ${INTERNAL_PREFIX}branchOwner = ${state.scopeVar}.child();`);
  push(state, `let ${INTERNAL_PREFIX}branchNodes;`);
  push(state, `try {`);
  state.indent += 1;
  const thenCall = consequentFn === null ? '[]' : `${consequentFn}(${INTERNAL_PREFIX}branchOwner)`;
  const elseCall = alternateFn === null ? '[]' : `${alternateFn}(${INTERNAL_PREFIX}branchOwner)`;
  push(
    state,
    `${INTERNAL_PREFIX}branchNodes = runUntracked(() => ${INTERNAL_PREFIX}next === 1 ? ${thenCall} : ${elseCall});`,
  );
  state.indent -= 1;
  if (emitsRetentionReleaseText(state)) {
    emitBranchRollback(state, `${INTERNAL_PREFIX}branchOwner`, activeVar);
  } else {
    push(
      state,
      `} catch (error) { ${activeVar} = -1; ${INTERNAL_PREFIX}branchOwner.dispose(true); throw error; }`,
    );
  }
  push(
    state,
    `${INTERNAL_PREFIX}branchOwner.addRangeCleanup(() => removeNodes(${INTERNAL_PREFIX}branchNodes));`,
  );
  push(state, `const ${INTERNAL_PREFIX}parent = ${anchorVar}.parentNode;`);
  push(
    state,
    `if (${INTERNAL_PREFIX}parent !== null) { for (const ${INTERNAL_PREFIX}child of ${INTERNAL_PREFIX}branchNodes) ${INTERNAL_PREFIX}parent.insertBefore(${INTERNAL_PREFIX}child, ${endVar}); }`,
  );
  push(
    state,
    `${activeVar} = ${INTERNAL_PREFIX}next; ${ownerVar} = ${INTERNAL_PREFIX}branchOwner;`,
  );
  state.indent -= 1;
  push(state, '}');

  // Initial branch: build detached, then hand the nodes to the enclosing sink so
  // they land at the anchor position when the mount's node list is inserted.
  const initialOwnerVar = `${INTERNAL_PREFIX}initialOwner${id}`;
  const initialTestVar = `${INTERNAL_PREFIX}initialTest${id}`;
  const initialNodesVar = `${INTERNAL_PREFIX}initialNodes${id}`;
  push(state, `const ${initialOwnerVar} = ${state.scopeVar}.child();`);
  pushParts(state, [`const ${initialTestVar} = (`, { record }, ');']);
  push(state, `let ${initialNodesVar};`);
  push(state, `try {`);
  state.indent += 1;
  const initialThen = consequentFn === null ? '[]' : `${consequentFn}(${initialOwnerVar})`;
  const initialElse = alternateFn === null ? '[]' : `${alternateFn}(${initialOwnerVar})`;
  push(state, `${initialNodesVar} = ${initialTestVar} ? ${initialThen} : ${initialElse};`);
  state.indent -= 1;
  push(state, `} catch (error) { ${initialOwnerVar}.dispose(true); throw error; }`);
  push(state, `${initialOwnerVar}.addRangeCleanup(() => removeNodes(${initialNodesVar}));`);
  push(
    state,
    `${activeVar} = ${initialTestVar} ? 1 : ${alternateFn === null ? 0 : 2}; ${ownerVar} = ${initialOwnerVar};`,
  );
  push(state, `const ${endVar} = emitComment(MARKERS.whenEnd);`, node.span);
  sink.push({ kind: 'spread', name: initialNodesVar });
  sink.push({ kind: 'node', name: endVar });
  emitDependencySubscriptions(state, dependencies, refreshVar, node.span, {
    ignoreSignalValue: true,
  });
  registerRefresh(state, refreshVar);
}
