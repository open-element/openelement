/**
 * Claim one keyed (or unkeyed positional) list (`each` region).
 *
 * Split from `claim-emission.ts` (Alpha18 L1): the entry sync (strict seed +
 * keyed update), the placement/reconcile decision and the list claim itself.
 * The verify order and the fail-closed seed predicate are described on the
 * functions.
 *
 * Claims its entry template's children through the injected `ClaimNodeWalk`
 * (see `claim-walk-contract.ts`), never through an import of the walk module.
 */

import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type FunctionModelList,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import {
  LIST_ENTRY_INDEX,
  LIST_ENTRY_MATCHER,
  type EmitState,
  nextName,
  pushParts,
  push,
  type SpanLike,
  originArgs,
  emitDependencySubscriptions,
  registerRefresh,
} from './emission.ts';
import { type ElementContext, emissionNodes, textSlotOrdinals } from './structure.ts';
import {
  emitEntryBuilder,
  emitEntryLocalBindings,
  emitListKeyFunction,
  entryValuesParameter,
  listEntryFacts,
  type ListEntryFacts,
} from './mount-emission.ts';
import { bindingKey } from '../../semantic-core/scope-resolution.ts';
import { claimError, claimErrorFrom, emitPhase2Steps, prepareClaimSlot } from './claim-cursor.ts';
import { type ClaimNodeWalk } from './claim-walk-contract.ts';
import { closeListInput, openListInput } from './list-input-emission.ts';
import {
  emitClaimListPlacement,
  emitCurrentEntryNodes,
  emitEntryStartIndex,
  hasStructuralEntrySiblings,
} from './list-entry-placement.ts';

const GLOBAL_LIST_MIN = 'Math.min(next.length, previous.length)';
const LOCAL_LIST_MIN = '(next.length < previous.length ? next.length : previous.length)';

/** Structural children read entry bindings while verifying the server DOM. */
function needsClaimSeed(nodes: readonly FunctionModelNode[]): boolean {
  return nodes.some(
    (node) =>
      node.kind === 'condition' ||
      node.kind === 'list' ||
      node.kind === 'component-ref' ||
      ((node.kind === 'element' || node.kind === 'fragment') && needsClaimSeed(node.children)),
  );
}

/** A host binding discovered during the walk is hoisted over every claimed list. */
export function avoidShadowedListMinimum(state: EmitState): void {
  for (const index of state.claimListMinLines ?? []) {
    state.lines[index] = state.lines[index]!.replace(GLOBAL_LIST_MIN, LOCAL_LIST_MIN);
  }
}

/**
 * One claim-time keyed sync. `previous` is the seeded list on the strict first
 * call and the live entry list afterwards. Matching keeps mount's
 * `entry.key === key` identity and first-unused occurrence order, so duplicate
 * client keys adopt the wire entry once per occurrence and insert the
 * remainder. The strict call is the seed assignment's defense: an unmatched
 * seeded entry is a mismatch, never a delete. The non-strict refresh disposes
 * removed entries exactly like mount.
 *
 * Every key is preflighted with `encodeListKey` before any mutation, and an
 * inserted entry writes its marker from `encodeListKey`, never the mount-only
 * `u` payload. An unsupported update therefore fails closed with the old DOM,
 * owners and entries intact; the caller's refresh assignment keeps the previous
 * entry list, so a later legal signal value recovers.
 * New entry owners are staged before their builders run. If any operation
 * throws, release those owners (and their detached or newly placed nodes),
 * leaving existing owners to the normal list lifetime. This does not rewind
 * writes from entry updaters that already ran.
 */
