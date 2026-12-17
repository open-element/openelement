import { emitLocal } from './setup-emission.ts';
import { GUARD_FALLTHROUGH } from '../../semantic-core/function-model.ts';
/**
 * The dynamic SSR node walk.
 *
 * Split from `server-emission.ts` (Alpha18 L1): `emitDynamicSsrNodes` walks one
 * admitted tree into an output buffer array, dispatching text, fragments,
 * dynamic text, conditions, lists, component references, insertion sites and
 * children projections, and delegates the element case to
 * `server-element.ts`.
 *
 * The walk and the element emitter are recursive by construction: the walk
 * renders an element by calling the element handler, and the element handler
 * renders its children by calling the walk back. That recursion is
 * dependency-injected, never imported — the entry (`server-producer.ts`, the
 * one module that invokes the walk) assembles the `SsrNodeHandlers` table and
 * binds the one `SsrNodeWalk` this module receives as its first parameter, so
 * the static import graph stays one-way (entry -> walk/element -> contract and
 * shared primitives). See `server-walk-contract.ts` for the seam.
 */

import { prepareConditionTest } from './condition-test-emission.ts';
import { withGuardLocals } from './guard-local-emission.ts';
import { bindingKey } from '../../semantic-core/scope-resolution.ts';
import {
  type FunctionModelBranchLocal,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type SlotAnchors,
  normalizeTextRuns,
  textSlotOrdinals,
  textOrdinal,
  emissionNodes,
} from './structure-emission-view.ts';
import { type EmitState } from './emission-state.ts';
import { recordFor, declareReads } from './emission-dependencies.ts';
import { pushParts, nextName, push, diag } from './emission-text.ts';
import { INTERNAL_PREFIX, IDENTIFIER_PATTERN } from './emission-names.ts';
import { emitSsrComponentRef } from './server-component.ts';
import { literalText } from './server-static.ts';
import { closeListInput, openListInput } from './list-input-emission.ts';
import {
  type SsrCompositionGroups,
  type SsrFormContext,
  type SsrNodeHandlers,
} from './server-walk-contract.ts';

/**
 * Walk the admitted M08-1b tree into `outVar`. Returns false for any shape
 * outside the dynamic leaf slice; the caller then emits no `__ssr` rather than
 * a partial producer. The marker rule mirrors `staticSsrNode`: a range
 * interior recurses with markers suppressed, so the SSR output is what the
 * M07b directory parser accepts.
 */
function staticCompositionSlotName(node: FunctionModelNode): string | null {
  if (node.kind !== 'element') return '';
  const slot = node.attributes.find((attribute) => attribute.name.toLowerCase() === 'slot');
  return slot === undefined ? '' : slot.kind === 'static' ? slot.value : null;
}

