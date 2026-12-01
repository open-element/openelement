/**
 * The claim walk hub: node dispatch plus the chunk builders it recurses into.
 *
 * Split from `claim-emission.ts` (Alpha18 L1). `emitClaimInto` is the one
 * node-kind dispatch of the claim phase; the condition-branch and list-entry
 * builders are the two chunk scopes that re-enter it.
 *
 * This module is mutually recursive with `claim-condition.ts`,
 * `claim-list.ts` and `claim-composition.ts` by construction: the walk calls a
 * family handler and the handler calls the walk back for its children. Every
 * direction is a hoisted `function` declaration called at EMIT time, never at
 * module evaluation, so the ESM cycle carries no initialization hazard.
 */

import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type FunctionModelNode } from '../../semantic-core/function-frontend.ts';
import {
  type EmitState,
  nextName,
  push,
  type SpanLike,
  originArgs,
  CONSUMED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
  recordFor,
  declareReads,
} from './emission.ts';
import { emitClaimAttributeWrite } from './claim-attribute-write.ts';
import {
  emissionNodes,
  textSlotOrdinals,
  normalizeTextRuns,
  textOrdinal,
  directoryParentAllowed,
  staticElementDirectory,
} from './structure.ts';
import { clientOnlyAttributeAdmitted, emitClientOnlyInstall } from './mount-emission.ts';
import {
  emitClaimChildrenProjection,
  emitClaimComponentRef,
  emitClaimInsertion,
} from './claim-composition.ts';
import { emitConditionClaim } from './claim-condition.ts';
import {
  emitClaimCursorEnd,
  emitClaimMismatch,
  emitClaimSlot,
  emitClaimTake,
  emitPhase2Steps,
  prepareClaimSlot,
} from './claim-cursor.ts';
import { emitClaimList } from './claim-list.ts';
import {
  emitClaimElementNamespace,
  emitClaimHtmlNamespace,
  emitClaimStaticAttributeSeed,
  emitClaimTextSlotWrite,
  emitClaimedDirectory,
} from './claim-node-write.ts';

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
 * is the explicit parameter, so the shared-cursor mode is disabled while its
 * body is emitted; the caller passes either a local cursor object or the
 * module-level shared cursor object.
 */
