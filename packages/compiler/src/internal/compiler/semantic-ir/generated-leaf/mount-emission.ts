/**
 * The mount code generator's dispatch core: one `emitNode` walk over the
 * validated function model, with each cohesive emitter family in a sibling
 * module under the same `mount-` prefix.
 *
 * - `mount-sink.ts` — sink entries and the append helpers;
 * - `mount-dispatch.ts` — the recursive nested-body entry point the branch/
 *   list/recipe families call back through;
 * - `mount-dom-emission.ts` — text writes and event/ref installation;
 * - `mount-when-emission.ts` — conditional branches and nested builders;
 * - `mount-list-emission.ts` — keyed/unkeyed list entries and reconciliation;
 * - `mount-component-ref-emission.ts` — module-local/cross-module component refs;
 * - `mount-recipe-emission.ts` — recipes, insertion sites, children projections,
 *   static directories.
 *
 * The branch/list/recipe modules recurse into nested node bodies through
 * `mount-dispatch.ts`, which owns the one shared entry point and imports no
 * emitter family: this module imports the families, the families import the
 * dispatch module, and the static import graph is a DAG (no symmetric cycle and
 * no module-evaluation-order coupling). This module keeps the dispatcher
 * implementation and binds it in `mount-dispatch.ts` at module evaluation; the
 * module surface stays exactly the one `claim-emission.ts` /
 * `component-emission.ts` already import, re-exported below.
 */

import { emitFormSetter, formValue, optionDependencies } from './form-value.ts';
import { svgLocalName } from '../../semantic-core/svg-names.ts';
import { quoteGeneratedJavaScriptValue } from '../../semantic-core/codegen-literals.ts';
import { type FunctionModelNode } from '../../semantic-core/function-frontend.ts';
import { emitRuntimeSignalSlot, runtimeSignalTracking } from './runtime-signal-slot.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { unsafeStreamFrameAttribute } from '@openelement/protocol/stream-frame-policy';
import { BOOLEAN_ATTRIBUTES } from '../../semantic-core/attribute-classification.ts';
import { type EmitState } from './emission-state.ts';
import {
  push,
  pushParts,
  nextName,
  registerRefresh,
  diag,
  readsEntryLocal,
} from './emission-text.ts';
import {
  recordFor,
  declareReads,
  dependencyNames,
  emitDependencySubscriptions,
} from './emission-dependencies.ts';
import { TAG_PATTERN, SVG_NAMESPACE } from './emission-names.ts';
import {
  CONSUMED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
} from './attribute-channels.ts';
import { emissionNodes, textOrdinal } from './structure-emission-view.ts';
import {
  type ElementContext,
  elementContext,
  namespaceCode,
  childContext,
  staticChildDirectory,
} from './structure-directory.ts';
import { type SinkEntry, appendSinkToElement } from './mount-sink.ts';
import { registerMountDispatcher } from './mount-dispatch.ts';
import {
  emitTextWrite,
  clientOnlyAttributeAdmitted,
  emitClientOnlyInstall,
  attributeAdmitted,
} from './mount-dom-emission.ts';
import { emitAttributeWrite, needsAttributeGuard } from './attribute-write.ts';
import { emitCondition } from './mount-when-emission.ts';
import { emitList } from './mount-list-emission.ts';
import { emitComponentRef } from './mount-component-ref-emission.ts';
import {
  emitInsertionSite,
  emitChildrenProjection,
  emitMountedDirectory,
} from './mount-recipe-emission.ts';

// Only duplicate simple reads. In particular a tagged template must keep one
// call site so its tag sees the same template object on every update.
function simpleEntryRead({ anchors }: LoweredExpressionRecord): boolean {
  return (
    anchors.length > 0 &&
    anchors.every(({ kind }) => kind === 'Identifier' || kind === 'PropertyAccessExpression')
  );
}

