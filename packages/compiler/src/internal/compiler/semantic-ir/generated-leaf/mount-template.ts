/**
 * Compact production mount emission: serialize the static DOM skeleton as one
 * CSP-safe `<template>.innerHTML` string and bind only the dynamic holes.
 *
 * Only shapes whose HTML parser round-trip is exact are admitted; anything
 * else falls back to the ordinary node-by-node mount emitter.
 */
import { VOID_TAGS } from '@openelement/protocol/part-program';
import { unsafeStreamFrameAttribute } from '@openelement/protocol/stream-frame-policy';
import { BOOLEAN_ATTRIBUTES } from '../../semantic-core/attribute-classification.ts';
import type {
  FunctionModelAttribute,
  FunctionModelCondition,
  FunctionModelDynamicText,
  FunctionModelElement,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  ADMITTED_ATTRIBUTE_CHANNELS,
  CONSUMED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
} from './attribute-channels.ts';
import type { EmitState } from './emission-state.ts';
import type { SpanLike } from './emission-text.ts';
import {
  ATTRIBUTE_PATTERN,
  INTERNAL_PREFIX,
  MOUNT_HOST,
  MOUNT_PROPS,
  MOUNT_SCOPE,
  TAG_PATTERN,
} from './emission-names.ts';
import { nextName, push, pushParts, registerRefresh } from './emission-text.ts';
import {
  declareReads,
  dependencyNames,
  emitDependencySubscriptions,
  emitHostBindings,
  recordFor,
} from './emission-dependencies.ts';
import { emitAttributeWrite } from './attribute-write.ts';
import { emitClaimRuntimeSignalSlot, emitClaimSlot } from './claim-cursor.ts';
import { emitClaimTextSlotWrite } from './claim-node-write.ts';
import { emitClientOnlyInstall } from './mount-dom-emission.ts';
import { emitCondition, emitNodesBuilder } from './mount-when-emission.ts';
import { runtimeSignalTracking, emitRuntimeSignalSlot } from './runtime-signal-slot.ts';
import { emitSetupAlias } from './instance-replay.ts';
import { SHARED_BIND_TARGETS, type SharedBindingPlan } from './shared-bindings.ts';
import {
  elementContext,
  staticChildDirectory,
  type ElementContext,
} from './structure-directory.ts';
import { emissionNodes, textSlotOrdinals } from './structure-emission-view.ts';
import { textContextForChild } from './structure-text.ts';

export const TEMPLATE_ELEMENTS_VAR: string = `${INTERNAL_PREFIX}tplEls`;
export const TEMPLATE_MARKS_VAR: string = `${INTERNAL_PREFIX}tplMarks`;

type TemplatePart = string;

interface ElementOperation {
  readonly kind: 'element';
  readonly index: number;
  readonly node: FunctionModelElement;
}

interface TextOperation {
  readonly kind: 'text';
  readonly node: FunctionModelDynamicText;
  readonly ordinal: number;
  readonly endMark: number;
}

interface ConditionOperation {
  readonly kind: 'condition';
  readonly node: FunctionModelCondition;
  readonly anchorMark: number;
  readonly endMark: number;
}

type TemplateOperation = ElementOperation | TextOperation | ConditionOperation;

interface TemplateCounters {
  elements: number;
  marks: number;
  readonly markerCodes: number[];
}

interface TemplateFlags {
  readonly inP: boolean;
  readonly inHeading: boolean;
  readonly inA: boolean;
  readonly inButton: boolean;
}

const SAFE_TAGS: ReadonlySet<string> = new Set([
  'a',
  'abbr',
  'article',
  'aside',
  'b',
  'blockquote',
  'br',
  'button',
  'cite',
  'code',
  'data',
  'del',
  'dfn',
  'div',
  'em',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'img',
  'input',
  'ins',
  'kbd',
  'label',
  'main',
  'mark',
  'nav',
  'output',
  'p',
  'q',
  's',
  'samp',
  'section',
  'slot',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
]);