function emitClaimListSync(
  state: EmitState,
  functionName: string,
  entryCreateFn: string,
  endVar: string,
  path: string,
  anchor: SpanLike,
  node: FunctionModelList,
): void {
  const fields = listInputFields(node)
    .map((field) => `, ${field}`)
    .join('');
  push(state, `function ${functionName}(inputs, previous, strict) {`, anchor);
  state.indent += 1;
  // A supported key is a precondition of every write below. The preflight runs
  // before matching, updates, inserts and placement, so a claimed list that is
  // updated to an unsupported key throws the internal unsupported identity with
  // the claimed DOM, owners and entries untouched. The refresh assignment keeps
  // the previous entry list, so the next legal signal value can recover.
  push(state, `for (const { key } of inputs) ${state.helpers.use('encodeListKey')}(key);`);
  state.helpers.needsListMatching = true;
  push(state, `const matchEntry = ${LIST_ENTRY_MATCHER}(previous);`);
  const entryStarts = hasStructuralEntrySiblings(node.template)
    ? emitEntryStartIndex(state, 'previous')
    : null;
  push(state, 'const next = [];');
  push(state, 'let staged;');
  push(state, 'try {');
  state.indent += 1;
  push(state, `for (const { item, key${fields} } of inputs) {`);
  state.indent += 1;
  push(state, 'const found = matchEntry(key);');
  push(state, `if (found !== ${state.helpers.global('undefined')}) {`);
  state.indent += 1;
  push(state, `if (!strict) found.update(item${fields}); next.push(found);`);
  if (entryStarts !== null) emitCurrentEntryNodes(state, 'found', entryStarts, endVar);
  state.indent -= 1;
  push(state, '} else {');
  state.indent += 1;
  push(state, `const owner = ${state.scopeVar}.child();`);
  push(state, '(staged ??= []).push(owner);');
  push(state, `const built = ${entryCreateFn}(owner, key, item${fields});`);
  push(state, `const token = ${state.helpers.use('encodeListKey')}(key);`);
  push(
    state,
    `built.nodes.unshift(${state.helpers.use('emitComment')}(${state.helpers.use('entryKeyMarker')}(token)));`,
  );
  push(state, 'const ownedNodes = built.nodes;');
  push(state, `owner.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(ownedNodes));`);
  push(state, 'next.push(built);');
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
  push(state, 'const used = matchEntry.used;');
  const shadowed = state.claimShadowsMath === true || state.entryNames.has('Math');
  if (!shadowed) (state.claimListMinLines ??= []).push(state.lines.length);
  push(state, `const count = used?.size ?? ${shadowed ? LOCAL_LIST_MIN : GLOBAL_LIST_MIN};`);
  push(state, 'if (count < previous.length) {');
  state.indent += 1;
  push(
    state,
    `if (strict) throw ${claimError(state, `server entry key has no client item at ${path}/each`, anchor)};`,
  );
  push(
    state,
    `for (let index = used === ${state.helpers.global('undefined')} ? count : 0; index < previous.length; index++) {`,
  );
  state.indent += 1;
  push(state, 'const entry = previous[index];');
  push(state, 'if (!used?.has(entry)) entry.owner.dispose(true);');
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
  emitClaimListPlacement(state, endVar);
  push(state, 'return next;');
  state.indent -= 1;
  push(state, '} catch (error) {');
  state.indent += 1;
  push(state, 'for (let index = (staged?.length ?? 0) - 1; index >= 0; index--) {');
  state.indent += 1;
  push(state, 'try { staged[index].dispose(true); } catch { /* Preserve the original error. */ }');
  state.indent -= 1;
  push(state, '}');
  push(state, 'throw error;');
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
}

function listInputFields(node: FunctionModelList): string[] {
  return [
    ...(node.indexParameter === undefined ? [] : ['index']),
    ...(node.locals === undefined ? [] : ['values']),
  ];
}

