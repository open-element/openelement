/**
 * Claim one keyed (or unkeyed positional) list (`each` region).
 *
 * Split from `claim-emission.ts` (Alpha18 L1): the entry sync (strict seed +
 * keyed update), the placement/reconcile decision and the list claim itself.
 * The verify order and the fail-closed seed predicate are described on the
 * functions.
 *
 * Re-enters `claim-walk.ts` for its entry template (documented there).
 */

import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type FunctionModelList } from '../../semantic-core/function-frontend.ts';
import {
  LIST_ENTRY_INDEX,
  LIST_ENTRY_MATCHER,
  type EmitState,
  nextName,
  pushParts,
  push,
  type SpanLike,
  originArgs,
  type Dependency,
  emitDependencySubscriptions,
  registerRefresh,
} from './emission.ts';
import { emitEntryBuilder, emitListKeyFunction } from './mount-emission.ts';
import { claimError, claimErrorFrom, prepareClaimSlot } from './claim-cursor.ts';
import { emitClaimEntryBuilder } from './claim-walk.ts';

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
 */
function emitClaimListSync(
  state: EmitState,
  functionName: string,
  entryCreateFn: string,
  endVar: string,
  path: string,
  anchor: SpanLike,
): void {
  push(state, `function ${functionName}(items, keys, previous, strict) {`, anchor);
  state.indent += 1;
  // A supported key is a precondition of every write below. The preflight runs
  // before matching, updates, inserts and placement, so a claimed list that is
  // updated to an unsupported key throws the internal unsupported identity with
  // the claimed DOM, owners and entries untouched. The refresh assignment keeps
  // the previous entry list, so the next legal signal value can recover.
  push(state, 'for (const key of keys) encodeListKey(key);');
  push(state, `const matchEntry = ${LIST_ENTRY_MATCHER}(previous);`);
  push(state, 'const next = [];');
  push(state, 'const used = new Set();');
  push(state, 'for (let index = 0; index < items.length; index++) {');
  state.indent += 1;
  push(state, 'const item = items[index];');
  push(state, 'const key = keys[index];');
  push(state, 'const found = matchEntry(key);');
  push(state, 'if (found !== undefined) {');
  state.indent += 1;
  push(state, 'used.add(found); found.item = item; found.update(item); next.push(found);');
  state.indent -= 1;
  push(state, '} else {');
  state.indent += 1;
  push(state, `const owner = ${state.scopeVar}.child();`);
  push(state, 'let built;');
  push(state, 'try {');
  state.indent += 1;
  push(state, `built = ${entryCreateFn}(owner, item);`);
  state.indent -= 1;
  push(state, '} catch (error) { owner.dispose(true); throw error; }');
  push(state, 'const token = encodeListKey(key);');
  push(state, 'built.nodes.unshift(emitComment(entryKeyMarker(token)));');
  push(state, 'owner.addRangeCleanup(() => removeNodes(built.nodes));');
  push(state, 'next.push({ key, item, owner, nodes: built.nodes, update: built.update });');
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
  push(state, 'for (const entry of previous) if (!used.has(entry)) {');
  state.indent += 1;
  push(
    state,
    `if (strict) throw ${claimError(`server entry key has no client item at ${path}/each`, anchor)};`,
  );
  push(state, 'entry.owner.dispose(true);');
  state.indent -= 1;
  push(state, '}');
  emitClaimListPlacement(state, endVar);
  push(state, 'return next;');
  state.indent -= 1;
  push(state, '}');
}

/**
 * A claimed list may already have been edited outside the runtime. Only trust
 * the previous entry order for minimal placement after checking its live node
 * runs. An intact list with the same order and no insertions needs no placement.
 * Passing an empty previous order lets the shared reconciler repair drift.
 */