const PHRASING_TAGS: ReadonlySet<string> = new Set([
  'a',
  'abbr',
  'b',
  'br',
  'button',
  'cite',
  'code',
  'data',
  'del',
  'dfn',
  'em',
  'i',
  'img',
  'input',
  'ins',
  'kbd',
  'label',
  'mark',
  'output',
  'q',
  's',
  'samp',
  'slot',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
]);

const HEADING_TAGS: ReadonlySet<string> = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const NO_FLAGS: TemplateFlags = { inP: false, inHeading: false, inA: false, inButton: false };

function hasUnsafeTemplateChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0 || code === 13) return true;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function escapeTemplateText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function isIdentifierChar(char: string | undefined): boolean {
  if (char === undefined) return false;
  const code = char.charCodeAt(0);
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x24 ||
    code === 0x5f
  );
}

function containsIdentifier(text: string, name: string): boolean {
  if (name.length === 0) return false;
  let index = text.indexOf(name);
  while (index !== -1) {
    const before = index === 0 ? undefined : text[index - 1];
    const afterIndex = index + name.length;
    const after = afterIndex >= text.length ? undefined : text[afterIndex];
    if (!isIdentifierChar(before) && !isIdentifierChar(after)) return true;
    index = text.indexOf(name, index + 1);
  }
  return false;
}

function escapeTemplateAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function staticAttributeValue(attribute: FunctionModelAttribute): string {
  if (attribute.kind !== 'static') return '';
  return BOOLEAN_ATTRIBUTES.has(attribute.name.toLowerCase()) ? '' : attribute.value;
}

function attributesEligible(attributes: readonly FunctionModelAttribute[]): boolean {
  const names = new Set<string>();
  for (const attribute of attributes) {
    const lower = attribute.name.toLowerCase();
    if (lower === 'is' || names.has(lower)) return false;
    names.add(lower);
    if (attribute.kind === 'static') {
      if (
        !ATTRIBUTE_PATTERN.test(attribute.name) ||
        unsafeStreamFrameAttribute(attribute.name, attribute.value) ||
        hasUnsafeTemplateChars(attribute.value)
      ) {
        return false;
      }
      continue;
    }
    if (
      !CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel) &&
      !ADMITTED_ATTRIBUTE_CHANNELS.has(attribute.channel)
    ) {
      return false;
    }
  }
  return true;
}

function nodesEligible(
  state: EmitState,
  nodes: readonly FunctionModelNode[],
  context: ElementContext,
  flags: TemplateFlags,
  depth = 0,
): boolean {
  for (const node of emissionNodes(state, nodes)) {
    if (node.kind === 'text') {
      if (hasUnsafeTemplateChars(node.value)) return false;
      continue;
    }
    if (node.kind === 'dynamic-text') {
      // A top-level dynamic text slot inserts its Text node into the
      // template fragment after the root node list was snapshotted, so the
      // inserted node would be orphaned in the discarded fragment. Keep it on
      // the ordinary node-by-node mount path; nested slots live inside an
      // element that IS in the snapshot.
      if (depth === 0 || !state.textOrdinals.has(node)) return false;
      continue;
    }
    if (node.kind === 'condition') {
      // A top-level condition inserts its initial branch nodes into the
      // template fragment before the end marker; those nodes are siblings of
      // the snapshotted roots and would be orphaned. Nested conditions live
      // inside a snapshotted element and are safe.
      if (depth === 0) return false;
      // Branch bodies are emitted by the ordinary branch builders.
      continue;
    }
    if (node.kind !== 'element') return false;
    const tag = node.tag;
    if (!SAFE_TAGS.has(tag) || !TAG_PATTERN.test(tag)) return false;
    if (elementContext(context, tag) !== 'html') return false;
    if (textContextForChild({ kind: 'flow' }, tag).kind !== 'flow') return false;
    if (flags.inP && !PHRASING_TAGS.has(tag)) return false;
    if (flags.inHeading && !PHRASING_TAGS.has(tag)) return false;
    if (tag === 'a' && flags.inA) return false;
    if (tag === 'button' && flags.inButton) return false;
    if (VOID_TAGS.has(tag) && node.children.length > 0) return false;
    if (!attributesEligible(node.attributes)) return false;
    if (state.emitDirectoryMarkers && staticChildDirectory(node) !== null) return false;
    const nextFlags: TemplateFlags = {
      inP: flags.inP || tag === 'p',
      inHeading: flags.inHeading || HEADING_TAGS.has(tag),
      inA: flags.inA || tag === 'a',
      inButton: flags.inButton || tag === 'button',
    };
    if (!nodesEligible(state, node.children, 'html', nextFlags, depth + 1)) return false;
  }
  return true;
}