/** Snapshot present items and their authored indexes before matching or touching the DOM. */
function emitClaimListInputs(
  state: EmitState,
  node: FunctionModelList,
  record: LoweredExpressionRecord,
  keyFn: string,
  seed: boolean,
): string {
  const items = nextName(state, 'eachItems');
  const inputs = nextName(state, 'eachInputs');
  pushParts(state, [`const ${items} = (`, { record }, ');'], node.span);
  push(state, `const ${inputs} = [];`);
  openListInput(state, node, items, 'item', 'index');
  const keyBinding = node.locals === undefined ? 'key' : '{ key, values }';
  push(state, `const ${keyBinding} = ${keyFn}(item, index);`);
  const token = seed ? `, token: ${state.helpers.use('tryEncodeListKey')}(key)` : '';
  const fields = listInputFields(node)
    .map((field) => `, ${field}`)
    .join('');
  push(state, `${inputs}.push({ item, key${fields}${token} });`);
  closeListInput(state, node);
  return inputs;
}

/**
 * Claim one keyed (or unkeyed positional) list.
 *
 * A flat template is verified before evaluating the items and keys. A nested
 * condition or list needs its entry bindings during verification, so that
 * path computes the client occurrences after the anchor and uses them during
 * the read-only walk. The seed predicate precedes activation on both paths:
 * a wire token with more occurrences than the client list, an extra
 * wire token or an unsupported wire key leaves the borrowed DOM untouched and
 * opens no subscription. The seed predicate's client-key failure is also the
 * only place an unsupported client key can stop the claim. Each wire occurrence
 * is assigned the next client occurrence of the same token, so duplicates are
 * distinct identities and reorder is grouped per token.
 *
 * Activation is queued on the shared phase-2 path: every seeded entry activates
 * (compare-write refresh + subscriptions), then the list/key outer
 * subscriptions, then one strict sync. A client-more seed inserts after that;
 * reorder only moves existing nodes. No seeded node is ever deleted. The strict
 * sync preflights every key with `encodeListKey`, so an unsupported key throws
 * before any DOM write (the claimed `u`-free contract).
 */
