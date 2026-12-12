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
  // Reuse private parameter names for updates. The mapper itself may bind next or nextIndex.
  const params = `${itemParam}${hasIndex ? `, ${indexParam}` : ''}${entryValuesParameter(locals)}`;
  const keyParam = `${INTERNAL_PREFIX}eachEntryKey`;
  push(state, `function ${functionName}(${scopeParam}, ${keyParam}, ${params}) {`, anchor);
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
  const entryNodes = `${INTERNAL_PREFIX}nodes`;
  const singleElement = prepared.length === 1 && prepared[0]!.kind === 'element';
  if (!singleElement) push(state, `const ${entryNodes} = [];`);
  push(state, `let ${itemName} = ${itemParam};`);
  if (hasIndex) push(state, `let ${indexName} = ${indexParam};`);
  const collector: string[] = [];
  state.refreshStack.push(collector);
  const rebindLocals = emitEntryLocalBindings(state, locals ?? [], true);
  for (const node of prepared) {
    const sink: SinkEntry[] = [];
    emitNode(state, node, sink, records, context);
    if (singleElement) {
      push(state, `const ${entryNodes} = [${sink.map(({ name }) => name).join(', ')}];`);
    } else appendSinkToArray(state, sink, entryNodes);
  }
  // Without the SSR wire a direct nested list can grow past its original last
  // child. Close this entry's owned run so the parent can locate its live end.
  if (!state.emitTextBoundaries && hasStructuralEntrySiblings(prepared)) {
    push(
      state,
      `${entryNodes}.push(${state.helpers.use('emitComment')}(${state.helpers.use('MARKERS')}.eachEnd));`,
      anchor,
    );
  }
  state.refreshStack.pop();
  if (!outerEntryNames) state.entryNames.delete(itemName);
  if (hasIndex && !outerIndexName) state.entryNames.delete(indexName);
  state.guardLocals = outerGuardLocals;
  state.claimShadowsMath = outerShadowsMath;
  const rebind = [
    `${itemName} = ${itemParam};`,
    ...(hasIndex ? [`${indexName} = ${indexParam};`] : []),
    ...rebindLocals,
  ];
  const updateBody = [...rebind, ...collector.map((name) => `${name}(true);`)].join(' ');
  push(
    state,
    `return { key: ${keyParam}, owner: ${scopeParam}, nodes: ${entryNodes}, update(${params}) { ${updateBody} } };`,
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
  const reservedIndex = node.indexParameter?.startsWith(INTERNAL_PREFIX);
  if (
    reservedIndex ||
    !IDENTIFIER_PATTERN.test(node.parameter) ||
    node.parameter.startsWith(INTERNAL_PREFIX)
  ) {
    diag(
      state,
      'OEIR_LEAF_INVALID_BINDING',
      `list mapper parameter '${reservedIndex ? node.indexParameter : node.parameter}' is not usable`,
      node.span,
    );
    return;
  }
  state.helpers.registerEntry(node);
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
  push(state, `if (${INTERNAL_PREFIX}found !== ${state.helpers.global('undefined')}) {`);
  state.indent += 1;
  push(
    state,
    `${INTERNAL_PREFIX}found.update(${entryArgs}); ${INTERNAL_PREFIX}next.push(${INTERNAL_PREFIX}found);`,
  );
  if (entryStarts !== null)
    emitCurrentEntryNodes(state, `${INTERNAL_PREFIX}found`, entryStarts, wire ? endVar : 'null');
  state.indent -= 1;
  push(state, `} else {`);
  state.indent += 1;
  push(state, `const ${owner} = ${pendingOwner} = ${state.scopeVar}.child();`);
  push(state, `const ${INTERNAL_PREFIX}built = ${entryFn}(${owner}, ${key}, ${entryArgs});`);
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
  // Capture the original nodes before placement replaces the entry's live view.
  // Keep cleanup outside the mapper, whose parameters can include removeNodes.
  const ownedNodes = `${INTERNAL_PREFIX}ownedNodes`;
  push(state, `const ${ownedNodes} = ${INTERNAL_PREFIX}built.nodes;`);
  push(
    state,
    `${owner}.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(${ownedNodes}));`,
  );
  push(state, `${INTERNAL_PREFIX}next.push(${INTERNAL_PREFIX}built);`);
  push(state, `${pendingOwner} = ${state.helpers.global('undefined')};`);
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
  push(
    state,
    `if (${pendingOwner} !== ${state.helpers.global('undefined')}) disposeStaged(${pendingOwner});`,
  );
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
    `for (let ${INTERNAL_PREFIX}index = ${INTERNAL_PREFIX}used === ${state.helpers.global('undefined')} ? ${INTERNAL_PREFIX}next.length : 0; ${INTERNAL_PREFIX}index < ${INTERNAL_PREFIX}previous.length; ${INTERNAL_PREFIX}index++) {`,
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
  // Attached entries in previous order need no placement, even after deletion.
  // Match identities, not keys (duplicates are distinct). Once the length gap
  // is spent, any mismatch needs the normal placement path.
  const previous = `${INTERNAL_PREFIX}previous`;
  const next = `${INTERNAL_PREFIX}next`;
  const gap = `${INTERNAL_PREFIX}gap`;
  const skipped = `${INTERNAL_PREFIX}skipped`;
  const entry = `${INTERNAL_PREFIX}entry`;
  const unchanged = `${INTERNAL_PREFIX}unchangedOrder`;
  push(state, `const ${gap} = ${previous}.length - ${next}.length;`);
  push(state, `let ${unchanged} = ${gap} >= 0;`);
  push(
    state,
    `for (let ${index} = 0, ${skipped} = 0; ${unchanged} && ${index} < ${next}.length; ${index}++) {`,
  );
  state.indent += 1;
  push(state, `const ${entry} = ${next}[${index}];`);
  push(
    state,
    `while (${skipped} < ${gap} && ${previous}[${index} + ${skipped}] !== ${entry}) ${skipped}++;`,
  );
  push(
    state,
    `${unchanged} = ${entry} === ${previous}[${index} + ${skipped}] && ${entry}.nodes[0]?.parentNode === ${INTERNAL_PREFIX}parent;`,
  );
  state.indent -= 1;
  push(state, `}`);
  push(state, `if (!${unchanged}) {`);
  state.indent += 1;
  const tail = `${INTERNAL_PREFIX}tail`;
  if (wire) {
    push(state, `const ${tail} = ${endVar};`);
  } else {
    // A shared last entry extends every increasing chain. If attached, it
    // becomes the backward walk's first reference before the tail is used.
    const last = `${INTERNAL_PREFIX}last`;
    const previousNodes = `${INTERNAL_PREFIX}previousNodes`;
    const child = `${INTERNAL_PREFIX}node`;
    push(state, `let ${tail} = null;`);
    push(state, `const ${last} = ${next}.at(-1);`);
    push(
      state,
      `if (${last} !== ${previous}.at(-1) || ${last}.nodes[0]?.parentNode !== ${INTERNAL_PREFIX}parent) {`,
    );
    state.indent += 1;
    // Otherwise find the first sibling outside this non-wire list.
    push(state, `const ${previousNodes} = new ${state.helpers.global('Set')}();`);
    push(
      state,
      `for (const ${entry} of ${previous}) for (const ${child} of ${entry}.nodes) ${previousNodes}.add(${child});`,
    );
    push(state, `${tail} = ${anchorVar}.nextSibling;`);
    push(
      state,
      `while (${tail} !== null && ${previousNodes}.has(${tail})) ${tail} = ${tail}.nextSibling;`,
    );
    state.indent -= 1;
    push(state, '}');
  }
  push(
    state,
    `${state.helpers.use('reconcileEachEntries')}(${next}, ${INTERNAL_PREFIX}parent, ${tail}, ${previous});`,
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