/** Whether this root mount tree can use the template path exactly. */
export function canUseTemplateMount(
  state: EmitState,
  roots: readonly FunctionModelNode[],
  rootDirectory: unknown,
): boolean {
  return (
    state.emission.compactDom === true &&
    state.emitTextBoundaries === true &&
    state.listDepth === 0 &&
    state.recipeDepth === 0 &&
    state.keyedEntry !== true &&
    rootDirectory === null &&
    roots.length > 0 &&
    nodesEligible(state, roots, 'html', NO_FLAGS)
  );
}

function appendStatic(parts: TemplatePart[], text: string): void {
  if (text === '') return;
  const last = parts.length - 1;
  if (last >= 0 && typeof parts[last] === 'string') parts[last] += text;
  else parts.push(text);
}

function appendMarker(parts: TemplatePart[], counters: TemplateCounters, code: number): void {
  appendStatic(parts, '<!---->');
  counters.markerCodes.push(code);
  counters.marks += 1;
}

function serializeNodes(
  state: EmitState,
  nodes: readonly FunctionModelNode[],
  context: ElementContext,
  flags: TemplateFlags,
  parts: TemplatePart[],
  operations: TemplateOperation[],
  counters: TemplateCounters,
): void {
  for (const node of emissionNodes(state, nodes)) {
    if (node.kind === 'text') {
      appendStatic(parts, escapeTemplateText(node.value));
      continue;
    }
    if (node.kind === 'dynamic-text') {
      const ordinal = state.textOrdinals.get(node)!;
      appendMarker(parts, counters, ordinal * 2);
      const endMark = counters.marks;
      appendMarker(parts, counters, ordinal * 2 + 1);
      operations.push({ kind: 'text', node, ordinal, endMark });
      continue;
    }
    if (node.kind === 'condition') {
      const anchorMark = counters.marks;
      appendMarker(parts, counters, -1);
      const endMark = counters.marks;
      appendMarker(parts, counters, -2);
      operations.push({ kind: 'condition', node, anchorMark, endMark });
      continue;
    }
    if (node.kind !== 'element') continue;
    const index = counters.elements++;
    appendStatic(parts, `<${node.tag}`);
    let dynamicAttributes = false;
    for (const attribute of node.attributes) {
      if (attribute.kind === 'static') {
        const value = staticAttributeValue(attribute);
        appendStatic(parts, ` ${attribute.name}="${escapeTemplateAttr(value)}"`);
      } else if (!CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
        dynamicAttributes = true;
      }
    }
    appendStatic(parts, '>');
    if (dynamicAttributes) operations.push({ kind: 'element', index, node });
    if (VOID_TAGS.has(node.tag)) continue;
    const nextFlags: TemplateFlags = {
      inP: flags.inP || node.tag === 'p',
      inHeading: flags.inHeading || HEADING_TAGS.has(node.tag),
      inA: flags.inA || node.tag === 'a',
      inButton: flags.inButton || node.tag === 'button',
    };
    serializeNodes(
      state,
      node.children,
      context === 'html' && node.tag !== 'svg' ? 'html' : context,
      nextFlags,
      parts,
      operations,
      counters,
    );
    appendStatic(parts, `</${node.tag}>`);
  }
}

