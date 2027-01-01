import { GUARD_FALLTHROUGH } from '../../semantic-core/function-model.ts';
/** Emit conditional (`when`) replacement, branch ownership and nested builders. */
import { STREAM_FRAME_FORBIDDEN_TAGS } from '@openelement/protocol/stream-frame-policy';
import { appendSinkToArray, type SinkEntry } from './mount-sink.ts';

import {
  type FunctionModelNode,
  type FunctionModelBranchLocal,
  type FunctionModelCondition,
  type FunctionExpressionRef,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type EmitState, type LinePart } from './emission-state.ts';
import {
  push,
  type SpanLike,
  nextName,
  pushParts,
  registerRefresh,
  readsEntryLocal,
} from './emission-text.ts';
import { INTERNAL_PREFIX } from './emission-names.ts';
import { emitDependencySubscriptions } from './emission-dependencies.ts';
import { type ElementContext } from './structure-directory.ts';
import { emissionNodes, textSlotOrdinals } from './structure-emission-view.ts';
import { emitNode } from './mount-dispatch.ts';
import { emitRegistryDispatch, prepareConditionTest } from './condition-test-emission.ts';
import { withGuardLocals } from './guard-local-emission.ts';
import { textContextForChild } from './structure-text.ts';

// Use the existing parser and generated-frame restrictions for native
// elements. The arm check itself is about which bindings can run again
// without constructing another owner.
const FRAME_BOUNDARY_TAGS: ReadonlySet<string> = new Set(STREAM_FRAME_FORBIDDEN_TAGS);

export function canRefreshBranch(
  state: EmitState,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): boolean {
  const refreshes = (expression: FunctionExpressionRef): boolean => {
    const record = records.get(expression.id);
    // Match the DOM emitter's refresh registration. A setup-only expression
    // would otherwise run on construction and be skipped on a retained update.
    return (
      record !== undefined && (record.dependencies.length > 0 || readsEntryLocal(state, record))
    );
  };

  return nodes.every((node) => {
    if (node.kind === 'text') return true;
    if (node.kind === 'dynamic-text') return refreshes(node.expression);
    if (node.kind === 'fragment') return canRefreshBranch(state, node.children, records);
    if (
      node.kind !== 'element' ||
      node.attributes.some((attribute) => attribute.name.toLowerCase() === 'is')
    ) {
      return false;
    }
    if (node.tag.includes('-')) {
      return (
        node.children.length === 0 &&
        node.attributes.every((attribute) => attribute.kind === 'static')
      );
    }
    return (
      textContextForChild({ kind: 'flow' }, node.tag).kind === 'flow' &&
      !FRAME_BOUNDARY_TAGS.has(node.tag) &&
      node.attributes.every(
        (attribute) =>
          attribute.kind === 'static' ||
          ((attribute.channel === 'class' ||
            (attribute.channel === 'attribute' &&
              attribute.name.toLowerCase().startsWith('data-'))) &&
            refreshes(attribute.expression)),
      ) &&
      canRefreshBranch(state, node.children, records)
    );
  });
}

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
  context: ElementContext,
  retention?: { readonly refreshable: boolean },
  locals?: readonly FunctionModelBranchLocal[],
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
  // Refresh the retained arm's own bindings on keyed reuse.
  const refreshes: LinePart[] = [];
  state.refreshStack.push(refreshes);
  try {
    withGuardLocals(state, locals, records, () => {
      for (const node of prepared) {
        const sink: SinkEntry[] = [];
        emitNode(state, node, sink, records, context);
        appendSinkToArray(state, sink, `${INTERNAL_PREFIX}nodes`);
      }
    });
  } finally {
    state.refreshStack.pop();
  }
  if (retention === undefined) {
    push(state, `return ${INTERNAL_PREFIX}nodes;`);
  } else {
    pushParts(state, [
      `return { nodes: ${INTERNAL_PREFIX}nodes, refresh: `,
      ...(retention.refreshable ? ['() => {', ...refreshes, ' }'] : ['null']),
      ' };',
    ]);
  }
  state.scopeVar = outerScope;
  state.textOrdinals = outerOrdinals;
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
    `try { ${state.helpers.use('releaseUnderStructuralScope')}(${ownerVar}); } catch (failure) { ${failureVar} ??= failure; }`,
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
    `try { ${state.helpers.use('releaseUnderStructuralScope')}(${branchOwnerVar}); } catch { /* construction error wins */ }`,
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

