/**
 * Server HTML for one element node (the element case of the SSR walk).
 *
 * Split from `server-emission.ts` (Alpha18 L1). The dynamic SSR walk dispatches
 * node kinds, and the element case — attribute serialization, the controlled
 * select/textarea/option channels, the light-root slot anchors, the M07b static
 * directory and the alpha16 nested-host expansion — is the largest of them. It
 * stays one function because the select/textarea/option bookkeeping is threaded
 * through the start tag, the children and the close tag as one decision.
 *
 * Re-enters the SSR walk through its injected `SsrNodeWalk` to render its
 * children (see `server-walk-contract.ts`).
 */

import {
  type FunctionModelElement,
  type FunctionModelNode,
  type FunctionModelAttribute,
} from '../../semantic-core/function-frontend.ts';
import { VOID_TAGS } from '@openelement/protocol/part-program';
import { unsafeStreamFrameAttribute } from '@openelement/protocol/stream-frame-policy';
import { BOOLEAN_ATTRIBUTES } from '../../semantic-core/attribute-classification.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type SlotAnchors, slotNameOf } from './structure-emission-view.ts';
import { staticElementDirectory, directoryParentAllowed } from './structure-directory.ts';
import { TAG_PATTERN, ATTRIBUTE_PATTERN } from './emission-names.ts';
import {
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
  CONSUMED_ATTRIBUTE_CHANNELS,
} from './attribute-channels.ts';
import { type EmitState } from './emission-state.ts';
import { recordFor, declareReads } from './emission-dependencies.ts';
import { pushParts, nextName, push, diag, type SpanLike } from './emission-text.ts';
import { emitSsrDynamicAttribute } from './ssr-attribute-emission.ts';
import { literalText } from './server-static.ts';
import { type SsrFormContext, type SsrNodeWalk } from './server-walk-contract.ts';

/**
 * alpha16 nested-expansion: close one nested custom-element host.
 *
 * The element's bytes are in two buffers (`open`: the start tag plus attributes
 * and `>`; `kids`: its children), and the attribute pairs were recorded as they
 * were serialized. The emitted call hands all three to `nestedHost`, which asks
 * the render's host to expand the tag and falls back to the caller's own literal
 * bytes when nothing admits it — so an un-admitted tag produces exactly the
 * markup the direct pushes would have produced.
 *
 * Stated as a request record (never positional arguments) because the expander
 * is host-supplied code: a named shape is what makes the contract readable at
 * both ends.
 */
function pushNestedHostExpansion(
  state: EmitState,
  outVar: string,
  openVar: string,
  pairsVar: string,
  kidsVar: string,
  groupsVar: string,
  node: {
    readonly tag: string;
    readonly span: SpanLike;
    readonly children: readonly FunctionModelNode[];
  },
): void {
  const htmlVar = nextName(state, 'nestedHtml');
  const kidsHtmlVar = nextName(state, 'nestedKids');
  push(state, `const ${htmlVar} = ${openVar}.join("");`, node.span);
  push(state, `const ${kidsHtmlVar} = ${kidsVar}.join("");`, node.span);
  push(
    state,
    `${outVar}.push(${state.helpers.use('nestedHost')}(${state.hostVar}, { tag: ${JSON.stringify(node.tag)}, attributes: ${pairsVar}, open: ${htmlVar}, children: ${kidsHtmlVar}, groups: ${groupsVar}, hasChildren: ${node.children.length > 0}, fallback: ${htmlVar} + ${kidsHtmlVar} + ${JSON.stringify(`</${node.tag}>`)} }));`,
    node.span,
  );
}

