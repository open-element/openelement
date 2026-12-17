/**
 * One request-time dynamic-attribute fragment of the SSR producer.
 *
 * Split from `server-emission.ts` so the emitter stays at its served size; the
 * producer dispatch stays there. This module owns what one dynamic attribute
 * renders as server bytes: presence booleans (`name=""`), typed attributes and
 * IDL properties rendered as their attribute form (F16), and the `class`
 * value-shape channel (`classValueOf`, omitted when empty).
 */

import { emitAttributeGuard } from './attribute-write.ts';
import { type FunctionModelAttribute } from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type EmitState } from './emission-state.ts';
import { nextName, pushParts, push } from './emission-text.ts';
import { recordFor, declareReads } from './emission-dependencies.ts';
import {
  ADMITTED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
} from './attribute-channels.ts';

/**
 * One request-time attribute fragment. `channel` is admitted by the leaf claim
 * boundary, so `attribute`/`boolean` are the only dynamic non-static channels
 * that can reach this emitter.
 */
export function emitSsrDynamicAttribute(
  state: EmitState,
  attribute: Extract<FunctionModelAttribute, { readonly kind: 'dynamic' }>,
  outVar: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  /**
   * When present, the same evaluated value is ALSO recorded as an `[name, value]`
   * pair. A nested custom-element host hands those pairs to the render's
   * expander, so the value is evaluated ONCE and both the serialized bytes and
   * the expander's props read that one evaluation — no second getter read.
   */
  pairsVar?: string,
  slotCaptureVar?: string,
  valueCaptureVar?: string,
): boolean {
  if (CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel)) return false;
  if (!ADMITTED_ATTRIBUTE_CHANNELS.has(attribute.channel)) return false;
  const record = recordFor(state, attribute.expression, records);
  if (record === null || !declareReads(state, record)) return false;
  const literal = JSON.stringify(attribute.name);
  const accessor = attribute.accessor ?? '';
  if (attribute.channel === 'class') {
    // The class value-shape channel: `classValueOf` joins strings/arrays/records
    // and an empty value renders NO attribute, so SSR and the client removal
    // rule agree byte-for-byte (a cleared class is an absent attribute, not
    // `class=""`).
    const valueVar = nextName(state, 'classValue');
    pushParts(
      state,
      [`const ${valueVar} = ${state.helpers.use('classValueOf')}((`, { record }, `${accessor}));`],
      attribute.span,
    );
    push(state, `if (${valueVar} !== "") {`, attribute.span);
    push(
      state,
      `  ${outVar}.push(${JSON.stringify(' class="')}, ${state.helpers.use('escapeAttrValue')}(${valueVar}), ${JSON.stringify('"')});`,
      attribute.span,
    );
    if (pairsVar !== undefined)
      push(state, `  ${pairsVar}.push([${literal}, ${valueVar}]);`, attribute.span);
    push(state, `}`, attribute.span);
    return true;
  }
  if (attribute.channel === 'boolean') {
    if (pairsVar !== undefined) {
      pushParts(
        state,
        [
          `if (${state.helpers.global('Boolean')}((`,
          { record },
          `${accessor}))) { ${outVar}.push(${JSON.stringify(` ${attribute.name}=""`)}); ${pairsVar}.push([${literal}, ${JSON.stringify('')}]); }`,
        ],
        attribute.span,
      );
      return true;
    }
    pushParts(
      state,
      [
        `if (${state.helpers.global('Boolean')}((`,
        { record },
        `${accessor}))) ${outVar}.push(${JSON.stringify(` ${attribute.name}=""`)});`,
      ],
      attribute.span,
    );
    return true;
  }
  // A property channel renders as an HTML attribute in SSR (F16). For
  // `<input value={x}>`, the parser sets the reset default from this attribute.
  // Claim uses the same representation to tell a replay of that default from
  // a different client value.
  if (attribute.channel !== 'attribute' && attribute.channel !== 'property') return false;
  const valueVar = nextName(state, 'value');
  pushParts(
    state,
    [
      `const ${valueVar} = ${state.helpers.use('attributeValueOf')}((`,
      { record },
      `${accessor}));`,
    ],
    attribute.span,
  );
  if (valueCaptureVar !== undefined) {
    push(state, `${valueCaptureVar} = ${valueVar};`, attribute.span);
  }
  if (slotCaptureVar !== undefined && attribute.name.toLowerCase() === 'slot') {
    push(state, `${slotCaptureVar} = ${valueVar} ?? "";`, attribute.span);
  }
  push(state, `if (${valueVar} !== null) {`, attribute.span);
  emitAttributeGuard(state, attribute, valueVar);
  push(
    state,
    `  ${outVar}.push(${JSON.stringify(` ${attribute.name}="`)}, ${state.helpers.use('escapeAttrValue')}(${valueVar}), ${JSON.stringify('"')});`,
    attribute.span,
  );
  if (pairsVar !== undefined)
    push(state, `  ${pairsVar}.push([${literal}, ${valueVar}]);`, attribute.span);
  push(state, `}`, attribute.span);
  return true;
}