function emitClaimListPlacement(state: EmitState, endVar: string): void {
  push(state, `const parent = ${endVar}.parentNode;`);
  push(state, 'if (parent === null) return next;');
  push(state, `let reference = ${endVar};`);
  push(state, 'let nextIndex = next.length - 1;');
  push(state, 'const hasInsertions = next.length > used.size;');
  push(state, 'let reordered = false;');
  push(state, 'let intact = true;');
  push(
    state,
    'verifyOrder: for (let entryIndex = previous.length - 1; entryIndex >= 0; entryIndex--) {',
  );
  state.indent += 1;
  push(state, 'const entry = previous[entryIndex];');
  push(state, 'if (!used.has(entry)) continue;');
  push(state, 'while (hasInsertions && !used.has(next[nextIndex])) nextIndex--;');
  push(state, 'if (entry !== next[nextIndex]) reordered = true;');
  push(state, 'nextIndex--;');
  push(state, 'for (let nodeIndex = entry.nodes.length - 1; nodeIndex >= 0; nodeIndex--) {');
  state.indent += 1;
  push(state, 'const node = entry.nodes[nodeIndex];');
  push(state, 'if (node.parentNode !== parent || node.nextSibling !== reference) {');
  state.indent += 1;
  push(state, 'intact = false;');
  push(state, 'break verifyOrder;');
  state.indent -= 1;
  push(state, '}');
  push(state, 'reference = node;');
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
  push(
    state,
    `if (!intact || reordered || hasInsertions) reconcileEachEntries(next, parent, ${endVar}, intact && reordered ? previous : []);`,
  );
}