export function emitDynamicSsrNodes(
  handlers: SsrNodeHandlers,
  state: EmitState,
  nodes: readonly FunctionModelNode[],
  outVar: string,
  markers: boolean,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  slots: SlotAnchors | null,
  slotCaptureVar?: string,
  formContext?: SsrFormContext,
  composition?: SsrCompositionGroups,
): boolean {
  const list = state.emitTextBoundaries ? normalizeTextRuns(nodes) : nodes;
  for (const node of list) {
    // A dynamic condition/list can produce different top-level roots at render
    // time. Keep each selected root as its own group so a static or dynamic
    // `slot` attribute on that root still controls projection into a nested
    // light host. Fragments and control-flow nodes recurse with this context;
    // the root itself is rendered without it so descendants do not become
    // separate projection groups.
    if (
      composition !== undefined &&
      node.kind !== 'fragment' &&
      node.kind !== 'condition' &&
      node.kind !== 'list'
    ) {
      const childHtmlVar = nextName(state, 'nestedChild');
      const childSlotVar = nextName(state, 'nestedChildSlot');
      const staticSlot = staticCompositionSlotName(node);
      push(state, `const ${childHtmlVar} = [];`, node.span);
      push(
        state,
        `let ${childSlotVar} = ${staticSlot === null ? '""' : literalText(staticSlot)};`,
        node.span,
      );
      if (
        !emitDynamicSsrNodes(
          handlers,
          state,
          [node],
          childHtmlVar,
          markers,
          records,
          slots,
          childSlotVar,
          formContext,
        )
      )
        return false;
      const childHtmlTextVar = nextName(state, 'nestedChildText');
      push(state, `const ${childHtmlTextVar} = ${childHtmlVar}.join("");`, node.span);
      push(state, `${outVar}.push(${childHtmlTextVar});`, node.span);
      push(state, `${composition.groups}.push([${childSlotVar}, ${childHtmlTextVar}]);`, node.span);
      continue;
    }
    if (node.kind === 'text') {
      if (formContext?.optionText !== undefined) {
        push(state, `${formContext.optionText}.push(${literalText(node.value)});`, node.span);
      }
      push(
        state,
        `${outVar}.push(${state.helpers.use('escapeText')}(${literalText(node.value)}));`,
        node.span,
      );
      continue;
    }
    if (node.kind === 'fragment') {
      if (
        !emitDynamicSsrNodes(
          handlers,
          state,
          node.children,
          outVar,
          markers,
          records,
          slots,
          slotCaptureVar,
          formContext,
          composition,
        )
      )
        return false;
      continue;
    }
    if (node.kind === 'dynamic-text') {
      const record = recordFor(state, node.expression, records);
      if (record === null || !declareReads(state, record)) return false;
      const ordinal = textOrdinal(state, node);
      if (ordinal === null) return false;
      const optionTextCaptureVar = formContext?.optionText;
      const textValueVar =
        optionTextCaptureVar === undefined ? undefined : nextName(state, 'ssrTextValue');
      if (textValueVar !== undefined) {
        pushParts(
          state,
          [`const ${textValueVar} = ${state.helpers.use('displayValue')}((`, { record }, '));'],
          node.span,
        );
        push(state, `${optionTextCaptureVar}.push(${textValueVar});`, node.span);
      }
      push(
        state,
        `${outVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('textSlotMarker')}(${ordinal})), "-->");`,
        node.span,
      );
      if (textValueVar !== undefined) {
        push(
          state,
          `${outVar}.push(${state.helpers.use('escapeText')}(${textValueVar}));`,
          node.span,
        );
      } else {
        pushParts(
          state,
          [
            `${outVar}.push(${state.helpers.use('escapeText')}(${state.helpers.use('displayValue')}((`,
            { record },
            '))));',
          ], // displayValue((expr))
          node.span,
        );
      }
      push(
        state,
        `${outVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('textSlotMarker')}(${ordinal}, true)), "-->");`,
        node.span,
      );
      continue;
    }
    if (node.kind === 'condition') {
      const test = prepareConditionTest(state, node, records, false);
      if (test === null) return false;
      // Evaluate the test once per __ssr call. The branch selection is a
      // request-time fact, so a static branch body still needs this producer.
      const testVar = nextName(state, 'whenTest');
      pushParts(state, [`const ${testVar} = (`, ...test.parts, ');'], node.span);
      // Keep the control markers in `outVar`, the caller's raw fallback bytes.
      // A selected branch may project roots into different slot parents, so a
      // single when range cannot be copied into the expanded groups safely.
      push(
        state,
        `${outVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('MARKERS')}.when), "-->");`,
        node.span,
      );
      const renderBranch = (
        nodes: readonly FunctionModelNode[],
        locals?: readonly FunctionModelBranchLocal[],
      ) => {
        const ordinals = state.textOrdinals;
        const prepared = emissionNodes(state, nodes);
        state.textOrdinals = textSlotOrdinals(prepared);
        const emitted = withGuardLocals(state, locals, records, () =>
          emitDynamicSsrNodes(
            handlers,
            state,
            prepared,
            outVar,
            markers,
            records,
            slots,
            slotCaptureVar,
            formContext,
            composition,
          ),
        );
        state.textOrdinals = ordinals;
        return emitted;
      };
      if (test.registryArms !== undefined) {
        push(state, `switch (${testVar}) {`, node.span);
        state.indent += 1;
        for (const [arm, ref] of test.registryArms) {
          push(state, `case ${arm}: {`, ref.span);
          state.indent += 1;
          if (!renderBranch([ref])) return false;
          push(state, 'break;');
          state.indent -= 1;
          push(state, '}');
        }
        state.indent -= 1;
        push(state, '}', node.span);
      } else {
        push(
          state,
          `if (${testVar}${node.guardSelection === undefined ? '' : ` > ${GUARD_FALLTHROUGH}`}) {`,
          node.span,
        );
        state.indent += 1;
        if (!renderBranch(node.consequent, node.consequentLocals)) return false;
        state.indent -= 1;
        push(state, '} else {', node.span);
        state.indent += 1;
        if (
          node.alternate !== null &&
          (node.alternate.length > 0 || node.alternateLocals !== undefined) &&
          !renderBranch(node.alternate, node.alternateLocals)
        ) {
          return false;
        }
        state.indent -= 1;
        push(state, '}', node.span);
      }
      push(
        state,
        `${outVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('MARKERS')}.whenEnd), "-->");`,
        node.span,
      );
      continue;
    }
    if (node.kind === 'list') {
      const itemsRecord = recordFor(state, node.items, records);
      if (itemsRecord === null || !declareReads(state, itemsRecord)) return false;
      if (!IDENTIFIER_PATTERN.test(node.parameter) || node.parameter.startsWith(INTERNAL_PREFIX)) {
        return false;
      }
      const itemsVar = nextName(state, 'eachItems');
      pushParts(state, [`const ${itemsVar} = (`, { record: itemsRecord }, ');'], node.span);
      // List and entry markers remain in `outVar`, which is also the raw
      // unexpanded fallback. Projected groups are individual slot-owned roots;
      // placing one each range around roots in different slots would split its
      // start/end markers across unrelated parent nodes.
      push(
        state,
        `${outVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('MARKERS')}.each), "-->");`,
        node.span,
      );
      const indexVar = nextName(state, 'eachIndex');
      state.helpers.registerEntry(node);
      const itemVar = node.parameter;
      openListInput(state, node, itemsVar, itemVar, indexVar);
      const outerEntryName = state.entryNames.has(node.parameter);
      state.entryNames.add(node.parameter);
      // A19-01: the authored index parameter is entry-local in SSR too.
      const outerIndexName =
        node.indexParameter !== undefined && state.entryNames.has(node.indexParameter);
      if (node.indexParameter !== undefined) {
        state.entryNames.add(node.indexParameter);
        push(state, `const ${node.indexParameter} = ${indexVar};`);
      }
      const outerGuardLocals = state.guardLocals;
      const entryLocals = node.locals ?? [];
      if (entryLocals.length > 0) {
        state.guardLocals = new Set([
          ...(outerGuardLocals ?? []),
          ...entryLocals.map((local) => bindingKey(local.binding)),
        ]);
      }
      for (const local of entryLocals) {
        const record = recordFor(state, local.initializer, records);
        if (record !== null && declareReads(state, record)) {
          emitLocal(state, local.binding.name, record, local.span);
        }
      }
      const tokenVar = nextName(state, 'eachToken');
      if (node.key !== null) {
        const keyRecord = recordFor(state, node.key, records);
        if (keyRecord === null || !declareReads(state, keyRecord)) {
          if (!outerEntryName) state.entryNames.delete(node.parameter);
          if (node.indexParameter !== undefined && !outerIndexName) {
            state.entryNames.delete(node.indexParameter);
          }
          state.guardLocals = outerGuardLocals;
          return false;
        }
        pushParts(
          state,
          [
            `const ${tokenVar} = ${state.helpers.use('encodeListKey')}((`,
            { record: keyRecord },
            '));',
          ],
          node.key.span,
        );
      } else {
        // Unkeyed lists keep mount's positional key contract (index is the key).
        push(
          state,
          `const ${tokenVar} = ${state.helpers.use('encodeListKey')}(${indexVar});`,
          node.span,
        );
      }
      push(
        state,
        `${outVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('entryKeyMarker')}(${tokenVar})), "-->");`,
        node.span,
      );
      const outerOrdinals = state.textOrdinals;
      const prepared = emissionNodes(state, node.template);
      state.textOrdinals = textSlotOrdinals(prepared);
      // Component references here read props from this entry's bindings.
      state.listDepth += 1;
      const entriesEmitted = emitDynamicSsrNodes(
        handlers,
        state,
        prepared,
        outVar,
        markers,
        records,
        slots,
        slotCaptureVar,
        formContext,
        composition,
      );
      state.listDepth -= 1;
      state.textOrdinals = outerOrdinals;
      if (!outerEntryName) state.entryNames.delete(node.parameter);
      if (node.indexParameter !== undefined && !outerIndexName) {
        state.entryNames.delete(node.indexParameter);
      }
      state.guardLocals = outerGuardLocals;
      if (!entriesEmitted) return false;
      closeListInput(state, node);
      push(
        state,
        `${outVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('MARKERS')}.eachEnd), "-->");`,
        node.span,
      );
      continue;
    }
    if (node.kind === 'component-ref') {
      if (formContext?.select !== undefined || formContext?.optionText !== undefined) {
        diag(
          state,
          'OEIR_LEAF_UNSUPPORTED_NODE',
          'a controlled select cannot determine option selectedness across a component reference',
          node.span,
        );
        return false;
      }
      if (!emitSsrComponentRef(state, node, outVar, records)) return false;
      continue;
    }
    if (node.kind === 'insertion-site') {
      if (formContext?.select !== undefined || formContext?.optionText !== undefined) {
        diag(
          state,
          'OEIR_LEAF_UNSUPPORTED_NODE',
          'a controlled select cannot determine option selectedness across a reusable JSX value',
          node.span,
        );
        return false;
      }
      if (!state.declaredRecipeIds.has(node.recipeId)) {
        diag(
          state,
          'OEIR_LEAF_UNSUPPORTED_RECIPE',
          `insertion site '${node.recipeId}' does not target a direct component-local JSX initializer; only those values are reusable recipes in this slice`,
          node.span,
        );
        return false;
      }
      const renderRecipe = state.ssrRecipeVars.get(node.recipeId);
      if (renderRecipe === undefined) {
        diag(
          state,
          'OEIR_LEAF_MISSING_RECIPE',
          `insertion site '${node.recipeId}' has no emitted SSR render function (the value is not reachable from any admitted root)`,
          node.span,
        );
        return false;
      }
      push(state, `${outVar}.push(${renderRecipe}());`, node.span);
      continue;
    }
    if (node.kind === 'children-projection') {
      if (formContext?.select !== undefined || formContext?.optionText !== undefined) {
        diag(
          state,
          'OEIR_LEAF_UNSUPPORTED_NODE',
          'a controlled select cannot determine option selectedness across children projection',
          node.span,
        );
        return false;
      }
      if (state.recipeDepth > 0) {
        diag(
          state,
          'OEIR_LEAF_UNSUPPORTED_NODE',
          `children projection inside a reusable JSX value body is outside the M06b2a slice: the projection would need the recipe instance scope, which exists only at insertion time`,
          node.span,
        );
        return false;
      }
      if (state.ssrChildrenRenderVar === null) {
        diag(
          state,
          'OEIR_LEAF_MISSING_CHILDREN',
          'children projection has no server children renderer (internal model mismatch)',
          node.span,
        );
        return false;
      }
      push(state, `${outVar}.push(${state.ssrChildrenRenderVar}());`, node.span);
      continue;
    }
    if (node.kind !== 'element') return false;
    if (
      !handlers.element(state, node, outVar, markers, records, slots, slotCaptureVar, formContext)
    )
      return false;
  }
  return true;
}
