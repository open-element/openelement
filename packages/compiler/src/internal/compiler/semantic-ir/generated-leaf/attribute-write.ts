/** Dynamic DOM writes and the protocol guard shared with SSR. */
import {
  STREAM_FRAME_URL_ATTRIBUTES,
  unsafeStreamFrameAttribute,
} from '@openelement/protocol/stream-frame-policy';
import type { FunctionModelDynamicAttribute } from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { ATTRIBUTE_PATTERN, IDENTIFIER_PATTERN } from './emission-names.ts';
import { type EmitState } from './emission-state.ts';
import { diag, nextName, push, pushParts } from './emission-text.ts';

export interface InputValueClaim {
  readonly first: string;
  readonly previous: string;
}

const urlAttributes: readonly string[] = STREAM_FRAME_URL_ATTRIBUTES;

/** Only the protocol's URL names depend on the runtime value. An empty
 * value checks the name half. Malformed names still require a guard. */
export function needsAttributeGuard(name: string): boolean {
  return (
    !ATTRIBUTE_PATTERN.test(name) ||
    unsafeStreamFrameAttribute(name, '') ||
    urlAttributes.includes(name.toLowerCase())
  );
}

export function emitAttributeGuard(
  state: EmitState,
  { name, span }: FunctionModelDynamicAttribute,
  valueVar: string,
): void {
  if (!needsAttributeGuard(name)) return;
  push(
    state,
    `  ${state.helpers.use('assertSafeUrlAttribute')}(${JSON.stringify(name)}, ${valueVar});`,
    span,
  );
}

export function emitAttributeWrite(
  state: EmitState,
  elementVar: string,
  attribute: FunctionModelDynamicAttribute,
  record: LoweredExpressionRecord,
  mode: 'mount' | 'compare' | 'claim',
  value?: string,
  control?: InputValueClaim | string,
): void {
  const { name, channel, span: anchor } = attribute;
  const read = value ?? { record };
  const accessor = value === undefined ? (attribute.accessor ?? '') : '';
  if (typeof control === 'string') {
    pushParts(state, [`${control}((`, read, `)${accessor});`], anchor);
    return;
  }
  const literal = JSON.stringify(name);
  if (
    state.emission.compactDom === true &&
    control === undefined &&
    mode !== 'compare' &&
    (channel === 'attribute' || channel === 'class') &&
    !needsAttributeGuard(name)
  ) {
    const helper = state.helpers.use(
      channel === 'class' ? 'setClass' : mode === 'claim' ? 'syncAttr' : 'writeAttr',
    );
    pushParts(state, [`${helper}(${elementVar}, ${literal}, (`, read, `${accessor}));`], anchor);
    return;
  }
  if (channel === 'boolean') {
    const boolean = state.helpers.global('Boolean');
    if (mode !== 'claim') {
      pushParts(
        state,
        [`${elementVar}.toggleAttribute(${literal}, ${boolean}((`, read, `${accessor})));`],
        anchor,
      );
      return;
    }
    const valueVar = nextName(state, 'value');
    pushParts(state, [`const ${valueVar} = ${boolean}((`, read, `${accessor}));`], anchor);
    push(
      state,
      `if (${elementVar}.hasAttribute(${literal}) !== ${valueVar}) ${elementVar}.toggleAttribute(${literal}, ${valueVar});`,
      anchor,
    );
    return;
  }
  if (channel === 'property') {
    if (!IDENTIFIER_PATTERN.test(name)) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
        `property '${name}' is not a valid identifier`,
        { file: '', start: 0, end: 0, line: 1, column: 1 },
      );
      return;
    }
    if (mode !== 'claim') {
      pushParts(state, [`${elementVar}[${literal}] = (`, read, `${accessor});`], anchor);
      return;
    }
    const valueVar = nextName(state, 'value');
    pushParts(state, [`const ${valueVar} = (`, read, `${accessor});`], anchor);
    if (control !== undefined) {
      const { first, previous } = control;
      // A shared prop version or keyed entry update may refresh this slot
      // without changing its model value. Keep the draft until it does change.
      push(
        state,
        `if (!${first} && ${state.helpers.global('Object')}.is(${previous}, ${valueVar})) return;`,
        anchor,
      );
      const liveValue = nextName(state, 'liveValue');
      const preserveDraft = nextName(state, 'preserveDraft');
      push(state, `const ${liveValue} = ${elementVar}.value;`, anchor);
      push(
        state,
        `const ${preserveDraft} = ${first} && ${liveValue} !== ${elementVar}.defaultValue && ${elementVar}.getAttribute("value") === ${state.helpers.use('attributeValueOf')}(${valueVar});`,
        anchor,
      );
      push(
        state,
        `if (!${preserveDraft} && ${liveValue} !== ${valueVar}) ${elementVar}.value = ${valueVar};`,
        anchor,
      );
      push(state, `${previous} = ${valueVar};`, anchor);
      push(state, `${first} = false;`, anchor);
      return;
    }
    push(
      state,
      `if (${elementVar}[${literal}] !== ${valueVar}) ${elementVar}[${literal}] = ${valueVar};`,
      anchor,
    );
    return;
  }
  // Class tokens coerce to a string and an empty class removes the attribute.
  // Ordinary attributes use null for removal and keep the empty string.
  const isClass = channel === 'class';
  const valueVar = nextName(state, isClass ? 'classValue' : 'value');
  const coerce = state.helpers.use(isClass ? 'classValueOf' : 'attributeValueOf');
  pushParts(state, [`const ${valueVar} = ${coerce}((`, read, `${accessor}));`], anchor);
  if (mode === 'claim' || isClass) {
    push(state, `if (${valueVar} === ${isClass ? '""' : 'null'}) {`, anchor);
    push(
      state,
      `  if (${elementVar}.hasAttribute(${literal})) ${elementVar}.removeAttribute(${literal});`,
      anchor,
    );
    push(state, `} else if (${elementVar}.getAttribute(${literal}) !== ${valueVar}) {`, anchor);
  } else {
    if (mode === 'compare') {
      push(state, `if (${elementVar}.getAttribute(${literal}) === ${valueVar}) return;`, anchor);
    }
    push(state, `if (${valueVar} === null) ${elementVar}.removeAttribute(${literal});`, anchor);
    push(state, `else {`, anchor);
  }
  if (!isClass) emitAttributeGuard(state, attribute, valueVar);
  push(state, `  ${elementVar}.setAttribute(${literal}, ${valueVar});`, anchor);
  push(state, `}`, anchor);
}