/**
 * Claim one keyed (or unkeyed positional) list.
 *
 * Verify order is deliberate: anchor, every `oe:k:` entry and its read-only
 * template adoption, the `oe:/each` end, then one items evaluation and one key
 * evaluation per item. The seed predicate runs before any assignment write or
 * activation; a wire token with more occurrences than the client list, an extra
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
): void {
  const slot = prepareClaimSlot(state, node.items, records);
  if (slot === null) return;
  const here = path;
  const anchorVar = nextName(state, 'eachAnchor');
  push(state, `const ${anchorVar} = ${cursor}.node;`, node.span);
  push(
    state,
    `assertEachAnchor(${anchorVar}, ${JSON.stringify(`${here}/each/anchor`)}${originArgs(node.span)});`,
    node.span,
  );
  push(state, `${cursor}.node = ${anchorVar}.nextSibling;`);
  adopt(anchorVar);

  const entryClaimFn = nextName(state, 'eachEntryClaim');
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
  );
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
    );
  } finally {
    state.listDepth -= 1;
  }
  const keyFn = nextName(state, 'eachKey');
  const keyInfo = emitListKeyFunction(state, keyFn, node, records);
  if (keyInfo === null) return;
  const keyDependencies = keyInfo.dependencies;

  const wireTokensVar = nextName(state, 'eachWireTokens');
  const seededVar = nextName(state, 'eachSeeded');
  push(state, `const ${wireTokensVar} = [];`);
  push(state, `const ${seededVar} = [];`);
  push(state, 'for (;;) {');
  state.indent += 1;
  const markerVar = nextName(state, 'entryMarker');
  push(state, `const ${markerVar} = ${cursor}.node;`);
  const parsedVar = nextName(state, 'entryParsed');
  push(
    state,
    `const ${parsedVar} = ${markerVar} !== null && ${markerVar}.nodeType === 8 ? parseEntryKeyMarker(${markerVar}.nodeValue) : null;`,
  );
  push(state, `if (${parsedVar} === null) break;`);
  const tokenVar = nextName(state, 'entryToken');
  push(
    state,
    `const ${tokenVar} = readEntryKeyMarker(${markerVar}, ${JSON.stringify(`${here}/each/entry`)}${originArgs(node.span)});`,
  );
  push(state, `${cursor}.node = ${markerVar}.nextSibling;`);
  const ownerVar = nextName(state, 'entryOwner');
  push(state, `const ${ownerVar} = ${state.scopeVar}.child();`);
  const builtVar = nextName(state, 'entryBuilt');
  push(state, `let ${builtVar};`);
  push(state, 'try {');
  state.indent += 1;
  push(state, `${builtVar} = ${entryClaimFn}(${ownerVar}, ${cursor}, null);`);
  state.indent -= 1;
  push(state, `} catch (error) { ${ownerVar}.dispose(false); throw error; }`);
  push(
    state,
    `${ownerVar}.addRangeCleanup(() => removeNodes([${markerVar}, ...${builtVar}.nodes]));`,
  );
  const seededEntryVar = nextName(state, 'entry');
  push(
    state,
    `const ${seededEntryVar} = { token: ${tokenVar}, key: null, item: null, assigned: false, owner: ${ownerVar}, nodes: [${markerVar}, ...${builtVar}.nodes], activate: ${builtVar}.activate, update: ${builtVar}.update };`,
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
    `assertEachEndMarker(${cursor}.node, ${JSON.stringify(`${here}/each/end`)}${originArgs(node.span)});`,
    node.span,
  );
  const endVar = nextName(state, 'eachEnd');
  push(state, `const ${endVar} = ${cursor}.node;`);
  push(state, `${cursor}.node = ${endVar}.nextSibling;`);
  adopt(endVar);

  const itemsVar = nextName(state, 'eachItems');
  pushParts(state, [`const ${itemsVar} = (`, { record: slot.record }, ');'], node.span);
  const keysVar = nextName(state, 'eachKeys');
  const tokensVar = nextName(state, 'eachTokens');
  push(state, `const ${keysVar} = [];`);
  push(state, `const ${tokensVar} = [];`);
  push(state, `for (let index = 0; index < ${itemsVar}.length; index++) {`);
  state.indent += 1;
  push(state, `const key = ${keyFn}(${itemsVar}[index], index);`);
  push(state, `${keysVar}.push(key); ${tokensVar}.push(tryEncodeListKey(key));`);
  state.indent -= 1;
  push(state, '}');
  const mismatchVar = nextName(state, 'seedMismatch');
  push(state, `const ${mismatchVar} = entrySeedMismatch(${wireTokensVar}, ${tokensVar});`);
  // The detail stays a generated expression; the origin is still the authored
  // list node, so the strict seed mismatch reports where the list was written.
  const seedDetail = `${mismatchVar} + ${JSON.stringify(` at ${here}/each`)}`;
  push(state, `if (${mismatchVar} !== null) throw ${claimErrorFrom(seedDetail, node.span)};`);
  const seedByToken = nextName(state, 'seedByToken');
  push(state, `const ${seedByToken} = ${LIST_ENTRY_INDEX}(${seededVar}, "token");`);
  push(state, `for (let index = 0; index < ${itemsVar}.length; index++) {`);
  state.indent += 1;
  push(state, `const token = ${tokensVar}[index];`);
  push(state, 'if (token === null) continue;');
  push(state, `const entry = ${seedByToken}.get(token)?.pop();`);
  push(
    state,
    `if (entry !== undefined) { entry.assigned = true; entry.key = ${keysVar}[index]; entry.item = ${itemsVar}[index]; }`,
  );
  state.indent -= 1;
  push(state, '}');
  push(
    state,
    `for (const entry of ${seededVar}) if (!entry.assigned) throw ${claimError(`server entry key has no client item at ${here}/each`, node.span)};`,
  );

  const entriesVar = nextName(state, 'eachEntries');
  push(state, `let ${entriesVar} = [];`);
  const syncFn = nextName(state, 'eachSync');
  emitClaimListSync(state, syncFn, entryCreateFn, endVar, here, node.span);
  const refreshVar = nextName(state, 'eachRefresh');
  push(state, `function ${refreshVar}() {`, node.span);
  state.indent += 1;
  const refreshItemsVar = nextName(state, 'eachItems');
  pushParts(state, [`const ${refreshItemsVar} = (`, { record: slot.record }, ');'], node.span);
  const refreshKeysVar = nextName(state, 'eachKeys');
  push(state, `const ${refreshKeysVar} = [];`);
  push(state, `for (let index = 0; index < ${refreshItemsVar}.length; index++) {`);
  state.indent += 1;
  push(state, `${refreshKeysVar}.push(${keyFn}(${refreshItemsVar}[index], index));`);
  state.indent -= 1;
  push(state, '}');
  push(
    state,
    `${entriesVar} = ${syncFn}(${refreshItemsVar}, ${refreshKeysVar}, ${entriesVar}, false);`,
  );
  state.indent -= 1;
  push(state, '}');

  phase2.push(() => {
    push(state, `for (const entry of ${seededVar}) entry.activate(entry.item);`);
  });
  const subscribed = new Set<string>();
  const uniqueDependencies: Dependency[] = [];
  for (const dependency of [...slot.dependencies, ...keyDependencies]) {
    if (subscribed.has(dependency.name)) continue;
    subscribed.add(dependency.name);
    uniqueDependencies.push(dependency);
  }
  if (uniqueDependencies.length > 0) {
    phase2.push(() => {
      emitDependencySubscriptions(state, uniqueDependencies, refreshVar, node.span);
    });
  }
  phase2.push(() => {
    push(state, `${entriesVar} = ${syncFn}(${itemsVar}, ${keysVar}, ${seededVar}, true);`);
  });
  registerRefresh(state, refreshVar);
}