export function emitNode(
  state: EmitState,
  node: FunctionModelNode,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  context: ElementContext = 'html',
  controlledSelect = false,
): void {
  const span = node.span;
  if (node.kind === 'text') {
    const varName = nextName(state, 'text');
    push(
      state,
      `const ${varName} = ${state.helpers.global('document')}.createTextNode(${JSON.stringify(node.value)});`,
      node.span,
    );
    sink.push({ kind: 'node', name: varName });
    return;
  }
  if (node.kind === 'fragment') {
    // A fragment is not a directory parent, but it is still inside the caller's
    // range. Dropping the context restores the default and lets that
    // interior emit its own `oe:r` pair. The child list is normalized on the
    // same gate as every other claimable surface.
    for (const child of emissionNodes(state, node.children))
      emitNode(state, child, sink, records, context, controlledSelect);
    return;
  }
  if (node.kind === 'condition') {
    emitCondition(state, node, sink, records, context);
    return;
  }
  if (node.kind === 'list') {
    emitList(state, node, sink, records, context, controlledSelect);
    return;
  }
  if (node.kind === 'element') {
    if (!TAG_PATTERN.test(node.tag)) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_TAG',
        `tag '${node.tag}' is not a plain intrinsic element name`,
        span,
      );
      return;
    }
    const varName = nextName(state, 'el');
    const current = elementContext(context, node.tag);
    const compareEntryDataAttributes =
      state.keyedEntry === true &&
      (current === 'html' || current === 'restricted-html') &&
      !node.tag.includes('-') &&
      !node.attributes.some((attribute) => attribute.name.toLowerCase() === 'is');
    const doc = state.helpers.global('document');
    // The mount host already carries the native ElementCreationOptions field.
    const options = node.tag.includes('-') ? `, ${state.hostVar}` : '';
    const createHtml = `${doc}.createElement(${JSON.stringify(node.tag)}${options})`;
    const createSvg = `${doc}.createElementNS(${JSON.stringify(SVG_NAMESPACE)}, ${JSON.stringify(svgLocalName(node.tag))})`;
    const create =
      current === 'svg'
        ? createSvg
        : current === 'inherited' || current === 'recipe'
          ? `${namespaceCode(current, state.hostVar)} === 1 ? ${createSvg} : ${createHtml}`
          : createHtml;
    const valueAttr = formValue(node);
    const emitChildren = () => {
      const ranges =
        state.emitDirectoryMarkers && current === 'html' ? staticChildDirectory(node) : null;
      if (ranges !== null)
        emitMountedDirectory(state, ranges, records, { kind: 'element', name: varName });
      else {
        const children = childContext(current, node.tag);
        for (const child of emissionNodes(state, node.children)) {
          const childSink: SinkEntry[] = [];
          emitNode(
            state,
            child,
            childSink,
            records,
            children,
            node.tag === 'select' ? !!valueAttr : controlledSelect,
          );
          appendSinkToElement(state, childSink, varName);
        }
      }
    };
    if (
      state.emission.compactDom === true &&
      current === 'html' &&
      !node.tag.includes('-') &&
      valueAttr === undefined &&
      !(
        controlledSelect &&
        node.tag === 'option' &&
        node.attributes.some((attribute) => attribute.name.toLowerCase() === 'selected')
      ) &&
      node.attributes.every((attribute) => attribute.kind === 'static')
    ) {
      const entries: string[] = [];
      for (const attribute of node.attributes) {
        if (!attributeAdmitted(state, attribute, span)) continue;
        if (unsafeStreamFrameAttribute(attribute.name, attribute.value)) {
          diag(
            state,
            'OEIR_LEAF_UNSAFE_ATTRIBUTE',
            `static URL attribute '${attribute.name}' carries a script-bearing scheme`,
            span,
          );
          continue;
        }
        const staticValue = BOOLEAN_ATTRIBUTES.has(attribute.name.toLowerCase())
          ? ''
          : attribute.value;
        entries.push(`${JSON.stringify(attribute.name)}: ${JSON.stringify(staticValue)}`);
      }
      const createStatic = state.helpers.use('createStaticElement');
      push(
        state,
        `const ${varName} = ${createStatic}(${JSON.stringify(node.tag)}, { ${entries.join(', ')} });`,
        node.span,
      );
      emitChildren();
      sink.push({ kind: 'node', name: varName });
      return;
    }
    push(state, `const ${varName} = ${create};`, node.span);
    // Selection depends on the mounted options and the final multiple flag.
    const ordered = valueAttr
      ? [...node.attributes.filter((a) => a !== valueAttr), valueAttr]
      : node.attributes;
    for (const attribute of ordered) {
      if (controlledSelect && node.tag === 'option' && attribute.name.toLowerCase() === 'selected')
        continue;
      const options =
        attribute === valueAttr && node.tag === 'select'
          ? optionDependencies(state, node, records)
          : [];
      let setter: string | undefined;
      if (attribute === valueAttr) {
        emitChildren();
        setter = emitFormSetter(state, node, varName, false);
      }
      if (attribute.kind === 'dynamic' && CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
        // `key` is list identity, consumed by the enclosing list emitter; it is
        // never written to the DOM as an attribute.
        continue;
      }
      if (!attributeAdmitted(state, attribute, span)) continue;
      if (attribute.kind === 'static') {
        if (setter) {
          const write = `${setter}(${quoteGeneratedJavaScriptValue(attribute.value)})`;
          if (options.length) {
            const refresh = nextName(state, 'refresh');
            push(state, `function ${refresh}() {`, attribute.span);
            state.indent += 1;
            push(state, `${write};`, attribute.span);
            state.indent -= 1;
            push(state, `}`, attribute.span);
            push(state, `${refresh}();`, attribute.span);
            emitDependencySubscriptions(state, options, refresh, attribute.span);
          } else {
            push(state, `${write};`, attribute.span);
          }
          continue;
        }
        if (unsafeStreamFrameAttribute(attribute.name, attribute.value)) {
          diag(
            state,
            'OEIR_LEAF_UNSAFE_ATTRIBUTE',
            `static URL attribute '${attribute.name}' carries a script-bearing scheme`,
            span,
          );
          continue;
        }
        // A static BOOLEAN attribute is a presence marker: the HTML parser
        // spells it `name=""` and `getAttribute` returns the empty string. The
        // authored `muted` JSX shorthand folds to the string "true", which would
        // make the created DOM disagree with the same element parsed from SSR
        // bytes (and with the class lane). Emitting the canonical empty value
        // keeps mount and claim byte-equivalent.
        const staticValue = BOOLEAN_ATTRIBUTES.has(attribute.name.toLowerCase())
          ? ''
          : attribute.value;
        push(
          state,
          `${varName}.setAttribute(${JSON.stringify(attribute.name)}, ${JSON.stringify(staticValue)});`,
          attribute.span,
        );
        continue;
      }
      if (CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
        if (!clientOnlyAttributeAdmitted(state, node.tag, attribute.name, span)) continue;
        const record = recordFor(state, attribute.expression, records);
        if (record === null || !declareReads(state, record)) continue;
        emitClientOnlyInstall(state, varName, attribute, record);
        continue;
      }
      const record = recordFor(state, attribute.expression, records);
      if (record === null || !declareReads(state, record)) continue;
      const reads = dependencyNames(state, record);
      if (reads === null) continue;
      const dependencies = options.length ? [...reads, ...options] : reads;
      // Compare after coercion so each refresh still observes the authored
      // expression and repairs DOM edits. A custom element can observe an
      // assignment even when the assigned value matches.
      const mode =
        compareEntryDataAttributes &&
        attribute.channel === 'attribute' &&
        attribute.name.toLowerCase().startsWith('data-')
          ? 'compare'
          : 'mount';
      const tracking = runtimeSignalTracking(state, record, records, dependencies);
      if (tracking !== null) {
        emitRuntimeSignalSlot(
          state,
          record,
          tracking,
          attribute.span,
          (value) => emitAttributeWrite(state, varName, attribute, record, mode, value, setter),
          state.listDepth > 0 ? (refresh) => registerRefresh(state, refresh) : undefined,
          attribute.accessor ?? '',
        );
        continue;
      }
      if (dependencies.length === 0) {
        if (!readsEntryLocal(state, record)) {
          emitAttributeWrite(state, varName, attribute, record, 'mount', undefined, setter);
          continue;
        }
        if (mode === 'compare' && simpleEntryRead(record) && !needsAttributeGuard(attribute.name)) {
          state.helpers.needsEntryAttribute = true;
          // The native node was just created. Only refresh needs a live read
          // to suppress redundant writes while still repairing outside edits.
          const call = [
            `__oe_writeAttr(${varName}, ${JSON.stringify(attribute.name)}, ${state.helpers.use('attributeValueOf')}((`,
            { record },
            `${attribute.accessor ?? ''}))`,
          ];
          pushParts(state, [...call, ', true);'], attribute.span);
          state.refreshStack.at(-1)?.push(' ', ...call, ');');
          continue;
        }
      }
      const refresh = nextName(state, 'refresh');
      push(state, `function ${refresh}() {`, attribute.span);
      state.indent += 1;
      emitAttributeWrite(state, varName, attribute, record, mode, undefined, setter);
      state.indent -= 1;
      push(state, `}`);
      push(state, `${refresh}();`);
      emitDependencySubscriptions(state, dependencies, refresh, attribute.span);
      registerRefresh(state, refresh);
    }
    if (!valueAttr) emitChildren();
    sink.push({ kind: 'node', name: varName });
    return;
  }
  if (node.kind === 'dynamic-text') {
    const record = recordFor(state, node.expression, records);
    if (record === null || !declareReads(state, record)) return;
    const dependencies = dependencyNames(state, record);
    if (dependencies === null) return;
    const ordinal = state.emitTextBoundaries ? textOrdinal(state, node) : undefined;
    if (ordinal === null) return;
    const tracking = runtimeSignalTracking(state, record, records, dependencies);
    const local = tracking === null && dependencies.length === 0 && readsEntryLocal(state, record);
    const direct = local && simpleEntryRead(record);
    const boundaryStart = ordinal === undefined ? undefined : nextName(state, 'textStart');
    const boundaryEnd = ordinal === undefined ? undefined : nextName(state, 'textEnd');
    const textVar = nextName(state, 'text');
    if (state.emission.compactDom === true && ordinal !== undefined) {
      const slotStart = boundaryStart!;
      const slotEnd = boundaryEnd!;
      push(
        state,
        `const [${slotStart}, ${textVar}, ${slotEnd}] = ${state.helpers.use('createTextSlot')}(${ordinal});`,
        node.span,
      );
      sink.push({ kind: 'node', name: slotStart });
      sink.push({ kind: 'node', name: textVar });
      sink.push({ kind: 'node', name: slotEnd });
      if (direct) {
        const display = `${state.helpers.use('displayValue')}((`;
        pushParts(state, [`${textVar}.nodeValue = ${display}`, { record }, '));'], node.span);
        const value = `${textVar}Value`;
        state.refreshStack
          .at(-1)
          ?.push(
            ` const ${value} = ${display}`,
            { record },
            `)); if (${textVar}.nodeValue !== ${value}) ${textVar}.nodeValue = ${value};`,
          );
      }
    } else {
      if (boundaryStart !== undefined) {
        push(
          state,
          `const ${boundaryStart} = ${state.helpers.use('emitComment')}(${state.helpers.use('textSlotMarker')}(${ordinal}));`,
          node.span,
        );
        sink.push({ kind: 'node', name: boundaryStart });
      }
      const create = `const ${textVar} = ${state.helpers.global('document')}.createTextNode(`;
      if (direct) {
        // A fresh Text has no live value to reconcile. Only updates need a comparison.
        const display = `${state.helpers.use('displayValue')}((`;
        pushParts(state, [create + display, { record }, ')));'], node.span);
        const value = `${textVar}Value`;
        state.refreshStack
          .at(-1)
          ?.push(
            ` const ${value} = ${display}`,
            { record },
            `)); if (${textVar}.nodeValue !== ${value}) ${textVar}.nodeValue = ${value};`,
          );
      } else {
        push(state, `${create}"");`, node.span);
      }
      sink.push({ kind: 'node', name: textVar });
      if (boundaryEnd !== undefined) {
        push(
          state,
          `const ${boundaryEnd} = ${state.helpers.use('emitComment')}(${state.helpers.use('textSlotMarker')}(${ordinal}, true));`,
          node.span,
        );
        sink.push({ kind: 'node', name: boundaryEnd });
      }
    }
    if (direct) return;
    if (tracking !== null) {
      emitRuntimeSignalSlot(
        state,
        record,
        tracking,
        node.span,
        (value) => emitTextWrite(state, textVar, record, state.listDepth > 0, value),
        state.listDepth > 0 ? (refresh) => registerRefresh(state, refresh) : undefined,
      );
      return;
    }
    if (dependencies.length === 0 && !local) {
      emitTextWrite(state, textVar, record);
      return;
    }
    const refresh = nextName(state, 'refresh');
    push(state, `function ${refresh}() {`, node.span);
    state.indent += 1;
    emitTextWrite(state, textVar, record, state.listDepth > 0);
    state.indent -= 1;
    push(state, `}`);
    push(state, `${refresh}();`);
    emitDependencySubscriptions(state, dependencies, refresh, node.span);
    registerRefresh(state, refresh);
    return;
  }
  if (node.kind === 'component-ref') {
    emitComponentRef(state, node, sink, records, context);
    return;
  }
  if (node.kind === 'insertion-site') {
    emitInsertionSite(state, node, sink, context);
    return;
  }
  if (node.kind === 'children-projection') {
    emitChildrenProjection(state, node, sink);
    return;
  }
  // Defensive: a model node kind without a generator branch must fail closed,
  // never be dropped silently.
  diag(
    state,
    'OEIR_LEAF_UNSUPPORTED_NODE',
    `node '${(node as { readonly kind: string }).kind}' is outside the generated-leaf slice`,
    span,
  );
}

// Bind the one recursive entry point the family modules import from
// `mount-dispatch.ts`. This runs once, after the imports and function
// declarations above; every family call happens at emission time.
registerMountDispatcher(emitNode);

// The generator's module surface: `claim-emission.ts` and `component-emission.ts`
// import these names from this module, and the split keeps them here.
export type { SinkEntry } from './mount-sink.ts';
export { appendSinkToArray } from './mount-sink.ts';
export {
  emitNodesBuilder,
  emitBranchRelease,
  emitBranchRollback,
  emitsRetentionReleaseText,
} from './mount-when-emission.ts';
export {
  emitEntryBuilder,
  emitEntryLocalBindings,
  entryValuesParameter,
  emitListKeyFunction,
  listEntryFacts,
  type ListEntryFacts,
} from './mount-list-emission.ts';
export { clientOnlyAttributeAdmitted, emitClientOnlyInstall } from './mount-dom-emission.ts';
export { emitRecipes, emitMountedDirectory } from './mount-recipe-emission.ts';