export function emitClaimList(
  state: EmitState,
  node: FunctionModelList,
  cursor: string,
  path: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  phase2: Array<() => void>,
  adopt: (name: string) => void,
  context: ElementContext,
  walk: ClaimNodeWalk,
): void {
  const slot = prepareClaimSlot(state, node.items, records);
  if (slot === null) return;
  const here = path;
  const anchorVar = nextName(state, 'eachAnchor');
  push(state, `const ${anchorVar} = ${cursor}.node;`, node.span);
  push(
    state,
    `${state.helpers.use('assertEachAnchor')}(${anchorVar}, ${JSON.stringify(`${here}/each/anchor`)}${originArgs(node.span, state)});`,
    node.span,
  );
  push(state, `${cursor}.node = ${anchorVar}.nextSibling;`);
  adopt(anchorVar);

  const entryClaimFn = nextName(state, 'eachEntryClaim');
  state.helpers.registerEntry(node);
  const entryFacts = listEntryFacts(node);
  const prebound = needsClaimSeed(node.template);
  state.listDepth += 1;
  try {
    emitClaimEntryBuilder(
      state,
      entryClaimFn,
      nextName(state, 'eachEntryClaimScope'),
      cursor,
      nextName(state, 'eachEntryItem'),
      node.parameter,
      node.template,
      records,
      `${here}/each/entry`,
      node.span,
      context,
      walk,
      entryFacts,
      prebound,
    );
  } finally {
    state.listDepth -= 1;
  }
  const entryCreateFn = nextName(state, 'eachEntryCreate');
  state.listDepth += 1;
  try {
    emitEntryBuilder(
      state,
      entryCreateFn,
      nextName(state, 'eachCreateScope'),
      nextName(state, 'eachCreateItem'),
      node.parameter,
      node.key !== null,
      node.template,
      records,
      node.span,
      context,
      entryFacts,
    );
  } finally {
    state.listDepth -= 1;
  }
  const keyFn = nextName(state, 'eachKey');
  const keyInfo = emitListKeyFunction(
    state,
    keyFn,
    node,
    records,
    slot.dependencies.some(({ fromProps }) => fromProps),
  );
  if (keyInfo === null) return;
  const keyDependencies = keyInfo.dependencies;

  const wireTokensVar = nextName(state, 'eachWireTokens');
  const seededVar = nextName(state, 'eachSeeded');
  push(state, `const ${wireTokensVar} = [];`);
  push(state, `const ${seededVar} = [];`);
  let inputsVar = '';
  let tokensVar = '';
  const emitSeedInputs = (): void => {
    inputsVar = emitClaimListInputs(state, node, slot.record, keyFn, true);
    tokensVar = nextName(state, 'eachTokens');
    push(state, `const ${tokensVar} = ${inputsVar}.map(({ token }) => token);`);
  };
  let clientByToken = '';
  if (prebound) {
    emitSeedInputs();
    clientByToken = nextName(state, 'clientByToken');
    push(state, `const ${clientByToken} = ${LIST_ENTRY_INDEX}(${inputsVar}, "token");`);
  }
  push(state, 'for (;;) {');
  state.indent += 1;
  const markerVar = nextName(state, 'entryMarker');
  push(state, `const ${markerVar} = ${cursor}.node;`);
  const parsedVar = nextName(state, 'entryParsed');
  push(
    state,
    `const ${parsedVar} = ${markerVar} !== null && ${markerVar}.nodeType === 8 ? ${state.helpers.use('parseEntryKeyMarker')}(${markerVar}.nodeValue) : null;`,
  );
  push(state, `if (${parsedVar} === null) break;`);
  const tokenVar = nextName(state, 'entryToken');
  push(
    state,
    `const ${tokenVar} = ${parsedVar}.token !== "u" ? ${parsedVar}.token : ${state.helpers.use('readEntryKeyMarker')}(${markerVar}, ${JSON.stringify(`${here}/each/entry`)}${originArgs(node.span, state)});`,
  );
  push(state, `${cursor}.node = ${markerVar}.nextSibling;`);
  let itemArg = 'null';
  const fields = listInputFields(node);
  let args = ', null'.repeat(fields.length);
  if (prebound) {
    const client = nextName(state, 'clientEntry');
    push(state, `const ${client} = ${clientByToken}.get(${tokenVar})?.pop();`);
    const mismatch = `${state.helpers.use('entrySeedMismatch')}([...${wireTokensVar}, ${tokenVar}], ${tokensVar}) + ${JSON.stringify(` at ${here}/each`)}`;
    push(
      state,
      `if (${client} === ${state.helpers.global('undefined')}) throw ${claimErrorFrom(state, mismatch, node.span)};`,
    );
    itemArg = `${client}.item`;
    args = fields.map((field) => `, ${client}.${field}`).join('');
  }
  const ownerVar = nextName(state, 'entryOwner');
  push(state, `const ${ownerVar} = ${state.scopeVar}.child();`);
  const builtVar = nextName(state, 'entryBuilt');
  push(state, `let ${builtVar};`);
  push(state, 'try {');
  state.indent += 1;
  push(state, `${builtVar} = ${entryClaimFn}(${ownerVar}, ${cursor}, ${itemArg}${args});`);
  state.indent -= 1;
  push(state, `} catch (error) { ${ownerVar}.dispose(false); throw error; }`);
  const ownedNodes = nextName(state, 'ownedNodes');
  push(state, `const ${ownedNodes} = [${markerVar}, ...${builtVar}.nodes];`);
  push(
    state,
    `${ownerVar}.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(${ownedNodes}));`,
  );
  const seededEntryVar = nextName(state, 'entry');
  push(
    state,
    `const ${seededEntryVar} = { token: ${tokenVar}, key: null, item: null${fields.map((field) => `, ${field}: null`).join('')}, assigned: false, owner: ${ownerVar}, nodes: ${ownedNodes}, activate: ${builtVar}.activate, update: ${builtVar}.update };`,
  );
  push(state, `${seededVar}.push(${seededEntryVar}); ${wireTokensVar}.push(${tokenVar});`);
  adopt(markerVar);
  const adoptedChildVar = nextName(state, 'entryChild');
  push(state, `for (const ${adoptedChildVar} of ${builtVar}.nodes) {`);
  adopt(adoptedChildVar);
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
  push(
    state,
    `${state.helpers.use('assertEachEndMarker')}(${cursor}.node, ${JSON.stringify(`${here}/each/end`)}${originArgs(node.span, state)});`,
    node.span,
  );
  const endVar = nextName(state, 'eachEnd');
  push(state, `const ${endVar} = ${cursor}.node;`);
  push(state, `${cursor}.node = ${endVar}.nextSibling;`);
  adopt(endVar);

  if (!prebound) emitSeedInputs();
  const mismatchVar = nextName(state, 'seedMismatch');
  push(
    state,
    `const ${mismatchVar} = ${state.helpers.use('entrySeedMismatch')}(${wireTokensVar}, ${tokensVar});`,
  );
  // The detail stays a generated expression; the origin is still the authored
  // list node, so the strict seed mismatch reports where the list was written.
  const seedDetail = `${mismatchVar} + ${JSON.stringify(` at ${here}/each`)}`;
  push(
    state,
    `if (${mismatchVar} !== null) throw ${claimErrorFrom(state, seedDetail, node.span)};`,
  );
  const seedByToken = nextName(state, 'seedByToken');
  push(state, `const ${seedByToken} = ${LIST_ENTRY_INDEX}(${seededVar}, "token");`);
  push(
    state,
    `for (const { token, key, item${fields.map((field) => `, ${field}`).join('')} } of ${inputsVar}) {`,
  );
  state.indent += 1;
  push(state, 'if (token === null) continue;');
  push(state, `const entry = ${seedByToken}.get(token)?.pop();`);
  push(
    state,
    `if (entry !== ${state.helpers.global('undefined')}) { entry.assigned = true; entry.key = key; entry.item = item;${fields.map((field) => ` entry.${field} = ${field};`).join('')} }`,
  );
  state.indent -= 1;
  push(state, '}');
  push(
    state,
    `for (const entry of ${seededVar}) if (!entry.assigned) throw ${claimError(state, `server entry key has no client item at ${here}/each`, node.span)};`,
  );

  const entriesVar = nextName(state, 'eachEntries');
  push(state, `let ${entriesVar} = [];`);
  const syncFn = nextName(state, 'eachSync');
  emitClaimListSync(state, syncFn, entryCreateFn, endVar, here, node.span, node);
  const refreshVar = nextName(state, 'eachRefresh');
  push(state, `function ${refreshVar}() {`, node.span);
  state.indent += 1;
  const refreshInputs = emitClaimListInputs(state, node, slot.record, keyFn, false);
  push(state, `${entriesVar} = ${syncFn}(${refreshInputs}, ${entriesVar}, false);`);
  state.indent -= 1;
  push(state, '}');

  const entry = state.claimEntry;
  const activation = entry?.activate ?? phase2;
  activation.push(() => {
    push(
      state,
      `for (const entry of ${seededVar}) { entry.activate(entry.item${fields.map((field) => `, entry.${field}`).join('')}); entry.item = null;${node.locals === undefined ? '' : ' entry.values = null;'} }`,
    );
  });
  const combinedDependencies = [...slot.dependencies, ...keyDependencies];
  if (combinedDependencies.length > 0) {
    activation.push(() => {
      emitDependencySubscriptions(state, combinedDependencies, refreshVar, node.span);
    });
  }
  activation.push(() => {
    push(state, `${entriesVar} = ${syncFn}(${inputsVar}, ${seededVar}, true);`);
  });
  entry?.refreshes.push(refreshVar);
  registerRefresh(state, refreshVar);
}