export function emitSameArmRefresh(
  state: EmitState,
  anchor: string,
  end: string,
  active: string,
  owner: string,
  branch: string,
  next = `${INTERNAL_PREFIX}next`,
): void {
  push(state, `if (${next} === ${active} && ${branch}?.refresh) {`);
  state.indent += 1;
  // If outside code moved the owned range, rebuild it through the existing
  // placement path. The check never reads or touches the retained controls.
  push(state, `let previous = ${anchor};`);
  push(state, `for (const child of ${branch}.nodes) {`);
  push(state, '  if (previous.nextSibling !== child) { previous = null; break; }');
  push(state, '  previous = child;');
  push(state, '}');
  push(state, `if (previous?.nextSibling === ${end}) {`);
  state.indent += 1;
  push(state, `const branchOwner = ${owner};`);
  push(
    state,
    `try { ${state.helpers.use('runUntracked')}(${branch}.refresh); return; } catch (error) {`,
  );
  state.indent += 1;
  // Keep the original branch error and the same empty, retryable state as a
  // failed rebuild. An authored getter can throw during an in-place refresh.
  push(state, `if (${owner} === branchOwner) {`);
  push(state, `  ${active} = -1; ${owner} = null; ${branch} = null;`);
  push(state, '  try { branchOwner.dispose(true); } catch { /* branch error wins */ }');
  push(state, '}');
  push(state, 'throw error;');
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
}

/**
 * Emit `when`/branch replacement through the M04 disposal mapping.
 */