export function emitDynamicSsrElement(
  state: EmitState,
  node: FunctionModelElement,
  outVar: string,
  markers: boolean,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  slots: SlotAnchors | null,
  slotCaptureVar: string | undefined,
  formContext: SsrFormContext | undefined,
  walk: SsrNodeWalk,
): boolean {
  if (!TAG_PATTERN.test(node.tag)) return false;
  const isVoid = VOID_TAGS.has(node.tag);
  if (isVoid && node.children.length > 0) {
    // Source admission refuses this with `OEC9013`; a model that bypassed
    // the source check still must not emit a start tag that silently omits
    // its children. Fail the producer instead.
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_VOID_CHILDREN',
      `void element <${node.tag}> may not have children`,
      node.span,
    );
    return false;
  }
  const tagName = node.tag.toLowerCase();
  const attributeOf = (name: string): FunctionModelAttribute | undefined =>
    node.attributes.find((attribute) => attribute.name.toLowerCase() === name);
  const selectValueAttribute = tagName === 'select' ? attributeOf('value') : undefined;
  let activeSelect = formContext?.select;
  let selectValueVar: string | undefined;
  let selectMultipleVar: string | undefined;
  if (selectValueAttribute !== undefined) {
    selectValueVar = nextName(state, 'selectValue');
    selectMultipleVar = nextName(state, 'selectMultiple');
    push(state, `let ${selectValueVar};`, node.span);
    push(state, `let ${selectMultipleVar} = false;`, node.span);
    const stateVar = nextName(state, 'selectState');
    push(state, `const ${stateVar} = { selected: false };`, node.span);
    activeSelect = { value: selectValueVar, multiple: selectMultipleVar, state: stateVar };
  }

  const textareaValueAttribute = tagName === 'textarea' ? attributeOf('value') : undefined;
  let textareaValueVar: string | undefined;
  if (textareaValueAttribute !== undefined) {
    textareaValueVar = nextName(state, 'textareaValue');
    push(state, `let ${textareaValueVar};`, node.span);
  }

  const controlledOption = tagName === 'option' && activeSelect !== undefined;
  const optionOpenVar = controlledOption ? nextName(state, 'optionOpen') : undefined;
  const optionChildrenVar = controlledOption ? nextName(state, 'optionChildren') : undefined;
  const optionTextVar = controlledOption ? nextName(state, 'optionText') : undefined;
  const optionValueVar = controlledOption ? nextName(state, 'optionValue') : undefined;
  if (controlledOption) {
    push(state, `const ${optionOpenVar} = [];`, node.span);
    push(state, `const ${optionChildrenVar} = [];`, node.span);
    push(state, `const ${optionTextVar} = [];`, node.span);
    push(state, `let ${optionValueVar} = null;`, node.span);
    const staticValue = attributeOf('value');
    if (staticValue?.kind === 'static') {
      push(state, `${optionValueVar} = ${literalText(staticValue.value)};`, staticValue.span);
    }
  }
  const childFormContext: SsrFormContext | undefined =
    controlledOption && activeSelect !== undefined
      ? { select: activeSelect, optionText: optionTextVar }
      : activeSelect === undefined
        ? formContext
        : {
            select: activeSelect,
            ...(formContext?.optionText === undefined
              ? {}
              : { optionText: formContext.optionText }),
          };

  if (formContext?.select !== undefined && node.tag.includes('-')) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_NODE',
      'a controlled select cannot determine option selectedness across a custom-element host',
      node.span,
    );
    return false;
  }
  // A light-root `<slot>` anchor: the pair brackets the slot element's
  // INTERIOR (after the open tag, around the fallback content), so the
  // serializer substitutes the caller's children for the fallback while the
  // `<slot>` node itself stays — the same shape the class lane's
  // projected-children channel produces. Both halves carry the slot NAME so a
  // substitution needs no lookup. `slots` is non-null only for a light root
  // that contains a slot (`lightSlotAnchorsEnabled`), so a shadow/absent root
  // and a slotless light tree emit exactly the pre-slice bytes.
  const slotOrdinal = node.tag === 'slot' && slots !== null ? slots.get(node) : undefined;
  // A slot outside this producer's map (a reusable-JSX body is a separate
  // render helper) renders UNANCHORED: its fallback must still appear, and a
  // projection into it fails closed at the serializer because no anchor names
  // it.
  const slotName = slotOrdinal === undefined ? null : slotNameOf(node);
  // alpha16 nested-expansion: a dash tag is a NESTED CUSTOM-ELEMENT HOST. Its
  // bytes are built into their own buffers and then routed through the ONE
  // `nestedHost` helper, which asks the render to expand it and falls back to
  // these same literal bytes when nothing admits the tag. An intrinsic tag
  // keeps direct pushes (byte-identical).
  const isNestedHost = node.tag.includes('-');
  const bytesVar = isNestedHost ? nextName(state, 'nestedOpen') : (optionOpenVar ?? outVar);
  const pairsVar = isNestedHost ? nextName(state, 'nestedAttrs') : undefined;
  const kidsVar = isNestedHost ? nextName(state, 'nestedKids') : undefined;
  const groupsVar = isNestedHost ? nextName(state, 'nestedGroups') : undefined;
  if (isNestedHost) {
    push(state, `const ${bytesVar} = [];`, node.span);
    push(state, `const ${pairsVar} = [];`, node.span);
    push(state, `const ${kidsVar} = [];`, node.span);
    push(state, `const ${groupsVar} = [];`, node.span);
  }
  push(state, `${bytesVar}.push(${literalText(`<${node.tag}`)});`, node.span);
  for (const attribute of node.attributes) {
    const attributeName = attribute.name.toLowerCase();
    if (tagName === 'select' && selectValueAttribute !== undefined && attributeName === 'value') {
      if (attribute.kind === 'static') {
        push(state, `${selectValueVar} = ${literalText(attribute.value)};`, attribute.span);
      } else {
        const record = recordFor(state, attribute.expression, records);
        if (record === null || !declareReads(state, record)) return false;
        pushParts(state, [`${selectValueVar} = (`, { record }, ');'], attribute.span);
      }
      continue;
    }
    if (
      tagName === 'textarea' &&
      textareaValueAttribute !== undefined &&
      attributeName === 'value'
    ) {
      if (attribute.kind === 'static') {
        push(state, `${textareaValueVar} = ${literalText(attribute.value)};`, attribute.span);
      } else {
        const record = recordFor(state, attribute.expression, records);
        if (record === null || !declareReads(state, record)) return false;
        pushParts(state, [`${textareaValueVar} = (`, { record }, ');'], attribute.span);
      }
      continue;
    }
    if (controlledOption && attributeName === 'selected') {
      continue;
    }
    if (
      tagName === 'select' &&
      selectValueAttribute !== undefined &&
      attributeName === 'multiple' &&
      attribute.kind === 'dynamic' &&
      attribute.channel === 'boolean'
    ) {
      const record = recordFor(state, attribute.expression, records);
      if (record === null || !declareReads(state, record)) return false;
      const multipleValueVar = nextName(state, 'selectMultipleValue');
      pushParts(
        state,
        [`const ${multipleValueVar} = ${state.helpers.global('Boolean')}((`, { record }, '));'],
        attribute.span,
      );
      push(state, `${selectMultipleVar} = ${multipleValueVar};`, attribute.span);
      push(
        state,
        `if (${selectMultipleVar}) ${bytesVar}.push(${JSON.stringify(' multiple=""')});`,
        attribute.span,
      );
      continue;
    }
    if (
      tagName === 'select' &&
      selectValueAttribute !== undefined &&
      attributeName === 'multiple' &&
      attribute.kind === 'dynamic' &&
      attribute.channel !== 'boolean'
    ) {
      const record = recordFor(state, attribute.expression, records);
      if (record === null || !declareReads(state, record)) return false;
      const multipleValueVar = nextName(state, 'selectMultipleValue');
      pushParts(
        state,
        [
          `const ${multipleValueVar} = ${state.helpers.use('attributeValueOf')}((`,
          { record },
          '));',
        ],
        attribute.span,
      );
      push(state, `${selectMultipleVar} = ${multipleValueVar} !== null;`, attribute.span);
      push(
        state,
        `if (${multipleValueVar} !== null) ${bytesVar}.push(${JSON.stringify(' multiple="')}, ${state.helpers.use('escapeAttrValue')}(${multipleValueVar}), ${JSON.stringify('"')});`,
        attribute.span,
      );
      continue;
    }
    if (
      tagName === 'select' &&
      selectValueAttribute !== undefined &&
      attributeName === 'multiple' &&
      attribute.kind === 'static'
    ) {
      push(state, `${selectMultipleVar} = true;`, attribute.span);
    }
    if (
      attribute.kind === 'dynamic' &&
      (CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel) ||
        CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel))
    ) {
      // `key` is list identity, never a DOM write; event/ref are client-only
      // attachments that render no server bytes (same rule as mount).
      continue;
    }
    if (attribute.kind === 'static') {
      if (!ATTRIBUTE_PATTERN.test(attribute.name)) return false;
      if (unsafeStreamFrameAttribute(attribute.name, attribute.value)) return false;
      // Same canonical spelling as the mount and the static producer: a
      // static BOOLEAN attribute renders `name=""`.
      const ssrValue = BOOLEAN_ATTRIBUTES.has(attribute.name.toLowerCase()) ? '' : attribute.value;
      push(
        state,
        `${bytesVar}.push(${JSON.stringify(` ${attribute.name}="`)}, ${state.helpers.use('escapeAttrValue')}(${literalText(ssrValue)}), ${JSON.stringify('"')});`,
        attribute.span,
      );
      if (pairsVar !== undefined) {
        push(
          state,
          `${pairsVar}.push([${JSON.stringify(attribute.name)}, ${literalText(ssrValue)}]);`,
          attribute.span,
        );
      }
      continue;
    }
    if (
      !emitSsrDynamicAttribute(
        state,
        attribute,
        bytesVar,
        records,
        pairsVar,
        slotCaptureVar,
        controlledOption && attributeName === 'value' ? optionValueVar : undefined,
      )
    )
      return false;
  }
  if (!controlledOption) push(state, `${bytesVar}.push(">");`, node.span);
  if (isVoid) {
    if (isNestedHost)
      pushNestedHostExpansion(state, outVar, bytesVar, pairsVar!, kidsVar!, groupsVar!, node);
    return true;
  }
  const childVar = kidsVar ?? optionChildrenVar ?? outVar;
  if (slotOrdinal !== null && slotName !== null) {
    push(
      state,
      `${childVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('slotAnchorMarker')}(${slotOrdinal}, ${literalText(slotName)})), "-->");`,
      node.span,
    );
  }
  // A nested light host needs caller child groups as well as their concatenated
  // fallback bytes: its own <slot> anchors route each authored child to the
  // right named region. The composition context flattens fragments and walks
  // selected condition/list roots at producer time, rendering each root once
  // into both channels.
  const childMarkers = markers && directoryParentAllowed(node.tag);
  const directory =
    !isNestedHost && textareaValueVar === undefined && childMarkers
      ? staticElementDirectory(node.children)
      : null;
  if (isNestedHost) {
    if (
      !walk(state, node.children, kidsVar!, childMarkers, records, slots, undefined, undefined, {
        groups: groupsVar!,
      })
    )
      return false;
  } else if (directory !== null) {
    for (const [ordinal, range] of directory.entries()) {
      push(
        state,
        `${childVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('rangeMarker')}(${ordinal})), "-->");`,
        range.span,
      );
      if (!walk(state, [range], childVar, false, records, slots, undefined, childFormContext))
        return false;
      push(
        state,
        `${childVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('rangeMarker')}(${ordinal}, true)), "-->");`,
        range.span,
      );
    }
  } else if (textareaValueVar !== undefined) {
    const textareaTextVar = nextName(state, 'textareaText');
    push(
      state,
      `if (${textareaValueVar} !== null && ${textareaValueVar} !== ${state.helpers.global('undefined')}) {`,
      node.span,
    );
    state.indent += 1;
    push(
      state,
      `const ${textareaTextVar} = ${state.helpers.use('displayValue')}(${textareaValueVar}).replace(/\\r\\n?/g, "\\n");`,
      node.span,
    );
    push(
      state,
      `${outVar}.push(${state.helpers.use('escapeText')}(${textareaTextVar}.startsWith("\\n") ? "\\n" + ${textareaTextVar} : ${textareaTextVar}));`,
      node.span,
    );
    state.indent -= 1;
    push(state, '} else {', node.span);
    state.indent += 1;
    if (
      !walk(
        state,
        node.children,
        childVar,
        childMarkers,
        records,
        slots,
        undefined,
        childFormContext,
      )
    )
      return false;
    state.indent -= 1;
    push(state, '}');
  } else if (
    !walk(state, node.children, childVar, childMarkers, records, slots, undefined, childFormContext)
  ) {
    return false;
  }
  if (slotOrdinal !== null && slotName !== null) {
    push(
      state,
      `${childVar}.push("<!--", ${state.helpers.use('markerText')}(${state.helpers.use('slotAnchorMarker')}(${slotOrdinal}, ${literalText(slotName)}, true)), "-->");`,
      node.span,
    );
  }
  if (isNestedHost) {
    pushNestedHostExpansion(state, outVar, bytesVar, pairsVar!, kidsVar!, groupsVar!, node);
    return true;
  }
  if (controlledOption && activeSelect !== undefined) {
    const optionEffectiveValue = nextName(state, 'optionEffectiveValue');
    push(
      state,
      `const ${optionEffectiveValue} = ${optionValueVar} === null ? ${state.helpers.use('selectOptionValue')}(${optionTextVar}.join("")) : ${optionValueVar};`,
      node.span,
    );
    push(
      state,
      `if (${state.helpers.use('selectOptionSelected')}(${activeSelect.value}, ${optionEffectiveValue}, ${activeSelect.multiple}, ${activeSelect.state})) ${optionOpenVar}.push(${JSON.stringify(' selected=""')});`,
      node.span,
    );
    push(state, `${optionOpenVar}.push(">");`, node.span);
    push(
      state,
      `${outVar}.push(${optionOpenVar}.join(""), ${optionChildrenVar}.join(""), ${literalText(`</${node.tag}>`)});`,
      node.span,
    );
    return true;
  }
  push(state, `${outVar}.push(${literalText(`</${node.tag}>`)});`, node.span);
  return true;
}