function templateHtmlExpression(parts: readonly TemplatePart[]): string {
  return JSON.stringify(parts.join(''));
}

interface TemplateBuild {
  readonly roots: readonly FunctionModelNode[];
  readonly parts: TemplatePart[];
  readonly operations: TemplateOperation[];
  readonly counters: TemplateCounters;
}

function buildTemplate(state: EmitState, roots: readonly FunctionModelNode[]): TemplateBuild {
  const parts: TemplatePart[] = [];
  const operations: TemplateOperation[] = [];
  const counters: TemplateCounters = { elements: 0, marks: 0, markerCodes: [] };
  serializeNodes(state, roots, 'html', NO_FLAGS, parts, operations, counters);
  return { roots, parts, operations, counters };
}

function emitMountTemplateHeader(state: EmitState, built: TemplateBuild, anchor?: SpanLike): void {
  const htmlExpression = templateHtmlExpression(built.parts);
  const nodesVar = `${INTERNAL_PREFIX}nodes`;
  const needsElements = built.operations.some((operation) => operation.kind === 'element');
  const needsMarks = built.operations.some(
    (operation) => operation.kind === 'text' || operation.kind === 'condition',
  );
  const target = needsElements
    ? needsMarks
      ? `[${nodesVar}, ${TEMPLATE_ELEMENTS_VAR}, ${TEMPLATE_MARKS_VAR}]`
      : `[${nodesVar}, ${TEMPLATE_ELEMENTS_VAR}]`
    : needsMarks
      ? `[${nodesVar}, , ${TEMPLATE_MARKS_VAR}]`
      : `[${nodesVar}]`;
  const first = emissionNodes(state, built.roots)[0];
  const markerArgument =
    built.counters.markerCodes.length === 0 ? '' : `, [${built.counters.markerCodes.join(',')}]`;
  push(
    state,
    `const ${target} = ${state.helpers.use('mountTemplate')}(${htmlExpression}${markerArgument});`,
    anchor ?? first?.span,
  );
}

function emitDynamicAttribute(
  state: EmitState,
  elementVar: string,
  attribute: FunctionModelAttribute,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  if (attribute.kind !== 'dynamic' || CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) return;
  const record = recordFor(state, attribute.expression, records);
  if (record === null || !declareReads(state, record)) return;
  if (CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
    emitClientOnlyInstall(state, elementVar, attribute, record);
    return;
  }
  const dependencies = dependencyNames(state, record);
  if (dependencies === null) return;
  const tracking = runtimeSignalTracking(state, record, records, dependencies);
  if (tracking !== null) {
    emitRuntimeSignalSlot(
      state,
      record,
      tracking,
      attribute.span,
      (value) => emitAttributeWrite(state, elementVar, attribute, record, 'mount', value),
      undefined,
      attribute.accessor ?? '',
    );
    return;
  }
  if (dependencies.length === 0) {
    emitAttributeWrite(state, elementVar, attribute, record, 'mount');
    return;
  }
  const refresh = nextName(state, 'refresh');
  push(state, `function ${refresh}() {`, attribute.span);
  state.indent += 1;
  emitAttributeWrite(state, elementVar, attribute, record, 'mount');
  state.indent -= 1;
  push(state, '}');
  push(state, `${refresh}();`);
  emitDependencySubscriptions(state, dependencies, refresh, attribute.span);
  registerRefresh(state, refresh);
}

