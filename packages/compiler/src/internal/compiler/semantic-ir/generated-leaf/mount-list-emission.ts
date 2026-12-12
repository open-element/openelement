/** Emit keyed/unkeyed list entries and their in-place reconciliation. */
import { appendSinkToArray, type SinkEntry } from './mount-sink.ts';

import {
  type FunctionModelBranchLocal,
  type FunctionModelNode,
  type FunctionModelList,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { bindingKey } from '../../semantic-core/scope-resolution.ts';
import {
  type EmitState,
  push,
  INTERNAL_PREFIX,
  LIST_ENTRY_MATCHER,
  type SpanLike,
  nextName,
  recordFor,
  declareReads,
  dependencyNames,
  pushParts,
  emitDependencySubscriptions,
  registerRefresh,
  type Dependency,
  IDENTIFIER_PATTERN,
  diag,
} from './emission.ts';
import { type ElementContext, emissionNodes, textSlotOrdinals } from './structure.ts';
import { emitNode } from './mount-dispatch.ts';
import { closeListInput, openListInput } from './list-input-emission.ts';
import {
  emitCurrentEntryNodes,
  emitEntryStartIndex,
  hasStructuralEntrySiblings,
} from './list-entry-placement.ts';

/**
 * A19-01 — the extra facts one list entry builder needs beyond its item: the
 * authored INDEX parameter (`map((item, index) => …)`) and the entry-local const
 * declarations of a block-bodied mapper.
 */
export interface ListEntryFacts {
  readonly indexParam?: string;
  readonly indexName?: string;
  readonly locals?: readonly FunctionModelBranchLocal[];
}

/** The entry facts a list node asks for. */
export function listEntryFacts(node: FunctionModelList): ListEntryFacts {
  return {
    ...(node.indexParameter === undefined
      ? {}
      : { indexParam: `${INTERNAL_PREFIX}eachIndexParam`, indexName: node.indexParameter }),
    ...(node.locals === undefined || node.locals.length === 0 ? {} : { locals: node.locals }),
  };
}

const ENTRY_VALUES = `${INTERNAL_PREFIX}entryValues`;

/** Bind values evaluated with the key to the live entry's refresh closures. */
export function emitEntryLocalBindings(
  state: EmitState,
  locals: readonly FunctionModelBranchLocal[],
  prebound: boolean,
): string[] {
  if (locals.length === 0) return [];
  const names = locals.map(({ binding }) => binding.name);
  push(
    state,
    `let [${names.join(', ')}] = ${ENTRY_VALUES}${prebound ? '' : ' ?? []'};`,
    locals[0]!.span,
  );
  return [`[${names.join(', ')}] = ${ENTRY_VALUES};`];
}

export function entryValuesParameter(locals: readonly FunctionModelBranchLocal[] = []): string {
  return locals.length === 0 ? '' : `, ${ENTRY_VALUES}`;
}

/**
 * Emit the per-entry list builder: binds the authored mapper parameter, builds
 * the entry's detached nodes on the entry owner scope and returns an `update`
 * hook so a keyed reuse re-evaluates the entry's refresh closures in place
 * (DOM identity is preserved; per-read props replacement stays M06b/M07).
 */
export function emitEntryBuilder(
  state: EmitState,
  functionName: string,
  scopeParam: string,
  itemParam: string,
  itemName: string,
  hasKey: boolean,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  anchor: SpanLike,
  context: ElementContext,
  entry: ListEntryFacts = {},
): void {
  const { indexName, indexParam, locals } = entry;
  const hasIndex = indexName !== undefined && indexParam !== undefined;
  push(
    state,
    `function ${functionName}(${scopeParam}, ${itemParam}${hasIndex ? `, ${indexParam}` : ''}${entryValuesParameter(locals)}) {`,
    anchor,
  );
  state.indent += 1;
  const outerScope = state.scopeVar;
  const outerOrdinals = state.textOrdinals;
  const outerKeyedEntry = state.keyedEntry;
  const outerGuardLocals = state.guardLocals;
  const outerShadowsMath = state.claimShadowsMath;
  state.scopeVar = scopeParam;
  state.keyedEntry = hasKey;
  // Save/restore rather than add/delete: a nested list entry may shadow the same
  // mapper name, and deleting it on the way out would hide the outer entry-local
  // reads (refresh registration and `declareReads` both consult this set).
  const outerEntryNames = state.entryNames.has(itemName);
  state.entryNames.add(itemName);
  const outerIndexName = hasIndex && state.entryNames.has(indexName);
  if (hasIndex) state.entryNames.add(indexName);
  if (locals !== undefined && locals.length > 0) {
    state.guardLocals = new Set([
      ...(outerGuardLocals ?? []),
      ...locals.map((local) => bindingKey(local.binding)),
    ]);
    state.claimShadowsMath =
      outerShadowsMath === true || locals.some(({ binding }) => binding.name === 'Math');
  }
  // Every generated builder is its own text chunk: entry-local ordinals restart
  // at 0 and top-level static runs use the normalized view the claim/SSR walk
  // consumes. Mount, claim-create and SSR all go through this same chunk view.
  const prepared = emissionNodes(state, nodes);
  state.textOrdinals = textSlotOrdinals(prepared);
  push(state, `const ${INTERNAL_PREFIX}nodes = [];`);
  push(state, `let ${itemName} = ${itemParam};`);
  if (hasIndex) push(state, `let ${indexName} = ${indexParam};`);
  const collector: string[] = [];
  state.refreshStack.push(collector);
  const rebindLocals = emitEntryLocalBindings(state, locals ?? [], true);
  for (const node of prepared) {
    const sink: SinkEntry[] = [];
    emitNode(state, node, sink, records, context);
    appendSinkToArray(state, sink, `${INTERNAL_PREFIX}nodes`);
  }
  // Without the SSR wire a direct nested list can grow past its original last
  // child. Close this entry's owned run so the parent can locate its live end.
  if (!state.emitTextBoundaries && hasStructuralEntrySiblings(prepared)) {
    push(
      state,
      `${INTERNAL_PREFIX}nodes.push(${state.helpers.use('emitComment')}(${state.helpers.use('MARKERS')}.eachEnd));`,
      anchor,
    );
  }
  state.refreshStack.pop();
  if (!outerEntryNames) state.entryNames.delete(itemName);
  if (hasIndex && !outerIndexName) state.entryNames.delete(indexName);
  state.guardLocals = outerGuardLocals;
  state.claimShadowsMath = outerShadowsMath;
  const rebind = [
    `${itemName} = next;`,
    ...(hasIndex ? [`${indexName} = nextIndex;`] : []),
    ...rebindLocals,
  ];
  const updateBody = [...rebind, ...collector.map((name) => `${name}(true);`)].join(' ');
  push(
    state,
    `return { nodes: ${INTERNAL_PREFIX}nodes, update(next${hasIndex ? ', nextIndex' : ''}${entryValuesParameter(locals)}) { ${updateBody} } };`,
  );
  state.textOrdinals = outerOrdinals;
  state.scopeVar = outerScope;
  state.keyedEntry = outerKeyedEntry;
  state.indent -= 1;
  push(state, '}');
}

/**
 * Emit one list key thunk. Unkeyed lists keep the mount contract: the key is
 * the item index, a finite number, so claim/SSR encode the same positional
 * identity rather than inventing a second unkeyed rule. The mapper parameter is
 * entry-local while the key record is validated; outer reads remain tracked.
 */
export function emitListKeyFunction(
  state: EmitState,
  keyFn: string,
  node: FunctionModelList,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  propDriven: boolean,
): { readonly dependencies: readonly Dependency[] } | null {
  if (node.locals !== undefined) {
    return emitListEntryPreparation(state, keyFn, node, records, propDriven);
  }
  if (node.key !== null) {
    const keyRecord = recordFor(state, node.key, records);
    if (keyRecord === null) return null;
    const outerKeyEntryName = state.entryNames.has(node.parameter);
    state.entryNames.add(node.parameter);
    const outerKeyIndexName =
      node.indexParameter !== undefined && state.entryNames.has(node.indexParameter);
    if (node.indexParameter !== undefined) state.entryNames.add(node.indexParameter);
    const declared = declareReads(state, keyRecord);
    const keyDeps = declared ? dependencyNames(state, keyRecord, propDriven) : null;
    if (!outerKeyEntryName) state.entryNames.delete(node.parameter);
    if (node.indexParameter !== undefined && !outerKeyIndexName) {
      state.entryNames.delete(node.indexParameter);
    }
    if (keyDeps === null) return null;
    pushParts(
      state,
      [
        `function ${keyFn}(${INTERNAL_PREFIX}eachItem, ${INTERNAL_PREFIX}eachIndex) { const ${node.parameter} = ${INTERNAL_PREFIX}eachItem;` +
          (node.indexParameter === undefined
            ? ''
            : ` const ${node.indexParameter} = ${INTERNAL_PREFIX}eachIndex;`) +
          ' return (',
        { record: keyRecord },
        '); }',
      ],
      node.key.span,
    );
    return { dependencies: keyDeps };
  }
  push(
    state,
    `function ${keyFn}(${INTERNAL_PREFIX}eachItem, ${INTERNAL_PREFIX}eachIndex) { return ${INTERNAL_PREFIX}eachIndex; }`,
    node.span,
  );
  return { dependencies: [] };
}

/**
 * Evaluate the callback's consts before its key. Mount, adoption and refresh
 * consume the same values for this occurrence, including any initializer effects.
 */
function emitListEntryPreparation(
  state: EmitState,
  functionName: string,
  node: FunctionModelList,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  propDriven: boolean,
): { readonly dependencies: readonly Dependency[] } | null {
  const locals = node.locals ?? [];
  const outerGuardLocals = state.guardLocals;
  state.guardLocals = new Set([
    ...(outerGuardLocals ?? []),
    ...locals.map(({ binding }) => bindingKey(binding)),
  ]);
  const names = [
    node.parameter,
    ...(node.indexParameter === undefined ? [] : [node.indexParameter]),
  ];
  const newNames = names.filter((name) => !state.entryNames.has(name));
  newNames.forEach((name) => state.entryNames.add(name));
  const index = node.indexParameter ?? `${INTERNAL_PREFIX}eachIndex`;
  push(state, `function ${functionName}(${node.parameter}, ${index}) {`, node.span);
  state.indent += 1;
  try {
    const dependencies: Dependency[] = [];
    for (const local of locals) {
      const name = local.binding.name;
      if (!IDENTIFIER_PATTERN.test(name) || name.startsWith(INTERNAL_PREFIX)) {
        diag(
          state,
          'OEIR_LEAF_INVALID_BINDING',
          `binding '${name}' is not a usable identifier`,
          local.span,
        );
        return null;
      }
      const record = recordFor(state, local.initializer, records);
      if (record === null || !declareReads(state, record)) return null;
      const localDeps = dependencyNames(state, record, propDriven);
      if (localDeps === null) return null;
      dependencies.push(...localDeps);
      pushParts(state, [`const ${name} = (`, { record }, ');'], local.span);
    }
    const values = locals.map(({ binding }) => binding.name).join(', ');
    if (node.key === null) {
      push(state, `return { key: ${index}, values: [${values}] };`);
    } else {
      const record = recordFor(state, node.key, records);
      if (record === null || !declareReads(state, record)) return null;
      const keyDeps = dependencyNames(state, record, propDriven);
      if (keyDeps === null) return null;
      dependencies.push(...keyDeps);
      pushParts(state, ['return { key: (', { record }, `), values: [${values}] };`], node.key.span);
    }
    return { dependencies };
  } finally {
    state.indent -= 1;
    push(state, '}');
    state.guardLocals = outerGuardLocals;
    newNames.forEach((name) => state.entryNames.delete(name));
  }
}

/** Emit `each`/map reconciliation with per-entry owners, keys and in-place updates. */
export function emitList(
  state: EmitState,
  node: FunctionModelList,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  context: ElementContext,
): void {
  const itemsRecord = recordFor(state, node.items, records);
  if (itemsRecord === null || !declareReads(state, itemsRecord)) return;
  const dependencies = dependencyNames(state, itemsRecord);
  if (dependencies === null) return;
  if (!IDENTIFIER_PATTERN.test(node.parameter) || node.parameter.startsWith(INTERNAL_PREFIX)) {
    diag(
      state,
      'OEIR_LEAF_INVALID_BINDING',
      `list mapper parameter '${node.parameter}' is not usable`,
      node.span,
    );
    return;
  }
  const id = state.counter.value++;
  const anchorVar = `${INTERNAL_PREFIX}eachAnchor${id}`;
  const entriesVar = `${INTERNAL_PREFIX}eachEntries${id}`;
  const entryFn = `${INTERNAL_PREFIX}eachEntry${id}`;
  const keyFn = `${INTERNAL_PREFIX}eachKey${id}`;
  const refreshVar = `${INTERNAL_PREFIX}eachRefresh${id}`;

  push(
    state,
    `const ${anchorVar} = ${state.helpers.use('emitComment')}(${state.helpers.use('MARKERS')}.each);`,
    node.span,
  );
  sink.push({ kind: 'node', name: anchorVar });
  // Claim/SSR adds a list-level end and a per-entry key. Mount-only structural
  // entries use their own placement closure in emitEntryBuilder.
  const wire = state.emitTextBoundaries;
  const endVar = `${INTERNAL_PREFIX}eachEnd${id}`;
  if (wire)
    push(
      state,
      `const ${endVar} = ${state.helpers.use('emitComment')}(${state.helpers.use('MARKERS')}.eachEnd);`,
      node.span,
    );
  push(state, `let ${entriesVar} = [];`);
  state.listDepth += 1;
  try {
    emitEntryBuilder(
      state,
      entryFn,
      `${INTERNAL_PREFIX}eachScope${id}`,
      `${INTERNAL_PREFIX}eachItem${id}`,
      node.parameter,
      node.key !== null,
      node.template,
      records,
      node.span,
      context,
      listEntryFacts(node),
    );
  } finally {
    state.listDepth -= 1;
  }

  const keyInfo = emitListKeyFunction(
    state,
    keyFn,
    node,
    records,
    dependencies.some(({ fromProps }) => fromProps),
  );
  if (keyInfo === null) return;
  const keyDependencies: readonly Dependency[] = keyInfo.dependencies;

  push(state, `function ${refreshVar}() {`, node.span);
  state.indent += 1;
  pushParts(state, [`const ${INTERNAL_PREFIX}items = (`, { record: itemsRecord }, ');']);
  push(state, `const ${INTERNAL_PREFIX}previous = ${entriesVar};`);
  state.helpers.needsListMatching = true;
  push(
    state,
    `const ${INTERNAL_PREFIX}matchEntry = ${LIST_ENTRY_MATCHER}(${INTERNAL_PREFIX}previous);`,
  );
  const entryStarts = hasStructuralEntrySiblings(node.template)
    ? emitEntryStartIndex(state, `${INTERNAL_PREFIX}previous`)
    : null;
  push(state, `const ${INTERNAL_PREFIX}next = [];`);
  const item = `${INTERNAL_PREFIX}item`;
  const index = `${INTERNAL_PREFIX}index`;
  const key = `${INTERNAL_PREFIX}key`;
  const values = `${INTERNAL_PREFIX}values`;
  const pendingOwner = `${INTERNAL_PREFIX}pendingOwner`;
  const owner = `${INTERNAL_PREFIX}owner`;
  const entryArgs = `${item}${node.indexParameter === undefined ? '' : `, ${index}`}${node.locals === undefined ? '' : `, ${values}`}`;
  const keyBinding = node.locals === undefined ? key : `{ key: ${key}, values: ${values} }`;
  push(state, `let ${pendingOwner};`);
  push(state, 'try {');
  state.indent += 1;
  openListInput(state, node, `${INTERNAL_PREFIX}items`, item, index);
  push(state, `const ${keyBinding} = ${keyFn}(${item}, ${index});`);
  push(
    state,
    `const ${INTERNAL_PREFIX}found = ${INTERNAL_PREFIX}matchEntry(${INTERNAL_PREFIX}key);`,
  );
  push(state, `if (${INTERNAL_PREFIX}found !== undefined) {`);
  state.indent += 1;
  push(
    state,
    `${INTERNAL_PREFIX}found.item = ${INTERNAL_PREFIX}item; ${INTERNAL_PREFIX}found.update(${entryArgs}); ${INTERNAL_PREFIX}next.push(${INTERNAL_PREFIX}found);`,
  );
  if (entryStarts !== null)
    emitCurrentEntryNodes(state, `${INTERNAL_PREFIX}found`, entryStarts, wire ? endVar : 'null');
  state.indent -= 1;
  push(state, `} else {`);
  state.indent += 1;
  push(state, `const ${owner} = ${pendingOwner} = ${state.scopeVar}.child();`);
  push(state, `const ${INTERNAL_PREFIX}built = ${entryFn}(${owner}, ${entryArgs});`);
  if (wire) {
    // One marker per entry, created exactly when the entry is created and
    // unshifted into its node list so it moves/disposes with it. The token is a
    // string comparison input, never decoded; an unsupported runtime key keeps
    // mount tolerant with the mount-only `u` payload.
    const tokenVar = nextName(state, 'token');
    push(
      state,
      `const ${tokenVar} = ${state.helpers.use('tryEncodeListKey')}(${INTERNAL_PREFIX}key);`,
    );
    push(
      state,
      `${INTERNAL_PREFIX}built.nodes.unshift(${state.helpers.use('emitComment')}(${state.helpers.use('entryKeyMarker')}(${tokenVar})));`,
    );
  }
  push(
    state,
    `${INTERNAL_PREFIX}owner.addRangeCleanup(() => removeNodes(${INTERNAL_PREFIX}built.nodes));`,
  );
  push(
    state,
    `const ${INTERNAL_PREFIX}entry = { key: ${INTERNAL_PREFIX}key, item: ${INTERNAL_PREFIX}item, owner: ${INTERNAL_PREFIX}owner, nodes: ${INTERNAL_PREFIX}built.nodes, update: ${INTERNAL_PREFIX}built.update };`,
  );
  push(state, `${INTERNAL_PREFIX}next.push(${INTERNAL_PREFIX}entry);`);
  push(state, `${pendingOwner} = undefined;`);
  state.indent -= 1;
  push(state, `}`);
  closeListInput(state, node);
  state.indent -= 1;
  push(state, '} catch (error) {');
  state.indent += 1;
  // A later row can throw after an earlier new row opened subscriptions.
  // Release the unfinished row and then the completed new rows in reverse.
  // Without the matcher's set, reused entries are the unchanged prefix.
  push(
    state,
    `const disposeStaged = (owner) => { try { owner.dispose(true); } catch { /* Preserve the original error. */ } };`,
  );
  push(state, `if (${pendingOwner} !== undefined) disposeStaged(${pendingOwner});`);
  push(state, `const used = ${INTERNAL_PREFIX}matchEntry.used;`);
  push(state, `for (let index = ${INTERNAL_PREFIX}next.length - 1; index >= 0; index--) {`);
  state.indent += 1;
  push(state, `const entry = ${INTERNAL_PREFIX}next[index];`);
  push(
    state,
    `if (!(used?.has(entry) ?? entry === ${INTERNAL_PREFIX}previous[index])) disposeStaged(entry.owner);`,
  );
  state.indent -= 1;
  push(state, '}');
  push(state, 'throw error;');
  state.indent -= 1;
  push(state, '}');
  push(state, `const ${INTERNAL_PREFIX}used = ${INTERNAL_PREFIX}matchEntry.used;`);
  push(
    state,
    `if ((${INTERNAL_PREFIX}used?.size ?? ${INTERNAL_PREFIX}next.length) < ${INTERNAL_PREFIX}previous.length) {`,
  );
  state.indent += 1;
  push(
    state,
    `for (let ${INTERNAL_PREFIX}index = ${INTERNAL_PREFIX}used === undefined ? ${INTERNAL_PREFIX}next.length : 0; ${INTERNAL_PREFIX}index < ${INTERNAL_PREFIX}previous.length; ${INTERNAL_PREFIX}index++) {`,
  );
  state.indent += 1;
  push(
    state,
    `const ${INTERNAL_PREFIX}entry = ${INTERNAL_PREFIX}previous[${INTERNAL_PREFIX}index];`,
  );
  push(
    state,
    `if (!${INTERNAL_PREFIX}used?.has(${INTERNAL_PREFIX}entry)) ${INTERNAL_PREFIX}entry.owner.dispose(true);`,
  );
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, `}`);
  push(state, `const ${INTERNAL_PREFIX}parent = ${anchorVar}.parentNode;`);
  push(state, `if (${INTERNAL_PREFIX}parent !== null) {`);
  state.indent += 1;
  // A18-02 order-unchanged fast path: when `next` is element-wise identical to
  // `previous` and every entry's first node is attached to this parent, the
  // placement outcome is "no moves" by construction — the LIS rule leaves every
  // attached unchanged entry exactly where it is. Skip ONLY the previousNodes
  // set / tail scan and the reconcile call; detached nodes, reorders, and
  // insert/remove fall back to the full placement path below. This is the same
  // no-op test `reconcileEachEntries` performs first, hoisted so the 1000-entry
  // set and the helper call disappear from an unchanged refresh.
  const unchangedOrderVar = `${INTERNAL_PREFIX}unchangedOrder`;
  push(
    state,
    `let ${unchangedOrderVar} = ${INTERNAL_PREFIX}next.length === ${INTERNAL_PREFIX}previous.length;`,
  );
  push(state, `if (${unchangedOrderVar}) {`);
  state.indent += 1;
  push(
    state,
    `for (let ${INTERNAL_PREFIX}index = 0; ${INTERNAL_PREFIX}index < ${INTERNAL_PREFIX}next.length; ${INTERNAL_PREFIX}index++) {`,
  );
  state.indent += 1;
  push(state, `const ${INTERNAL_PREFIX}entry = ${INTERNAL_PREFIX}next[${INTERNAL_PREFIX}index];`);
  // `?.` keeps an empty-node entry (no `nodes[0]`) on the conservative path;
  // the helper never treats such an entry as "unchanged" either.
  push(
    state,
    `if (${INTERNAL_PREFIX}entry !== ${INTERNAL_PREFIX}previous[${INTERNAL_PREFIX}index] || ${INTERNAL_PREFIX}entry.nodes[0]?.parentNode !== ${INTERNAL_PREFIX}parent) { ${unchangedOrderVar} = false; break; }`,
  );
  state.indent -= 1;
  push(state, `}`);
  state.indent -= 1;
  push(state, `}`);
  push(state, `if (!${unchangedOrderVar}) {`);
  state.indent += 1;
  // Keyed placement: the list owns the siblings AFTER the anchor. Find the tail
  // reference (first following sibling that is not a current entry node), then
  // hand the placement to the ONE leaf-runtime helper. Its LIS rule leaves the
  // stable chain untouched — an unchanged node (and a focused element inside
  // it) is never re-inserted, and a distant swap moves exactly the swapped
  // entries, where the inline backward walk re-inserted every entry between
  // the swap and the tail (measured 997 of 1000, 2026-11-24).
  if (wire) {
    // The list end is the fixed tail: every entry node belongs before it and a
    // following sibling can never be mistaken for a list node.
    push(state, `const ${INTERNAL_PREFIX}tail = ${endVar};`);
  } else {
    push(state, `const ${INTERNAL_PREFIX}previousNodes = new Set();`);
    push(
      state,
      `for (const ${INTERNAL_PREFIX}entry of ${INTERNAL_PREFIX}previous) for (const ${INTERNAL_PREFIX}node of ${INTERNAL_PREFIX}entry.nodes) ${INTERNAL_PREFIX}previousNodes.add(${INTERNAL_PREFIX}node);`,
    );
    push(state, `let ${INTERNAL_PREFIX}tail = ${anchorVar}.nextSibling;`);
    push(
      state,
      `while (${INTERNAL_PREFIX}tail !== null && ${INTERNAL_PREFIX}previousNodes.has(${INTERNAL_PREFIX}tail)) ${INTERNAL_PREFIX}tail = ${INTERNAL_PREFIX}tail.nextSibling;`,
    );
  }
  push(
    state,
    `${state.helpers.use('reconcileEachEntries')}(${INTERNAL_PREFIX}next, ${INTERNAL_PREFIX}parent, ${INTERNAL_PREFIX}tail, ${INTERNAL_PREFIX}previous);`,
  );
  state.indent -= 1;
  push(state, `}`);
  state.indent -= 1;
  push(state, `}`);
  push(state, `${entriesVar} = ${INTERNAL_PREFIX}next;`);
  state.indent -= 1;
  push(state, '}');

  push(state, `${refreshVar}();`);
  const initialNodesVar = `${INTERNAL_PREFIX}eachInitialNodes${id}`;
  push(state, `const ${initialNodesVar} = [];`);
  push(
    state,
    `for (const ${INTERNAL_PREFIX}entry of ${entriesVar}) for (const ${INTERNAL_PREFIX}node of ${INTERNAL_PREFIX}entry.nodes) ${initialNodesVar}.push(${INTERNAL_PREFIX}node);`,
  );
  sink.push({ kind: 'spread', name: initialNodesVar });
  if (wire) sink.push({ kind: 'node', name: endVar });
  emitDependencySubscriptions(state, [...dependencies, ...keyDependencies], refreshVar, node.span);
  registerRefresh(state, refreshVar);
}
