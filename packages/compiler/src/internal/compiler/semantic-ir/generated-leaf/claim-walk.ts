/**
 * The claim walk hub: the phase's one node-kind dispatch.
 *
 * Split from `claim-emission.ts` (Alpha18 L1). `emitClaimInto` dispatches each
 * node to its family handler and re-enters itself for fragments and element
 * children; the condition-branch and list-entry chunk builders live with their
 * families (`claim-condition.ts`, `claim-list.ts`).
 *
 * The walk and the family modules it dispatches to are recursive by
 * construction: a handler claims its nested children by calling the walk back.
 * That recursion is dependency-injected, never imported — the entry
 * (`claim-emission.ts`) assembles the `ClaimNodeHandlers` table and binds the
 * one `ClaimNodeWalk` this module receives as its first parameter, so the
 * static import graph stays one-way (entry -> families -> contract/shared
 * primitives, and walk -> contract/shared primitives only). See
 * `claim-walk-contract.ts` for the seam.
 */

import { runtimeSignalTracking } from './runtime-signal-slot.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type FunctionModelNode } from '../../semantic-core/function-frontend.ts';
import { type EmitState } from './emission-state.ts';
import { nextName, push, originArgs } from './emission-text.ts';
import {
  CONSUMED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
} from './attribute-channels.ts';
import { recordFor, declareReads } from './emission-dependencies.ts';
import { emitAttributeWrite } from './attribute-write.ts';
import { normalizeTextRuns, textOrdinal } from './structure-emission-view.ts';
import {
  type ElementContext,
  elementContext,
  namespaceCode,
  svgLocalName,
  childContext,
  staticElementDirectory,
} from './structure-directory.ts';
import { clientOnlyAttributeAdmitted, emitClientOnlyInstall } from './mount-emission.ts';
import {
  emitClaimCursorEnd,
  emitClaimMismatch,
  emitClaimSlot,
  emitClaimRuntimeSignalSlot,
  emitClaimTake,
  emitPhase2Steps,
  prepareClaimSlot,
} from './claim-cursor.ts';
import { type ClaimNodeHandlers } from './claim-walk-contract.ts';
import {
  claimedLocalName,
  emitClaimOwnNamespace,
  emitClaimHtmlNamespace,
  emitClaimStaticAttributeSeed,
  emitClaimTextSlotWrite,
  emitClaimedDirectory,
  tryEmitCompactElementClaim,
} from './claim-node-write.ts';