function emitTemplateTextOperation(
  state: EmitState,
  operation: TextOperation,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  const record = recordFor(state, operation.node.expression, records);
  if (record === null || !declareReads(state, record)) return;
  const dependencies = dependencyNames(state, record);
  if (dependencies === null) return;
  const endExpr = `${TEMPLATE_MARKS_VAR}[${operation.endMark}]`;
  const tracking = runtimeSignalTracking(state, record, records, dependencies);
  if (tracking !== null) {
    const slotVar = nextName(state, 'slotText');
    push(state, `let ${slotVar} = null;`, operation.node.span);
    emitRuntimeSignalSlot(state, record, tracking, operation.node.span, (value) =>
      emitClaimTextSlotWrite(state, slotVar, endExpr, record, value),
    );
    return;
  }
  if (dependencies.length === 0) {
    pushParts(
      state,
      [
        `${state.helpers.use('setTextSlot')}(null, ${endExpr}, ${state.scopeVar}, ${state.helpers.use('displayValue')}((`,
        { record },
        ')));',
      ],
      operation.node.span,
    );
    return;
  }
  const slotVar = nextName(state, 'slotText');
  push(state, `let ${slotVar} = null;`, operation.node.span);
  emitClaimSlot(state, dependencies, operation.node.span, () =>
    emitClaimTextSlotWrite(state, slotVar, endExpr, record),
  );
}

function emitInlineOperations(
  state: EmitState,
  roots: readonly FunctionModelNode[],
  built: TemplateBuild,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  for (const operation of built.operations) {
    if (operation.kind === 'element') {
      const elementVar = nextName(state, 'el');
      push(
        state,
        `const ${elementVar} = ${TEMPLATE_ELEMENTS_VAR}[${operation.index}];`,
        operation.node.span,
      );
      for (const attribute of operation.node.attributes) {
        if (attribute.kind !== 'dynamic' || CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
          continue;
        }
        emitDynamicAttribute(state, elementVar, attribute, records);
      }
      continue;
    }
    if (operation.kind === 'text') {
      emitTemplateTextOperation(state, operation, records);
      continue;
    }
    emitCondition(
      state,
      operation.node,
      [],
      records,
      'html',
      {
        anchor: operation.anchorMark,
        end: operation.endMark,
        marksVar: TEMPLATE_MARKS_VAR,
      },
      templateBuilder,
    );
  }
}

function emitTemplateMountBody(
  state: EmitState,
  roots: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  anchor?: SpanLike,
): void {
  const built = buildTemplate(state, roots);
  emitMountTemplateHeader(state, built, anchor);
  emitInlineOperations(state, roots, built, records);
}

function createBinderState(state: EmitState): EmitState {
  return {
    ...state,
    usesPropSelector: false,
    lines: [],
    physicalLine: 0,
    indent: 1,
    diagnostics: [],
    requiredBindings: new Set(),
    requiredProps: new Set(),
    hostBindings: new Set(),
    localResources: new Set(state.localResources),
    counter: { value: 0 },
    requiresPropsChanged: false,
    segments: [],
    placements: [],
    segmentKeys: new Set(),
    scopeVar: MOUNT_SCOPE,
    hostVar: MOUNT_HOST,
    recipeVars: new Map(),
    refreshStack: [],
    listDepth: 0,
    recipeDepth: 0,
    childrenRecipeVar: null,
    ssrRecipeVars: new Map(),
    ssrChildrenRenderVar: null,
    claimCursorShared: false,
    claimStyleLinkPrefix: false,
    claimAdoptedVar: null,
    claimActivationVar: null,
    emitDirectoryMarkers: false,
    emitTextBoundaries: state.emitTextBoundaries,
    textOrdinals: new Map(),
    claimEntry: null,
    retention: null,
    retainBody: false,
    leafBody: false,
    retainsChildren: false,
    claimTimeRecipeDepth: 0,
    crossModuleChildren: false,
    projectionOwnState: false,
    sharedBindSetup: false,
    sharedBindPlan: null,
    moduleLines: [],
    moduleRequiredBindings: new Set(),
    moduleRequiredProps: new Set(),
  };
}