export function emitCondition(
  state: EmitState,
  node: FunctionModelCondition,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  context: ElementContext,
  templateAnchors?: { readonly anchor: number; readonly end: number; readonly marksVar: string },
  emitBuilder: typeof emitNodesBuilder = emitNodesBuilder,
): void {
  const test = prepareConditionTest(state, node, records, true);
  if (test === null) return;
  const registry = test.registryArms;
  const id = state.counter.value++;
  const anchorVar = `${INTERNAL_PREFIX}whenAnchor${id}`;
  const endVar = `${INTERNAL_PREFIX}whenEnd${id}`;
  const activeVar = `${INTERNAL_PREFIX}whenActive${id}`;
  const ownerVar = `${INTERNAL_PREFIX}whenOwner${id}`;
  const refreshVar = `${INTERNAL_PREFIX}whenRefresh${id}`;
  let consequentFn =
    node.consequent.length > 0 || node.consequentLocals !== undefined
      ? `${INTERNAL_PREFIX}whenThen${id}`
      : null;
  let alternateFn =
    registry === undefined &&
    ((node.alternate !== null && node.alternate.length > 0) || node.alternateLocals !== undefined)
      ? `${INTERNAL_PREFIX}whenElse${id}`
      : null;
  let consequentArgs = '';
  let alternateArgs = '';

  const mayRetain = registry === undefined && state.keyedEntry === true;
  const retainThen =
    mayRetain &&
    node.consequentLocals === undefined &&
    consequentFn !== null &&
    canRefreshBranch(state, node.consequent, records);
  const retainElse =
    mayRetain &&
    node.alternateLocals === undefined &&
    alternateFn !== null &&
    canRefreshBranch(state, node.alternate!, records);
  const retainsArm = retainThen || retainElse;
  const branchVar = `${INTERNAL_PREFIX}whenBranch${id}`;

  if (templateAnchors === undefined) {
    push(
      state,
      `const ${anchorVar} = ${state.helpers.use('emitComment')}(${state.helpers.use('MARKERS')}.when);`,
      node.span,
    );
    sink.push({ kind: 'node', name: anchorVar });
  }
  if (registry !== undefined && consequentFn !== null) {
    emitRegistryDispatch(state, consequentFn, registry, 'whenThen', (builder, ref) => {
      emitBuilder(
        state,
        builder,
        nextName(state, 'whenThenScope'),
        [ref],
        records,
        node.span,
        context,
      );
    });
  } else if (consequentFn !== null) {
    emitBuilder(
      state,
      consequentFn,
      `${INTERNAL_PREFIX}whenThenScope${id}`,
      node.consequent,
      records,
      node.span,
      context,
      retainsArm ? { refreshable: retainThen } : undefined,
      node.consequentLocals,
    );
    const shared = state.emission.hoistedBuilders?.get(node.consequent);
    if (shared !== undefined) {
      consequentFn = shared;
      consequentArgs = ', __oe_props, __oe_host';
    }
  }
  if (alternateFn !== null) {
    emitBuilder(
      state,
      alternateFn,
      `${INTERNAL_PREFIX}whenElseScope${id}`,
      node.alternate!,
      records,
      node.span,
      context,
      retainsArm ? { refreshable: retainElse } : undefined,
      node.alternateLocals,
    );
    const shared = state.emission.hoistedBuilders?.get(node.alternate!);
    if (shared !== undefined) {
      alternateFn = shared;
      alternateArgs = ', __oe_props, __oe_host';
    }
  }

  const compact =
    state.emission.compactDom === true &&
    templateAnchors !== undefined &&
    registry === undefined &&
    node.guardSelection === undefined &&
    !retainsArm &&
    !emitsRetentionReleaseText(state) &&
    node.consequentLocals === undefined &&
    node.alternateLocals === undefined;
  if (templateAnchors !== undefined) {
    if (!compact) {
      push(
        state,
        `const ${anchorVar} = ${templateAnchors.marksVar}[${templateAnchors.anchor}];`,
        node.span,
      );
    }
    push(
      state,
      `const ${endVar} = ${templateAnchors.marksVar}[${templateAnchors.end}];`,
      node.span,
    );
  }
  if (compact) {
    const select = alternateFn === null ? ' ? 1 : 0' : ' ? 1 : 2';
    const ownerArg = `${INTERNAL_PREFIX}whenOwnerArg${id}`;
    const nextArg = `${INTERNAL_PREFIX}whenNextArg${id}`;
    const thenCall = consequentFn === null ? '[]' : `${consequentFn}(${ownerArg}${consequentArgs})`;
    const elseCall = alternateFn === null ? '[]' : `${alternateFn}(${ownerArg}${alternateArgs})`;
    pushParts(state, [
      `const ${refreshVar} = ${state.helpers.use('createWhen')}(${state.scopeVar}, ${endVar}, () => (`,
      ...test.parts,
      `)${select}, (${ownerArg}, ${nextArg}) => ${nextArg} === 1 ? ${thenCall} : ${elseCall});`,
    ]);
    push(state, `${refreshVar}(true);`);
  } else {
    push(state, `let ${activeVar} = -1;`);
    push(state, `let ${ownerVar} = null;`);
    if (retainsArm) push(state, `let ${branchVar} = null;`);
    push(state, `function ${refreshVar}(force) {`, node.span);
    state.indent += 1;
    const selectsReturn = registry !== undefined || node.guardSelection !== undefined;
    const returnsIn = (value: string): string =>
      selectsReturn ? `${value} > ${GUARD_FALLTHROUGH}` : `${value} === 1`;
    const select = selectsReturn ? '' : alternateFn === null ? ' ? 1 : 0' : ' ? 1 : 2';
    pushParts(state, [`const ${INTERNAL_PREFIX}next = (`, ...test.parts, `)${select};`]);
    push(state, `if (!force && ${INTERNAL_PREFIX}next === ${activeVar}) return;`);
    if (retainsArm) {
      emitSameArmRefresh(state, anchorVar, endVar, activeVar, ownerVar, branchVar);
      push(state, `${branchVar} = null;`);
    }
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
    const builtVar = retainsArm ? `${INTERNAL_PREFIX}builtBranch` : `${INTERNAL_PREFIX}branchNodes`;
    const empty = retainsArm ? '{ nodes: [], refresh: null }' : '[]';
    push(state, `let ${builtVar};`);
    push(state, `try {`);
    state.indent += 1;
    const mountThen = (arm: string, owner: string): string => {
      if (consequentFn === null) return empty;
      const mount = registry === undefined ? consequentFn : `${consequentFn}[${arm}]`;
      return `${mount}(${owner}${registry === undefined ? consequentArgs : ''})`;
    };
    const thenCall = mountThen(`${INTERNAL_PREFIX}next`, `${INTERNAL_PREFIX}branchOwner`);
    const elseCall =
      alternateFn === null
        ? empty
        : `${alternateFn}(${INTERNAL_PREFIX}branchOwner${alternateArgs})`;
    push(
      state,
      `${builtVar} = ${state.helpers.use('runUntracked')}(() => ${returnsIn(`${INTERNAL_PREFIX}next`)} ? ${thenCall} : ${elseCall});`,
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
    if (retainsArm) push(state, `const ${INTERNAL_PREFIX}branchNodes = ${builtVar}.nodes;`);
    push(
      state,
      `${INTERNAL_PREFIX}branchOwner.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(${INTERNAL_PREFIX}branchNodes));`,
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
    if (retainsArm) push(state, `${branchVar} = ${builtVar};`);
    state.indent -= 1;
    push(state, '}');

    if (templateAnchors === undefined) {
      // Initial branch: build detached, then hand the nodes to the enclosing sink so
      // they land at the anchor position when the mount's node list is inserted.
      const initialOwnerVar = `${INTERNAL_PREFIX}initialOwner${id}`;
      const initialTestVar = `${INTERNAL_PREFIX}initialTest${id}`;
      const initialNodesVar = `${INTERNAL_PREFIX}initialNodes${id}`;
      const initialBuiltVar = retainsArm ? `${INTERNAL_PREFIX}initialBranch${id}` : initialNodesVar;
      push(state, `const ${initialOwnerVar} = ${state.scopeVar}.child();`);
      pushParts(state, [`const ${initialTestVar} = (`, ...test.parts, ');']);
      push(state, `let ${initialBuiltVar};`);
      push(state, `try {`);
      state.indent += 1;
      const initialThen = mountThen(initialTestVar, initialOwnerVar);
      const initialElse =
        alternateFn === null ? empty : `${alternateFn}(${initialOwnerVar}${alternateArgs})`;
      push(
        state,
        `${initialBuiltVar} = ${selectsReturn ? returnsIn(initialTestVar) : initialTestVar} ? ${initialThen} : ${initialElse};`,
      );
      state.indent -= 1;
      push(state, `} catch (error) { ${initialOwnerVar}.dispose(true); throw error; }`);
      if (retainsArm) {
        push(state, `const ${initialNodesVar} = ${initialBuiltVar}.nodes;`);
        push(state, `${branchVar} = ${initialBuiltVar};`);
      }
      push(
        state,
        `${initialOwnerVar}.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(${initialNodesVar}));`,
      );
      push(
        state,
        `${activeVar} = ${selectsReturn ? initialTestVar : `${initialTestVar} ? 1 : ${alternateFn === null ? 0 : 2}`}; ${ownerVar} = ${initialOwnerVar};`,
      );
      if (templateAnchors === undefined) {
        push(
          state,
          `const ${endVar} = ${state.helpers.use('emitComment')}(${state.helpers.use('MARKERS')}.whenEnd);`,
          node.span,
        );
        sink.push({ kind: 'spread', name: initialNodesVar });
        sink.push({ kind: 'node', name: endVar });
      } else {
        push(state, `const ${INTERNAL_PREFIX}parent = ${anchorVar}.parentNode;`);
        push(
          state,
          `if (${INTERNAL_PREFIX}parent !== null) { for (const ${INTERNAL_PREFIX}child of ${initialNodesVar}) ${INTERNAL_PREFIX}parent.insertBefore(${INTERNAL_PREFIX}child, ${endVar}); }`,
        );
      }
    } else {
      push(state, `${refreshVar}(true);`);
    }
  }
  emitDependencySubscriptions(state, test.dependencies, refreshVar, node.span, {
    ignoreSignalValue: true,
  });
  registerRefresh(state, refreshVar);
}
