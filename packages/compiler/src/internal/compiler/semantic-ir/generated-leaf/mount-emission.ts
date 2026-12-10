/**
 * The mount code generator's dispatch core: one `emitNode` walk over the
 * validated function model, with each cohesive emitter family in a sibling
 * module under the same `mount-` prefix.
 *
 * - `mount-sink.ts` — sink entries and the append helpers;
 * - `mount-dispatch.ts` — the recursive nested-body entry point the branch/
 *   list/recipe families call back through;
 * - `mount-dom-emission.ts` — text/attribute writes and event/ref installation;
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

import { type FunctionModelNode } from '../../semantic-core/function-frontend.ts';
import { emitRuntimeSignalSlot, runtimeSignalTracking } from './runtime-signal-slot.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type IrSpan } from '../types.ts';
import { unsafeStreamFrameAttribute } from '@openelement/protocol/stream-frame-policy';
import { BOOLEAN_ATTRIBUTES } from '../../semantic-core/attribute-classification.ts';
import {
  type EmitState,
  push,
  nextName,
  recordFor,
  declareReads,
  dependencyNames,
  emitDependencySubscriptions,
  registerRefresh,
  diag,
  TAG_PATTERN,
  SVG_NAMESPACE,
  CONSUMED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
  readsEntryLocal,
  emitLocalRefresh,
} from './emission.ts';
import {
  emissionNodes,
  directoryParentAllowed,
  staticElementDirectory,
  textOrdinal,
} from './structure.ts';
import { type SinkEntry, appendSinkToElement } from './mount-sink.ts';
import { registerMountDispatcher } from './mount-dispatch.ts';
import {
  emitTextWrite,
  clientOnlyAttributeAdmitted,
  emitClientOnlyInstall,
  emitAttributeWrite,
  attributeAdmitted,
} from './mount-dom-emission.ts';
import { emitCondition } from './mount-when-emission.ts';
import { emitList } from './mount-list-emission.ts';
import { emitComponentRef } from './mount-component-ref-emission.ts';
import {
  emitInsertionSite,
  emitChildrenProjection,
  emitMountedDirectory,
} from './mount-recipe-emission.ts';

export function emitNode(
  state: EmitState,
  node: FunctionModelNode,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  allowDirectory = true,
  namespace: 'html' | 'svg' = 'html',
): void {
  const span: IrSpan = node.span;
  if (node.kind === 'text') {
    const varName = nextName(state, 'text');
    push(
      state,
      `const ${varName} = document.createTextNode(${JSON.stringify(node.value)});`,
      node.span,
    );
    sink.push({ kind: 'node', name: varName });
    return;
  }
  if (node.kind === 'fragment') {
    // A fragment is not a directory parent, but it is still inside the caller's
    // range. Dropping `allowDirectory` restores the default and lets that
    // interior emit its own `oe:r` pair. The child list is normalized on the
    // same gate as every other claimable surface.
    for (const child of emissionNodes(state, node.children))
      emitNode(state, child, sink, records, allowDirectory, namespace);
    return;
  }
  if (node.kind === 'condition') {
    emitCondition(state, node, sink, records);
    return;
  }
  if (node.kind === 'list') {
    emitList(state, node, sink, records);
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
    // An `<svg>` element (and its subtree) lives in the SVG namespace; a
    // `document.createElement` call would produce an HTML-namespaced lookalike
    // that renders nothing. `foreignObject` switches its children back to HTML.
    const elementNamespace = node.tag === 'svg' ? 'svg' : namespace;
    const compareEntryDataAttributes =
      state.keyedEntry === true &&
      elementNamespace === 'html' &&
      !node.tag.includes('-') &&
      !node.attributes.some((attribute) => attribute.name.toLowerCase() === 'is');
    push(
      state,
      elementNamespace === 'svg'
        ? `const ${varName} = document.createElementNS(${JSON.stringify(SVG_NAMESPACE)}, ${JSON.stringify(node.tag)});`
        : `const ${varName} = document.createElement(${JSON.stringify(node.tag)});`,
      node.span,
    );
    for (const attribute of node.attributes) {
      if (attribute.kind === 'dynamic' && CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
        // `key` is list identity, consumed by the enclosing list emitter; it is
        // never written to the DOM as an attribute.
        continue;
      }
      if (!attributeAdmitted(state, attribute, span)) continue;
      if (attribute.kind === 'static') {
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
      const dependencies = dependencyNames(state, record);
      if (dependencies === null) continue;
      // Compare after coercion so each refresh still observes the authored
      // expression and repairs DOM edits. A custom element can observe an
      // assignment even when the assigned value matches.
      const compareLiveValue =
        compareEntryDataAttributes &&
        attribute.channel === 'attribute' &&
        attribute.name.toLowerCase().startsWith('data-');
      const tracking = runtimeSignalTracking(state, record, records, dependencies);
      if (tracking !== null) {
        emitRuntimeSignalSlot(
          state,
          record,
          tracking,
          attribute.span,
          (value) =>
            emitAttributeWrite(
              state,
              varName,
              attribute.name,
              attribute.channel,
              record,
              attribute.span,
              compareLiveValue,
              '',
              value,
            ),
          state.listDepth > 0 ? (refresh) => registerRefresh(state, refresh) : undefined,
          attribute.accessor ?? '',
        );
        continue;
      }
      if (dependencies.length === 0) {
        if (!readsEntryLocal(state, record)) {
          emitAttributeWrite(
            state,
            varName,
            attribute.name,
            attribute.channel,
            record,
            attribute.span,
            false,
            attribute.accessor ?? '',
          );
          continue;
        }
        // Entry-local read without a reactive dependency: the enclosing entry
        // builder's `update(next)` re-binds the mapper parameter, so the write
        // must re-run from a registered refresh closure (M06b2c).
        registerRefresh(
          state,
          emitLocalRefresh(state, attribute.span, () =>
            emitAttributeWrite(
              state,
              varName,
              attribute.name,
              attribute.channel,
              record,
              attribute.span,
              compareLiveValue,
              attribute.accessor ?? '',
            ),
          ),
        );
        continue;
      }
      const refresh = nextName(state, 'refresh');
      push(state, `function ${refresh}() {`, attribute.span);
      state.indent += 1;
      emitAttributeWrite(
        state,
        varName,
        attribute.name,
        attribute.channel,
        record,
        attribute.span,
        compareLiveValue,
        attribute.accessor ?? '',
      );
      state.indent -= 1;
      push(state, `}`);
      push(state, `${refresh}();`);
      emitDependencySubscriptions(state, dependencies, refresh, attribute.span);
      registerRefresh(state, refresh);
    }
    const ranges =
      allowDirectory && state.emitDirectoryMarkers && directoryParentAllowed(node.tag)
        ? staticElementDirectory(node.children)
        : null;
    if (ranges !== null)
      emitMountedDirectory(state, ranges, records, { kind: 'element', name: varName });
    else {
      // The admitted tag grammar is lowercase (`TAG_PATTERN`), so camelCase SVG
      // tags (`foreignObject`, `linearGradient`) are outside this lane; the
      // subtree keeps its namespace. An SVG subtree needing one of them stays
      // unsupported instead of silently mis-namespaced.
      const childNamespace = elementNamespace;
      for (const child of emissionNodes(state, node.children)) {
        const childSink: SinkEntry[] = [];
        emitNode(state, child, childSink, records, allowDirectory, childNamespace);
        appendSinkToElement(state, childSink, varName);
      }
    }
    sink.push({ kind: 'node', name: varName });
    return;
  }
  if (node.kind === 'dynamic-text') {
    const record = recordFor(state, node.expression, records);
    if (record === null || !declareReads(state, record)) return;
    const dependencies = dependencyNames(state, record);
    if (dependencies === null) return;
    let textVar: string;
    if (state.emitTextBoundaries) {
      const ordinal = textOrdinal(state, node);
      if (ordinal === null) return;
      const boundaryStart = nextName(state, 'textStart');
      push(
        state,
        `const ${boundaryStart} = ${state.helpers.use('emitComment')}(${state.helpers.use('textSlotMarker')}(${ordinal}));`,
        node.span,
      );
      sink.push({ kind: 'node', name: boundaryStart });
      const boundaryEnd = nextName(state, 'textEnd');
      textVar = nextName(state, 'text');
      push(state, `const ${textVar} = document.createTextNode("");`, node.span);
      sink.push({ kind: 'node', name: textVar });
      push(
        state,
        `const ${boundaryEnd} = ${state.helpers.use('emitComment')}(${state.helpers.use('textSlotMarker')}(${ordinal}, true));`,
        node.span,
      );
      sink.push({ kind: 'node', name: boundaryEnd });
    } else {
      textVar = nextName(state, 'text');
      push(state, `const ${textVar} = document.createTextNode("");`, node.span);
      sink.push({ kind: 'node', name: textVar });
    }
    const tracking = runtimeSignalTracking(state, record, records, dependencies);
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
    if (dependencies.length === 0) {
      if (!readsEntryLocal(state, record)) {
        emitTextWrite(state, textVar, record);
        return;
      }
      // Entry-local read without a reactive dependency: the entry update hook
      // re-binds the mapper parameter, so the text write must re-run from a
      // registered refresh closure (M06b2c — unkeyed/same-key reuse).
      registerRefresh(
        state,
        emitLocalRefresh(state, node.span, () => emitTextWrite(state, textVar, record, true)),
      );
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
    emitComponentRef(state, node, sink, records);
    return;
  }
  if (node.kind === 'insertion-site') {
    emitInsertionSite(state, node, sink);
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