function emitBinderDynamicAttribute(
  state: EmitState,
  node: FunctionModelElement,
  elementExpr: string,
  attribute: FunctionModelAttribute,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  if (attribute.kind !== 'dynamic' || CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) return;
  const record = recordFor(state, attribute.expression, records);
  if (record === null || !declareReads(state, record)) return;
  if (CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
    emitClientOnlyInstall(state, elementExpr, attribute, record);
    return;
  }
  const dependencies = dependencyNames(state, record);
  if (dependencies === null) return;
  const adoptsInputValue =
    node.tag === 'input' && attribute.channel === 'property' && attribute.name === 'value';
  const tracking = runtimeSignalTracking(state, record, records, dependencies);
  if (tracking !== null) {
    emitClaimRuntimeSignalSlot(
      state,
      { record, dependencies },
      tracking,
      attribute.span,
      (value, inputValueClaim) =>
        emitAttributeWrite(state, elementExpr, attribute, record, 'claim', value, inputValueClaim),
      adoptsInputValue,
      attribute.accessor ?? '',
    );
    return;
  }
  emitClaimSlot(
    state,
    dependencies,
    attribute.span,
    (inputValueClaim) =>
      emitAttributeWrite(
        state,
        elementExpr,
        attribute,
        record,
        'claim',
        undefined,
        inputValueClaim,
      ),
    adoptsInputValue,
  );
}

function emitBinderText(
  state: EmitState,
  operation: TextOperation,
  plan: SharedBindingPlan,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  const record = recordFor(state, operation.node.expression, records);
  if (record === null || !declareReads(state, record)) return;
  const dependencies = dependencyNames(state, record);
  if (dependencies === null) return;
  const target = plan.textSlots.get(operation.node)!;
  const slotVar = nextName(state, 'slotText');
  push(state, `let ${slotVar} = ${SHARED_BIND_TARGETS}[${target.slot}];`, operation.node.span);
  const endExpr = `${SHARED_BIND_TARGETS}[${target.end}]`;
  const tracking = runtimeSignalTracking(state, record, records, dependencies);
  if (tracking !== null) {
    emitRuntimeSignalSlot(state, record, tracking, operation.node.span, (value) =>
      emitClaimTextSlotWrite(state, slotVar, endExpr, record, value),
    );
    return;
  }
  emitClaimSlot(state, dependencies, operation.node.span, () =>
    emitClaimTextSlotWrite(state, slotVar, endExpr, record),
  );
}

