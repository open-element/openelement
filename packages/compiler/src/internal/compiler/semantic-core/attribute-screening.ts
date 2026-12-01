/**
 * The attribute-name screening grammar of the function-component lane.
 *
 * Split from `function-frontend.ts` so the frontend file stays at its served
 * size. These are the shared deny/name predicates every authored JSX attribute
 * passes before channel lowering: no unsafe names, no event-handler spellings
 * on the plain attribute channel, the trusted-HTML sink refused as a plain
 * attribute, and the shared forbidden-sink list screened in the Alpha15 order
 * (`prop` before `attr`/`bool`) so the OEC diagnostics stay identical.
 */

import type ts from 'typescript';
import { isSafeAttributeName } from './analyze-module.ts';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { CODES } from './component-body-grammar.ts';

/** The channel vocabulary `classifyIntrinsicAttribute` produces. */
export type AttributeChannel = ReturnType<
  typeof import('./attribute-classification.ts').classifyIntrinsicAttribute
>;

/** The frontend's one diagnostic port (keeps this module node/host-free). */
export type AttributeFail = (node: ts.Node, code: string, message: string) => void;

export function screenStaticAttribute(
  fail: AttributeFail,
  name: string,
  tag: string,
  node: ts.Node,
): boolean {
  if (name === 'innerHTML') {
    fail(
      node,
      'OEC9011',
      'attribute name "innerHTML" is unsafe as a static attribute — innerHTML opens only through ' +
        'the trusted-HTML sink: bind an Object-typed trustedHtml(...) property and carry the literal trustedHtml marker',
    );
    return true;
  }
  if (!isSafeAttributeName(name)) {
    fail(
      node,
      'OEC9011',
      `attribute name "${name}" is unsafe — names must be valid HTML attribute names, not event handlers (on*) or forbidden sinks; use an admitted attribute name`,
    );
    return true;
  }
  return screenForbiddenName(fail, name, node);
}

export function screenDynamicAttribute(
  fail: AttributeFail,
  name: string,
  tag: string,
  channel: AttributeChannel,
  property: ts.JsxAttribute,
): boolean {
  if (channel === 'html') {
    fail(
      property,
      CODES.security,
      'innerHTML sinks are not admitted by the M03 function-component model (the trusted-HTML ' +
        'capability contract is a class-authoring mechanism); fail closed',
    );
    return true;
  }
  if (channel === 'event') return false;
  if (!isSafeAttributeName(name)) {
    fail(
      property,
      'OEC9011',
      `attribute name "${name}" is unsafe — names must be valid HTML attribute names, not event handlers (on*) or forbidden sinks; use an admitted attribute name`,
    );
    return true;
  }
  return screenForbiddenName(fail, name, property);
}

function screenForbiddenName(fail: AttributeFail, name: string, node: ts.Node): boolean {
  // The Alpha15 core screens every dynamic/static sink name against the
  // shared deny list before its channel-specific lowering; mirror that order
  // (prop before attr/bool) so the OEC diagnostic is identical.
  let reason: string | null = null;
  for (const sinkKind of ['prop', 'bool', 'attr'] as const) {
    reason = forbiddenSinkReason(sinkKind, name);
    if (reason !== null) break;
  }
  if (reason === null) return false;
  fail(
    node,
    'OEC9011',
    `${reason} — the shared deny list screens every boundary; rename the attribute`,
  );
  return true;
}