export function emitClaimInto(
  handlers: ClaimNodeHandlers,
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
  context: ElementContext = 'html',
): void {
  const list = state.emitTextBoundaries ? normalizeTextRuns(nodes) : nodes;
  list.forEach((node, index) => {
    if (state.diagnostics.length > 0) return;
    const here = `${path}/${index}`;
    if (node.kind === 'condition') {
      handlers.condition(state, node, cursor, here, records, phase2, adopt, context);
      return;
    }
    if (node.kind === 'list') {
      handlers.list(state, node, cursor, here, records, phase2, adopt, context);
      return;
    }
    if (node.kind === 'fragment') {
      emitClaimInto(
        handlers,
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
        context,
      );
      return;
    }
    if (node.kind === 'insertion-site') {
      handlers.insertion(state, node, parentExpr, collect, context);
      return;
    }
    if (node.kind === 'children-projection') {
      handlers.childrenProjection(state, node, parentExpr, collect);
      return;
    }
    if (node.kind === 'component-ref') {
      handlers.componentRef(state, node, records, parentExpr, collect, cursor, phase2, context);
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
        `${state.helpers.use('assertTextSlotMarker')}(${start}, ${ordinal}, false, ${JSON.stringify(`${here}/text-start`)}${originArgs(node.span, state)});`,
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
        `${state.helpers.use('assertTextSlotMarker')}(${end}, ${ordinal}, true, ${JSON.stringify(`${here}/text-end`)}${originArgs(node.span, state)});`,
        node.span,
      );
      adopt(start);
      adoptIf(slotText, `${slotText} !== null`);
      adopt(end);
      const tracking = runtimeSignalTracking(state, slot.record, records, slot.dependencies);
      if (tracking !== null) {
        phase2.push(() =>
          emitClaimRuntimeSignalSlot(state, slot, tracking, node.span, (value) =>
            emitClaimTextSlotWrite(state, slotText, end, slot.record, value),
          ),
        );
      } else {
        phase2.push(() =>
          emitClaimSlot(state, slot.dependencies, node.span, () =>
            emitClaimTextSlotWrite(state, slotText, end, slot.record),
          ),
        );
      }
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
      const current = elementContext(context, node.tag);
      const ownNamespace =
        current === 'html' || current === 'restricted-html' ? undefined : current;
      const ns = namespaceCode(current, state.hostVar);
      const tag = JSON.stringify(node.tag);
      const adjusted = JSON.stringify(svgLocalName(node.tag));
      const tagExpr =
        current === 'svg'
          ? adjusted
          : (current === 'inherited' || current === 'recipe') && adjusted !== tag
            ? `(${ns} === 1 ? ${adjusted} : ${tag})`
            : tag;
      const usedCompactEl =
        !isNestedHost &&
        tryEmitCompactElementClaim(
          state,
          cursor,
          name,
          tagExpr,
          node.attributes,
          ownNamespace,
          node.children.length === 0,
          here,
          node.span,
        );
      if (!usedCompactEl) {
        emitClaimTake(state, cursor, name, here, node.span);
        emitClaimMismatch(
          state,
          `${name}.nodeType !== 1 || ${claimedLocalName(state, name, ns)} !== ${tagExpr}`,
          `expected element '${node.tag}' at ${here}`,
          node.span,
        );
        if (ownNamespace !== undefined) {
          emitClaimOwnNamespace(state, name, ownNamespace, here, node.span);
        } else {
          emitClaimHtmlNamespace(state, name, here, node.span);
        }
        emitClaimStaticAttributeSeed(state, name, node.attributes, here, node.span, isNestedHost);
      }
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
          phase2.push(() =>
            emitClientOnlyInstall(state, elementName, clientAttribute, record, state.claimEntry),
          );
          continue;
        }
        const slot = prepareClaimSlot(state, attribute.expression, records);
        if (slot === null) return;
        const { span, accessor = '' } = attribute;
        const adoptsInputValue =
          current !== 'svg' &&
          node.tag === 'input' &&
          attribute.channel === 'property' &&
          attribute.name === 'value';
        const tracking = runtimeSignalTracking(state, slot.record, records, slot.dependencies);
        if (tracking !== null) {
          phase2.push(() =>
            emitClaimRuntimeSignalSlot(
              state,
              slot,
              tracking,
              span,
              (value, inputValueClaim) =>
                emitAttributeWrite(
                  state,
                  name,
                  attribute,
                  slot.record,
                  'claim',
                  value,
                  inputValueClaim,
                ),
              adoptsInputValue,
              accessor,
            ),
          );
          continue;
        }
        phase2.push(() =>
          emitClaimSlot(
            state,
            slot.dependencies,
            span,
            (inputValueClaim) =>
              emitAttributeWrite(
                state,
                name,
                attribute,
                slot.record,
                'claim',
                undefined,
                inputValueClaim,
              ),
            adoptsInputValue,
          ),
        );
      }
      const ranges = current === 'html' ? staticElementDirectory(node.children) : null;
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
          handlers,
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
          childContext(current, node.tag),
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
          `!${state.helpers.use('isExpandedLightRootHost')}(${name}) && ${name}.firstChild !== null`,
          `extra node at ${here}`,
          node.span,
        );
      } else if (isNestedHost) {
        // An expanded light child owns its whole interior, including its
        // fallback when the caller produced no visible children. If it received
        // caller content, the shared marker makes both upgrade orders fail
        // closed before either side can claim through the other.
        push(
          state,
          `if (${state.helpers.use('isExpandedLightRootHost')}(${name})) { /* child-owned fallback */ } else {`,
        );
        state.indent += 1;
        emitClaimChildren();
        state.indent -= 1;
        push(state, '}');
      } else if (ranges !== null) {
        emitClaimedDirectory(state, name, ranges);
      } else if (!usedCompactEl || node.children.length > 0) {
        emitClaimChildren();
      }
      adopt(name);
    }
  });
}