export function emitClaimConditionBranchBuilder(
  state: EmitState,
  functionName: string,
  scopeParam: string,
  cursorParam: string,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  path: string,
  anchor: SpanLike,
): void {
  push(state, `function ${functionName}(${scopeParam}, ${cursorParam}) {`, anchor);
  state.indent += 1;
  const outerScope = state.scopeVar;
  const outerOrdinals = state.textOrdinals;
  const outerShared = state.claimCursorShared;
  const outerActivation = state.claimActivationVar;
  state.scopeVar = scopeParam;
  state.claimCursorShared = false;
  // This chunk's own phase 2 belongs to the returned `activate` closure: it is
  // called by the enclosing condition step after branch structure was adopted,
  // so it must not append to the module activation queue.
  state.claimActivationVar = null;
  const prepared = emissionNodes(state, nodes);
  state.textOrdinals = textSlotOrdinals(prepared);
  const nodesVar = nextName(state, 'branchNodes');
  push(state, `const ${nodesVar} = [];`);
  const phase2: Array<() => void> = [];
  emitClaimInto(
    state,
    prepared,
    cursorParam,
    path,
    records,
    phase2,
    (name) => {
      push(state, `${nodesVar}.push(${name});`);
    },
    (name, condition) => {
      push(state, `if (${condition}) ${nodesVar}.push(${name});`);
    },
    'null',
    false,
  );
  push(state, 'function activate() {');
  state.indent += 1;
  emitPhase2Steps(state, phase2);
  state.indent -= 1;
  push(state, '}');
  push(state, `return { nodes: ${nodesVar}, activate };`);
  state.textOrdinals = outerOrdinals;
  state.claimCursorShared = outerShared;
  state.claimActivationVar = outerActivation;
  state.scopeVar = outerScope;
  state.indent -= 1;
  push(state, '}');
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
export function emitClaimEntryBuilder(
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
): void {
  push(state, `function ${functionName}(${scopeParam}, ${cursorParam}, ${itemParam}) {`, anchor);
  state.indent += 1;
  const outerScope = state.scopeVar;
  const outerOrdinals = state.textOrdinals;
  const outerShared = state.claimCursorShared;
  const outerActivation = state.claimActivationVar;
  const outerEntry = state.claimEntry;
  state.scopeVar = scopeParam;
  state.claimCursorShared = false;
  state.claimActivationVar = null;
  const entry = { refreshes: [] as string[], activate: [] as Array<() => void> };
  state.claimEntry = entry;
  const outerEntryName = state.entryNames.has(itemName);
  state.entryNames.add(itemName);
  const prepared = emissionNodes(state, nodes);
  state.textOrdinals = textSlotOrdinals(prepared);
  const nodesVar = nextName(state, 'entryNodes');
  push(state, `const ${nodesVar} = [];`);
  push(state, `let ${itemName} = ${itemParam};`);
  const phase2: Array<() => void> = [];
  emitClaimInto(
    state,
    prepared,
    cursorParam,
    path,
    records,
    phase2,
    (name) => push(state, `${nodesVar}.push(${name});`),
    (name, condition) => push(state, `if (${condition}) ${nodesVar}.push(${name});`),
    'null',
    false,
  );
  // The slot refreshes are emitted at the builder scope, not inside `activate`;
  // `update(next)` must be able to call the same closures after rebinding item.
  emitPhase2Steps(state, phase2);
  push(state, 'function activate(next) {');
  state.indent += 1;
  push(state, `${itemName} = next;`);
  for (const step of entry.activate) step();
  state.indent -= 1;
  push(state, '}');
  const update = [`${itemName} = next;`, ...entry.refreshes.map((name) => `${name}(true);`)].join(
    ' ',
  );
  push(state, `return { nodes: ${nodesVar}, activate, update(next) { ${update} } };`);
  if (!outerEntryName) state.entryNames.delete(itemName);
  state.textOrdinals = outerOrdinals;
  state.claimCursorShared = outerShared;
  state.claimActivationVar = outerActivation;
  state.claimEntry = outerEntry;
  state.scopeVar = outerScope;
  state.indent -= 1;
  push(state, '}');
}

export function emitClaimInto(
  state: EmitState,
  nodes: readonly FunctionModelNode[],
  cursor: string,
  path: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  phase2: Array<() => void>,
  adopt: (name: string) => void,
  adoptIf: (name: string, condition: string) => void,
  parentExpr: string,
  collect: boolean,
  namespace: 'html' | 'svg' = 'html',
): void {
  const list = state.emitTextBoundaries ? normalizeTextRuns(nodes) : nodes;
  list.forEach((node, index) => {
    if (state.diagnostics.length > 0) return;
    const here = `${path}/${index}`;
    if (node.kind === 'condition') {
      emitConditionClaim(state, node, cursor, here, records, phase2, adopt);
      return;
    }
    if (node.kind === 'list') {
      emitClaimList(state, node, cursor, here, records, phase2, adopt);
      return;
    }
    if (node.kind === 'fragment') {
      emitClaimInto(
        state,
        node.children,
        cursor,
        here,
        records,
        phase2,
        adopt,
        adoptIf,
        parentExpr,
        collect,
        namespace,
      );
      return;
    }
    if (node.kind === 'insertion-site') {
      emitClaimInsertion(state, node, parentExpr, collect);
      return;
    }
    if (node.kind === 'children-projection') {
      emitClaimChildrenProjection(state, node, parentExpr, collect);
      return;
    }
    if (node.kind === 'component-ref') {
      emitClaimComponentRef(state, node, records, parentExpr, collect, cursor);
      return;
    }
    if (node.kind === 'text') {
      const name = nextName(state, 'text');
      emitClaimTake(state, cursor, name, here, node.span);
      emitClaimMismatch(
        state,
        `${name}.nodeType !== 3 || ${name}.nodeValue !== ${JSON.stringify(node.value)}`,
        `static text at ${here}`,
        node.span,
      );
      adopt(name);
      return;
    }
    if (node.kind === 'dynamic-text') {
      const slot = prepareClaimSlot(state, node.expression, records);
      if (slot === null) return;
      const ordinal = textOrdinal(state, node);
      if (ordinal === null) return;
      const start = nextName(state, 'textStart');
      emitClaimTake(state, cursor, start, `${here}/text-start`, node.span);
      push(
        state,
        `assertTextSlotMarker(${start}, ${ordinal}, false, ${JSON.stringify(`${here}/text-start`)}${originArgs(node.span)});`,
        node.span,
      );
      const slotText = nextName(state, 'slotText');
      push(state, `let ${slotText} = null;`);
      const maybeText = nextName(state, 'maybeText');
      push(state, `const ${maybeText} = ${cursor}.node;`);
      push(state, `if (${maybeText} !== null && ${maybeText}.nodeType === 3) {`);
      push(state, `  ${slotText} = ${maybeText};`);
      push(state, `  ${cursor}.node = ${maybeText}.nextSibling;`);
      push(state, `}`);
      const end = nextName(state, 'textEnd');
      emitClaimTake(state, cursor, end, `${here}/text-end`, node.span);
      push(
        state,
        `assertTextSlotMarker(${end}, ${ordinal}, true, ${JSON.stringify(`${here}/text-end`)}${originArgs(node.span)});`,
        node.span,
      );
      adopt(start);
      adoptIf(slotText, `${slotText} !== null`);
      adopt(end);
      phase2.push(() =>
        emitClaimSlot(state, slot.dependencies, node.span, () =>
          emitClaimTextSlotWrite(state, slotText, end, slot.record),
        ),
      );
      return;
    }
    if (node.kind === 'element') {
      const name = nextName(state, 'el');
      // alpha16 nested-expansion: a dash tag is a NESTED custom-element host,
      // exactly as in the SSR producer. Its tag carries runtime-managed
      // attributes the parent never authored, and when the render expanded a
      // LIGHT-root child its children are that child's region — so both facts
      // route through the host-aware runtime predicates below.
      const isNestedHost = node.tag.includes('-');
      emitClaimTake(state, cursor, name, here, node.span);
      emitClaimMismatch(
        state,
        `${name}.nodeType !== 1 || String(${name}.localName || ${name}.tagName || "").toLowerCase() !== ${JSON.stringify(node.tag)}`,
        `expected element '${node.tag}' at ${here}`,
        node.span,
      );
      const elementNamespace = node.tag === 'svg' ? 'svg' : namespace;
      if (elementNamespace === 'svg') {
        emitClaimElementNamespace(state, name, 'svg', here, node.span);
      } else if (namespace === 'svg') {
        // HTML inside an SVG subtree (`foreignObject`): the element itself is
        // HTML, but its ancestors are legitimately SVG, so the own-namespace
        // rule applies instead of the ancestor walk.
        emitClaimElementNamespace(state, name, 'html', here, node.span);
      } else {
        emitClaimHtmlNamespace(state, name, here, node.span);
      }
      emitClaimStaticAttributeSeed(state, name, node.attributes, here, node.span, isNestedHost);
      for (const attribute of node.attributes) {
        if (attribute.kind === 'static') continue;
        if (attribute.kind === 'dynamic' && CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
          continue;
        }
        if (attribute.kind === 'dynamic' && CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
          if (!clientOnlyAttributeAdmitted(state, node.tag, attribute.name, attribute.span)) {
            return;
          }
          const record = recordFor(state, attribute.expression, records);
          if (record === null || !declareReads(state, record)) return;
          const elementName = name;
          const clientAttribute = attribute;
          phase2.push(() => emitClientOnlyInstall(state, elementName, clientAttribute, record));
          continue;
        }
        const slot = prepareClaimSlot(state, attribute.expression, records);
        if (slot === null) return;
        const attributeName = attribute.name;
        const channel = attribute.channel;
        const span = attribute.span;
        const accessor = attribute.accessor ?? '';
        const adoptsInputValue =
          elementNamespace === 'html' &&
          node.tag === 'input' &&
          channel === 'property' &&
          attributeName === 'value';
        phase2.push(() =>
          emitClaimSlot(
            state,
            slot.dependencies,
            span,
            (inputValueClaim) =>
              emitClaimAttributeWrite(
                state,
                name,
                attributeName,
                channel,
                slot.record,
                span,
                inputValueClaim,
                accessor,
              ),
            adoptsInputValue,
          ),
        );
      }
      const ranges = directoryParentAllowed(node.tag)
        ? staticElementDirectory(node.children)
        : null;
      const emitClaimChildren = (): void => {
        if (ranges !== null) {
          emitClaimedDirectory(state, name, ranges);
          return;
        }
        const childCursor = nextName(state, 'cursor');
        push(state, `const ${childCursor} = { node: ${name}.firstChild };`);
        const saved = state.claimCursorShared ? nextName(state, 'savedCursor') : null;
        // Shared-cursor interiors are a `try` block. Child node bindings are
        // block-scoped, so their refresh closures must be emitted in that same
        // block; flushing them on the parent phase2 would name a binding the
        // refresh cannot see.
        const childPhase2: Array<() => void> = [];
        if (saved !== null) {
          push(state, `const ${saved} = __oe_claimCursor;`);
          push(state, `__oe_claimCursor = ${childCursor};`);
          push(state, 'try {');
          state.indent += 1;
        }
        emitClaimInto(
          state,
          node.children,
          childCursor,
          here,
          records,
          saved !== null ? childPhase2 : phase2,
          () => {},
          () => {},
          name,
          false,
          elementNamespace,
        );
        emitClaimCursorEnd(state, childCursor, here, node.span);
        if (saved !== null) {
          emitPhase2Steps(state, childPhase2);
          state.indent -= 1;
          push(state, `} finally { __oe_claimCursor = ${saved}; }`);
        }
      };
      if (isNestedHost && node.children.length === 0) {
        // A childless nested host's interior is NOT the parent's to claim:
        //   - an expanded LIGHT-root child wrote its content as this element's
        //     children (`data-oe-light` is the ownership marker), so the child's
        //     own element claim consumes them and the parent must treat the
        //     interior as opaque;
        //   - with no marker the host owns no light region, so the strict empty
        //     child check stays: a foreign node injected there is still drift.
        emitClaimMismatch(
          state,
          `!isExpandedLightRootHost(${name}) && ${name}.firstChild !== null`,
          `extra node at ${here}`,
          node.span,
        );
      } else if (isNestedHost) {
        // An expanded light child owns its whole interior, including its
        // fallback when the caller produced no visible children. If it received
        // caller content, the shared marker makes both upgrade orders fail
        // closed before either side can claim through the other.
        push(state, `if (isExpandedLightRootHost(${name})) { /* child-owned fallback */ } else {`);
        state.indent += 1;
        emitClaimChildren();
        state.indent -= 1;
        push(state, '}');
      } else if (ranges !== null) {
        emitClaimedDirectory(state, name, ranges);
      } else {
        emitClaimChildren();
      }
      adopt(name);
    }
  });
}