function emitSharedTemplateMount(
  state: EmitState,
  roots: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  built: TemplateBuild,
  setup: {
    readonly locals: readonly import('./instance-retention.ts').SetupLocal[];
    readonly hostProperty: string;
  },
): boolean {
  const elementSlots = new Map<FunctionModelNode, number>();
  const attributeSlots = new Map<FunctionModelAttribute, number>();
  const textSlots = new Map<FunctionModelNode, { slot: number; end: number }>();
  const mountTargets: string[] = [];
  let targetCount = 0;
  for (const operation of built.operations) {
    if (operation.kind === 'element') {
      const dynamic = operation.node.attributes.filter(
        (attribute) =>
          attribute.kind === 'dynamic' && !CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel),
      );
      if (dynamic.length === 0) continue;
      const slot = targetCount++;
      elementSlots.set(operation.node, slot);
      for (const attribute of dynamic) attributeSlots.set(attribute, slot);
      mountTargets.push(`${TEMPLATE_ELEMENTS_VAR}[${operation.index}]`);
    } else if (operation.kind === 'text') {
      const slot = targetCount++;
      const end = targetCount++;
      textSlots.set(operation.node, { slot, end });
      mountTargets.push('null', `${TEMPLATE_MARKS_VAR}[${operation.endMark}]`);
    }
  }
  if (targetCount === 0) return false;
  const plan: SharedBindingPlan = {
    name: `${INTERNAL_PREFIX}rootBind${state.component.name}`,
    lines: [],
    targetCount,
    elementSlots,
    attributeSlots,
    textSlots,
    mountTargets,
    targets: new Array<string | null>(targetCount).fill(null),
    requiredBindings: new Set(),
    requiredProps: new Set(),
    requiresPropsChanged: false,
    usesPropSelector: false,
  };
  emitMountTemplateHeader(state, built);
  push(
    state,
    `${plan.name}(${MOUNT_SCOPE}, ${MOUNT_PROPS}, ${MOUNT_HOST}, [${mountTargets.join(', ')}]);`,
    built.roots[0]?.span,
  );
  const binder = createBinderState(state);
  for (const operation of built.operations) {
    if (operation.kind === 'element') {
      const slot = elementSlots.get(operation.node);
      if (slot === undefined) continue;
      const elementExpr = `${SHARED_BIND_TARGETS}[${slot}]`;
      for (const attribute of operation.node.attributes) {
        if (attribute.kind !== 'dynamic' || CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
          continue;
        }
        emitBinderDynamicAttribute(binder, operation.node, elementExpr, attribute, records);
      }
      continue;
    }
    if (operation.kind === 'text') {
      emitBinderText(binder, operation, plan, records);
      continue;
    }
    emitCondition(
      state,
      operation.node,
      [],
      records,
      'html',
      {
        anchor: operation.anchorMark,
        end: operation.endMark,
        marksVar: TEMPLATE_MARKS_VAR,
      },
      templateBuilder,
    );
  }
  const bodyLines = [...binder.lines];
  binder.lines.length = 0;
  const prologue: string[] = [];
  if (state.propsName !== null) {
    prologue.push(`  const ${state.propsName} = ${MOUNT_PROPS};`);
  }
  emitHostBindings(binder, prologue);
  if (setup.hostProperty !== '' && setup.locals.length > 0) {
    emitSetupAlias(binder, setup.locals, setup.hostProperty);
  }
  const setupLines = [...binder.lines];
  plan.lines = [
    `function ${plan.name}(${MOUNT_SCOPE}, ${MOUNT_PROPS}, ${MOUNT_HOST}, ${SHARED_BIND_TARGETS}) {`,
    ...prologue,
    ...setupLines,
    ...bodyLines,
    '}',
    '',
  ];
  plan.requiredBindings = new Set(binder.requiredBindings);
  plan.requiredProps = new Set(binder.requiredProps);
  plan.requiresPropsChanged = binder.requiresPropsChanged;
  plan.usesPropSelector = binder.usesPropSelector;
  state.diagnostics.push(...binder.diagnostics);
  state.requiresPropsChanged ||= binder.requiresPropsChanged;
  state.usesPropSelector ||= binder.usesPropSelector;
  for (const name of binder.requiredProps) state.requiredProps.add(name);
  state.sharedBindPlan = plan;
  state.emission.sharedBindings?.set(state.component, plan);
  return true;
}

function tryHoistTemplateBuilder(
  state: EmitState,
  scopeParam: string,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  anchor: SpanLike,
): boolean {
  const setup = state.sharedBindSetup;
  if (
    setup === undefined ||
    setup === false ||
    state.emission.compactDom !== true ||
    state.emission.hoistedBuilders === undefined
  ) {
    return false;
  }
  const existing = state.emission.hoistedBuilders.get(nodes);
  if (existing !== undefined) return true;
  const prepared = emissionNodes(state, nodes);
  const child = createBinderState(state);
  child.textOrdinals = textSlotOrdinals(prepared);
  child.scopeVar = scopeParam;
  if (!canUseTemplateMount(child, prepared, null)) return false;
  emitTemplateMountBody(child, prepared, records, anchor);
  push(child, `return ${INTERNAL_PREFIX}nodes;`);
  const bodyLines = [...child.lines];
  const bodyText = bodyLines.join('\n');
  const prologue: string[] = [];
  const hasIdent = (name: string): boolean => containsIdentifier(bodyText, name);
  if (state.propsName !== null && hasIdent(state.propsName)) {
    prologue.push(`  const ${state.propsName} = ${MOUNT_PROPS};`);
  }
  emitHostBindings(child, prologue);
  let setupLines: string[] = [];
  if (setup.hostProperty !== '' && setup.locals.some((local) => hasIdent(local.name))) {
    child.lines.length = 0;
    emitSetupAlias(child, setup.locals, setup.hostProperty);
    setupLines = [...child.lines];
  }
  const functionName = `${INTERNAL_PREFIX}whenBranch${state.component.name}${state.emission.hoistedBuilders.size}`;
  state.moduleLines.push(
    `function ${functionName}(${scopeParam}, ${MOUNT_PROPS}, ${MOUNT_HOST}) {`,
    ...prologue,
    ...setupLines,
    ...bodyLines,
    '}',
    '',
  );
  for (const name of child.requiredBindings) state.moduleRequiredBindings.add(name);
  for (const name of child.requiredProps) {
    state.moduleRequiredProps.add(name);
    state.requiredProps.add(name);
  }
  state.requiresPropsChanged ||= child.requiresPropsChanged;
  state.usesPropSelector ||= child.usesPropSelector;
  state.diagnostics.push(...child.diagnostics);
  state.emission.hoistedBuilders.set(nodes, functionName);
  return true;
}

