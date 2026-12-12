/**
 * Claim-period attribute write (one channel, compare-write over borrowed DOM).
 *
 * Split from `claim-emission.ts` so the claim emitter stays at its served size;
 * the phase dispatch stays there, this module owns the per-channel write rule
 * (presence booleans, IDL properties, typed attributes, and the `class`
 * value-shape channel).
 */

import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type EmitState,
  nextName,
  pushParts,
  push,
  type SpanLike,
  IDENTIFIER_PATTERN,
  diag,
} from './emission.ts';
import { emitAttributeWrite } from './mount-dom-emission.ts';

export interface InputValueClaim {
  readonly first: string;
  readonly previous: string;
}

/**
 * Claim-period attribute write. Each channel compares the current DOM to the
 * target value. `assertSafeUrlAttribute` runs before setting a string
 * attribute. The first value write to an input preserves live edits when
 * the binding still carries the server default.
 */
export function emitClaimAttributeWrite(
  state: EmitState,
  elementVar: string,
  name: string,
  channel: string,
  record: LoweredExpressionRecord,
  anchor: SpanLike,
  inputValueClaim?: InputValueClaim,
  accessor = '',
  value?: string,
): void {
  if (channel === 'class') {
    // Mount already compares the live class before writing to borrowed DOM.
    emitAttributeWrite(state, elementVar, name, channel, record, anchor, true, accessor, value);
    return;
  }
  const read = value ?? { record };
  const literal = JSON.stringify(name);
  if (channel === 'boolean') {
    const valueVar = nextName(state, 'value');
    pushParts(
      state,
      [`const ${valueVar} = ${state.helpers.global('Boolean')}((`, read, `${accessor}));`],
      anchor,
    );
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
    const valueVar = nextName(state, 'value');
    pushParts(state, [`const ${valueVar} = (`, read, `${accessor});`], anchor);
    if (inputValueClaim !== undefined) {
      const { first, previous } = inputValueClaim;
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
  const valueVar = nextName(state, 'value');
  pushParts(
    state,
    [`const ${valueVar} = ${state.helpers.use('attributeValueOf')}((`, read, `${accessor}));`],
    anchor,
  );
  push(state, `if (${valueVar} === null) {`, anchor);
  push(
    state,
    `  if (${elementVar}.hasAttribute(${literal})) ${elementVar}.removeAttribute(${literal});`,
    anchor,
  );
  push(state, `} else if (${elementVar}.getAttribute(${literal}) !== ${valueVar}) {`, anchor);
  push(state, `  ${state.helpers.use('assertSafeUrlAttribute')}(${literal}, ${valueVar});`, anchor);
  push(state, `  ${elementVar}.setAttribute(${literal}, ${valueVar});`, anchor);
  push(state, `}`, anchor);
}
