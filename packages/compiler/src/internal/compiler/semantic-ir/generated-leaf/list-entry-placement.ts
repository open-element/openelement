import { type FunctionModelNode } from '../../semantic-core/function-frontend.ts';
import { type EmitState, LIST_ENTRY_INDEX, nextName, push } from './emission.ts';

/** Marked regions can change an entry's siblings without replacing its boundary nodes. */
export function hasStructuralEntrySiblings(nodes: readonly FunctionModelNode[]): boolean {
  return nodes.some(
    (node) =>
      node.kind === 'condition' ||
      node.kind === 'list' ||
      node.kind === 'component-ref' ||
      (node.kind === 'fragment' && hasStructuralEntrySiblings(node.children)),
  );
}

/** Index this list's outer boundaries by identity, independently of nested key markers. */
export function emitEntryStartIndex(state: EmitState, entries: string): string {
  const starts = nextName(state, 'entryStarts');
  push(
    state,
    `const ${starts} = ${LIST_ENTRY_INDEX}(${entries}.map((entry) => ({ start: entry.nodes[0] })), "start");`,
  );
  return starts;
}

/** Refresh the placement view; teardown still belongs to the original child scopes. */
export function emitCurrentEntryNodes(
  state: EmitState,
  entry: string,
  starts: string,
  tail: string,
): void {
  const first = nextName(state, 'entryFirst');
  const last = nextName(state, 'entryLast');
  const nodes = nextName(state, 'entryRun');
  push(state, `const ${first} = ${entry}.nodes[0], ${last} = ${entry}.nodes.at(-1);`);
  push(state, `if (${first}?.parentNode && ${last}?.parentNode === ${first}.parentNode) {`);
  state.indent += 1;
  push(state, `const ${nodes} = [];`);
  push(
    state,
    `for (let node = ${first}; node !== null && node !== ${tail}; node = node.nextSibling) {`,
  );
  state.indent += 1;
  push(state, `if (node !== ${first} && ${starts}.has(node)) break;`);
  push(state, `${nodes}.push(node);`);
  push(state, `if (node === ${last}) { ${entry}.nodes = ${nodes}; break; }`);
  state.indent -= 1;
  push(state, '}');
  state.indent -= 1;
  push(state, '}');
}

/**
 * A claimed list may already have been edited outside the runtime. Only trust
 * the previous entry order for minimal placement after checking its live node
 * runs. An intact list with the same order and no insertions needs no placement.
 * Passing an empty previous order lets the shared reconciler repair drift.
 */
export function emitClaimListPlacement(state: EmitState, endVar: string): void {
  push(state, `const parent = ${endVar}.parentNode;`);
  push(state, 'if (parent === null) return next;');
  push(state, `let reference = ${endVar};`);
  push(state, 'let nextIndex = next.length - 1;');
  push(state, 'const hasInsertions = next.length > count;');
  push(state, 'let reordered = false;');
  push(state, 'let intact = true;');
  push(
    state,
    `verifyOrder: for (let entryIndex = (used === ${state.helpers.global('undefined')} ? count : previous.length) - 1; entryIndex >= 0; entryIndex--) {`,
  );
  state.indent += 1;
  push(state, 'const entry = previous[entryIndex];');
  push(state, `if (used !== ${state.helpers.global('undefined')}) {`);
  state.indent += 1;
  push(state, 'if (!used.has(entry)) continue;');
  push(state, 'while (hasInsertions && !used.has(next[nextIndex])) nextIndex--;');
  push(state, 'if (entry !== next[nextIndex]) reordered = true;');
  push(state, 'nextIndex--;');
  state.indent -= 1;
  push(state, '}');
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
    `if (!intact || reordered || hasInsertions) ${state.helpers.use('reconcileEachEntries')}(next, parent, ${endVar}, intact && reordered ? previous : []);`,
  );
}
