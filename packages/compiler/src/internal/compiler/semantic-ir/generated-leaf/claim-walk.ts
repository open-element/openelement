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

import { emitFormSetter, formValue, optionDependencies } from './form-value.ts';
import { svgLocalName } from '../../semantic-core/svg-names.ts';
import { quoteGeneratedJavaScriptValue } from '../../semantic-core/codegen-literals.ts';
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
  childContext,
  staticChildDirectory,
} from './structure-directory.ts';
import { clientOnlyAttributeAdmitted, emitClientOnlyInstall } from './mount-emission.ts';
import {
  emitClaimCursorEnd,
  emitClaimMismatch,
  emitClaimRootCursorEnd,
  emitClaimSlot,
  emitClaimRuntimeSignalSlot,
  emitClaimTake,
  emitPhase2Steps,
  prepareClaimSlot,
} from './claim-cursor.ts';
import { type ClaimNodeHandlers, NO_OP_ADOPT } from './claim-walk-contract.ts';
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
  controlledSelect = false,
  rootOnlyElement = false,
): void {
  // Fragments have no DOM identity. Flatten them into their parent's sibling
  // sequence BEFORE assigning `path` indices so a fragment-rooted component's
  // top-level element sits at the root path `/0` (not `/0/0`), where a root
  // tag mismatch fails closed through the recovery gate's `where !== '/0'`
  // rule. `normalizeTextRuns` already flattens fragments; this branch keeps
  // the same DOM-correct path when text boundary emission is off.
  const flattenFragments = (list: readonly FunctionModelNode[]): FunctionModelNode[] => {
    const flat: FunctionModelNode[] = [];
    const append = (source: readonly FunctionModelNode[]): void => {
      for (const item of source) {
        if (item.kind === 'fragment') append(item.children);
        else flat.push(item);
      }
    };
    append(list);
    return flat;
  };
  const list = state.emitTextBoundaries ? normalizeTextRuns(nodes) : flattenFragments(nodes);
  list.forEach((node, index) => {
    if (state.diagnostics.length > 0) return;
    // Production client bundles only need `/0` for the root element (the
    // fail-closed recovery rule) and short non-root paths for everything
    // else; the full authored path is retained in dev/SSR builds.
    const here =
      state.emission.compactDom === true
        ? path === ''
          ? index === 0
            ? '/0'
            : '/1'
          : '/1'
        : `${path}/${index}`;
    if (node.kind === 'condition') {
      handlers.condition(state, node, cursor, here, records, phase2, adopt, context);
      return;
    }
    if (node.kind === 'list') {
      handlers.list(state, node, cursor, here, records, phase2, adopt, context, controlledSelect);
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
      if (state.emission.compactDom === true) {
        push(
          state,
          `const ${name} = ${state.helpers.use('claimStaticText')}(${cursor}, ${JSON.stringify(node.value)}, ${JSON.stringify(here)});`,
          node.span,
        );
      } else {
        emitClaimTake(state, cursor, name, here, node.span);
        emitClaimMismatch(
          state,
          `${name}.nodeType !== 3 || ${name}.nodeValue !== ${JSON.stringify(node.value)}`,
          `static text at ${here}`,
          node.span,
        );
      }
      adopt(name);
      return;
    }
    if (node.kind === 'dynamic-text') {
      const slot = prepareClaimSlot(state, node.expression, records);
      if (slot === null) return;
      const ordinal = textOrdinal(state, node);
      if (ordinal === null) return;
      const start = nextName(state, 'textStart');
      const slotText = nextName(state, 'slotText');
      const end = nextName(state, 'textEnd');
      if (state.emission.compactDom === true) {
        push(
          state,
          `let [${start}, ${slotText}, ${end}] = ${state.helpers.use('claimTextSlot')}(${cursor}, ${ordinal}, ${JSON.stringify(here)});`,
          node.span,
        );
      } else {
        // The marker assertion also rejects missing nodes. Advance the cursor
        // once, after validating the complete optional-text span.
        push(state, `const ${start} = ${cursor}.node;`);
        push(
          state,
          `${state.helpers.use('assertTextSlotMarker')}(${start}, ${ordinal}, false, ${JSON.stringify(`${here}/text-start`)}${originArgs(node.span, state)});`,
          node.span,
        );
        push(state, `let ${end} = ${start}.nextSibling;`);
        push(state, `let ${slotText} = ${end}?.nodeType === 3 ? ${end} : null;`);
        push(state, `if (${slotText} !== null) ${end} = ${slotText}.nextSibling;`);
        push(
          state,
          `${state.helpers.use('assertTextSlotMarker')}(${end}, ${ordinal}, true, ${JSON.stringify(`${here}/text-end`)}${originArgs(node.span, state)});`,
          node.span,
        );
        push(state, `${cursor}.node = ${end}.nextSibling;`);
      }
      adopt(start);
      adoptIf(slotText, `${slotText} !== null`);
      adopt(end);
      const sharedText = state.sharedBindPlan?.textSlots.get(node);
      if (sharedText !== undefined) {
        state.sharedBindPlan!.targets[sharedText.slot] = slotText;
        state.sharedBindPlan!.targets[sharedText.end] = end;
        return;
      }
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
      const valueAttr = formValue(node);
      const textarea = node.tag === 'textarea' && !!valueAttr;
      const controlledOption = controlledSelect && node.tag === 'option';
      const seed =
        valueAttr || controlledOption
          ? node.attributes.filter(
              (attr) =>
                attr !== valueAttr && !(controlledOption && attr.name.toLowerCase() === 'selected'),
            )
          : node.attributes;
      const usedCompactEl =
        !isNestedHost &&
        tryEmitCompactElementClaim(
          state,
          cursor,
          name,
          tagExpr,
          seed,
          ownNamespace,
          !textarea && node.children.length === 0,
          here,
          node.span,
          controlledOption,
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
        emitClaimStaticAttributeSeed(
          state,
          name,
          seed,
          here,
          node.span,
          isNestedHost,
          controlledOption,
        );
      }
      const sharedElementSlot = state.sharedBindPlan?.elementSlots.get(node);
      if (sharedElementSlot !== undefined) {
        state.sharedBindPlan!.targets[sharedElementSlot] = name;
      }
      // The component's one root element must consume the whole root region
      // before we descend into its children. A root-leading extra node that
      // shares the root tag/seed would otherwise pass `/0` and only fail later
      // at `/0/...`, which the recovery gate treats as a recoverable
      // mid-position mismatch. Checking the root tail here reports it as
      // `extra node at /` (non-`element-tag`) so it fails closed without
      // disturbing mid-position repair inside the real root.
      if (rootOnlyElement) emitClaimRootCursorEnd(state, cursor, node.span);
      // Subscribe after the options so a refresh resolves against the updated list.
      const afterOptions: Array<() => void> = [];
      const options =
        valueAttr && node.tag === 'select' ? optionDependencies(state, node, records) : [];
      const setter =
        valueAttr?.kind === 'dynamic' || options.length
          ? emitFormSetter(state, node, name, true)
          : undefined;
      for (const attribute of valueAttr ? [...seed, valueAttr] : seed) {
        const formSetter = attribute === valueAttr ? setter : undefined;
        if (attribute.kind === 'static') {
          if (formSetter)
            afterOptions.push(() =>
              emitClaimSlot(state, options, attribute.span, () =>
                push(
                  state,
                  `${formSetter}(${quoteGeneratedJavaScriptValue(attribute.value)});`,
                  attribute.span,
                ),
              ),
            );
          continue;
        }
        if (attribute.kind === 'dynamic' && CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
          continue;
        }
        const sharedAttributeSlot = state.sharedBindPlan?.attributeSlots.get(attribute);
        if (sharedAttributeSlot !== undefined) {
          state.sharedBindPlan!.targets[sharedAttributeSlot] = name;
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
        const steps = formSetter && node.tag === 'select' ? afterOptions : phase2;
        const dependencies =
          formSetter && options.length ? [...slot.dependencies, ...options] : slot.dependencies;
        const tracking = runtimeSignalTracking(state, slot.record, records, dependencies);
        if (tracking !== null) {
          steps.push(() =>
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
                  formSetter ?? inputValueClaim,
                ),
              adoptsInputValue,
              accessor,
            ),
          );
          continue;
        }
        steps.push(() =>
          emitClaimSlot(
            state,
            dependencies,
            span,
            (inputValueClaim) =>
              emitAttributeWrite(
                state,
                name,
                attribute,
                slot.record,
                'claim',
                undefined,
                formSetter ?? inputValueClaim,
              ),
            adoptsInputValue,
          ),
        );
      }
      const ranges = current === 'html' ? staticChildDirectory(node) : null;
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
          NO_OP_ADOPT,
          NO_OP_ADOPT,
          name,
          false,
          childContext(current, node.tag),
          node.tag === 'select' ? !!valueAttr : controlledSelect,
        );
        emitClaimCursorEnd(state, childCursor, here, node.span);
        if (saved !== null) {
          emitPhase2Steps(state, childPhase2);
          state.indent -= 1;
          push(state, `} finally { __oe_claimCursor = ${saved}; }`);
        }
      };
      if (textarea) {
        emitClaimMismatch(
          state,
          `${name}.firstChild && (${name}.firstChild.nodeType !== 3 || ${name}.firstChild.nextSibling)`,
          `unexpected textarea content at ${here}`,
          node.span,
        );
      } else if (isNestedHost && node.children.length === 0) {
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
      phase2.push(...afterOptions);
      adopt(name);
    }
  });
}