/**
 * One list-entry claim chunk. The walk is read-only: it adopts the entry's
 * existing marker/content through the shared cursor and creates no DOM node,
 * opens no subscription and writes no value. Every dynamic slot becomes a
 * named refresh at this function's scope (zero-dependency slots included), so
 * `update(next)` can rebind the mapper parameter and re-render the same nodes
 * (the M06b2c entry-local rule). `activate(next)` rebinds the item, runs the
 * compare-write refresh once and opens the entry-local subscriptions; the
 * enclosing claim calls it only from the activation phase.
 */
function emitClaimEntryBuilder(
  state: EmitState,
  functionName: string,
  scopeParam: string,
  cursorParam: string,
  itemParam: string,
  itemName: string,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  path: string,
  anchor: SpanLike,
  context: ElementContext,
  walk: ClaimNodeWalk,
  entry: ListEntryFacts = {},
  prebound = false,
): void {
  const { indexName, indexParam, locals } = entry;
  const hasIndex = indexName !== undefined && indexParam !== undefined;
  const params = `${itemParam}${hasIndex ? `, ${indexParam}` : ''}${entryValuesParameter(locals)}`;
  push(state, `function ${functionName}(${scopeParam}, ${cursorParam}, ${params}) {`, anchor);
  state.indent += 1;
  const outerScope = state.scopeVar;
  const outerOrdinals = state.textOrdinals;
  const outerShared = state.claimCursorShared;
  const outerActivation = state.claimActivationVar;
  const outerAdopted = state.claimAdoptedVar;
  const outerEntry = state.claimEntry;
  const outerGuardLocals = state.guardLocals;
  const outerShadowsMath = state.claimShadowsMath;
  state.scopeVar = scopeParam;
  state.claimCursorShared = false;
  state.claimActivationVar = null;
  const entryState = { refreshes: [] as string[], activate: [] as Array<() => void> };
  state.claimEntry = entryState;
  const outerEntryName = state.entryNames.has(itemName);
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
  const prepared = emissionNodes(state, nodes);
  state.textOrdinals = textSlotOrdinals(prepared);
  const nodesVar = nextName(state, 'entryNodes');
  const directComponent = prepared.some(({ kind }) => kind === 'component-ref');
  if (directComponent) state.claimAdoptedVar = nodesVar;
  push(state, `const ${nodesVar} = [];`);
  push(state, `let ${itemName} = ${itemParam};`);
  if (hasIndex) push(state, `let ${indexName} = ${indexParam};`);
  const rebindLocals = emitEntryLocalBindings(state, locals ?? [], prebound);
  const phase2: Array<() => void> = [];
  walk(
    state,
    prepared,
    cursorParam,
    path,
    records,
    phase2,
    (name) => push(state, `${nodesVar}.push(${name});`),
    (name, condition) => push(state, `if (${condition}) ${nodesVar}.push(${name});`),
    directComponent ? `(${cursorParam}.node?.parentNode ?? null)` : 'null',
    directComponent,
    context,
  );
  // The slot refreshes are emitted at the builder scope, not inside `activate`;
  // `update(next)` must be able to call the same closures after rebinding item.
  emitPhase2Steps(state, phase2);
  const rebind = [
    `${itemName} = ${itemParam};`,
    ...(hasIndex ? [`${indexName} = ${indexParam};`] : []),
    ...rebindLocals,
  ].join(' ');
  const activate = nextName(state, 'entryActivate');
  push(state, `function ${activate}(${prebound ? '' : params}) {`);
  state.indent += 1;
  if (!prebound) push(state, rebind);
  for (const step of entryState.activate) step();
  state.indent -= 1;
  push(state, '}');
  const update = [rebind, ...entryState.refreshes.map((name) => `${name}(true);`)].join(' ');
  push(
    state,
    `return { nodes: ${nodesVar}, activate: ${activate}, update(${params}) { ${update} } };`,
  );
  if (!outerEntryName) state.entryNames.delete(itemName);
  if (hasIndex && !outerIndexName) state.entryNames.delete(indexName);
  state.guardLocals = outerGuardLocals;
  state.claimShadowsMath = outerShadowsMath;
  state.textOrdinals = outerOrdinals;
  state.claimCursorShared = outerShared;
  state.claimActivationVar = outerActivation;
  state.claimAdoptedVar = outerAdopted;
  state.claimEntry = outerEntry;
  state.scopeVar = outerScope;
  state.indent -= 1;
  push(state, '}');
}