function templateBuilder(
  state: EmitState,
  functionName: string,
  scopeParam: string,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  anchor: SpanLike,
  context: ElementContext,
  retention?: { readonly refreshable: boolean },
  locals?: readonly import('../../semantic-core/function-frontend.ts').FunctionModelBranchLocal[],
): void {
  if (
    locals === undefined &&
    retention === undefined &&
    context === 'html' &&
    tryHoistTemplateBuilder(state, scopeParam, nodes, records, anchor)
  )
    return;
  if (
    context === 'html' &&
    emitTemplateNodesBuilder(state, functionName, scopeParam, nodes, records, anchor)
  )
    return;
  emitNodesBuilder(
    state,
    functionName,
    scopeParam,
    nodes,
    records,
    anchor,
    context,
    retention,
    locals,
  );
}

/**
 * Emit a template-based compact mount. Returns false (without touching the
 * line stream) when the tree is outside the exact template slice.
 */
export function emitTemplateMount(
  state: EmitState,
  roots: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  sharedClaimCursor = false,
): boolean {
  if (!canUseTemplateMount(state, roots, null)) return false;
  const setup = state.sharedBindSetup;
  const built = buildTemplate(state, roots);
  if (
    !sharedClaimCursor &&
    state.emission.compactDom === true &&
    setup !== undefined &&
    setup !== false &&
    state.component.propsPattern === undefined &&
    state.emission.sharedBindings !== undefined &&
    emitSharedTemplateMount(state, roots, records, built, setup)
  ) {
    return true;
  }
  emitMountTemplateHeader(state, built);
  emitInlineOperations(state, roots, built, records);
  return true;
}

/**
 * Emit a nested builder body through the same template-mount slice when it is
 * eligible. Returns false without touching the line stream otherwise.
 */
export function emitTemplateNodesBuilder(
  state: EmitState,
  functionName: string,
  scopeParam: string,
  nodes: readonly FunctionModelNode[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  anchor: SpanLike,
): boolean {
  const prepared = emissionNodes(state, nodes);
  const outerOrdinals = state.textOrdinals;
  const outerScope = state.scopeVar;
  state.textOrdinals = textSlotOrdinals(prepared);
  if (!canUseTemplateMount(state, prepared, null)) {
    state.textOrdinals = outerOrdinals;
    return false;
  }
  push(state, `function ${functionName}(${scopeParam}) {`, anchor);
  state.indent += 1;
  state.scopeVar = scopeParam;
  try {
    emitTemplateMountBody(state, prepared, records, anchor);
    push(state, `return ${INTERNAL_PREFIX}nodes;`);
  } finally {
    state.scopeVar = outerScope;
    state.textOrdinals = outerOrdinals;
    state.indent -= 1;
    push(state, '}');
  }
  return true;
}
