/**
 * Props-parameter shapes of the function-component grammar (compiler-private).
 *
 * A18-06 / #1820. A component may spell its props parameter two ways:
 *
 * - the NAMED record the lane has always admitted (`props: { a: string }`), read
 *   as `props.a` with per-read getter semantics;
 * - a DESTRUCTURED parameter (`{ a, b }: { a: string; b: boolean }`), which the
 *   compiler LOWERS onto that same named record: every read of a destructured
 *   shorthand name is a live `props.<member>` read (per-read getter semantics),
 *   not a snapshot, and the sidecar/typed-props gates keep working because the
 *   parameter's type annotation is untouched.
 *
 * The split out of `function-frontend.ts` keeps that file at its served size and
 * gives the shape rules one owner for both the frontend (validation + model
 * spelling) and, later, the JSX-spread key extraction (a `{...props}` spread
 * reads its key set from the same typed member list).
 *
 * Unsupported pattern variants stay source-located refusals: a rest element, a
 * default value, a computed property name and a nested destructuring pattern all
 * need value-shape machinery the props record does not carry, so they fail
 * closed instead of silently reading `undefined`.
 */

import ts from 'typescript';

/**
 * The compiler-owned record name a destructured parameter lowers to. It is the
 * emitted function's props alias, so an authored body binding with this name
 * collides and fails closed (the emitter's existing collision diagnostic).
 */
export const PROPS_RECORD_NAME = 'props';

/** The admitted spelling of one component's props parameter. */
export type PropsParameterShape =
  | { readonly kind: 'none' }
  | { readonly kind: 'named'; readonly name: string }
  | { readonly kind: 'destructured'; readonly record: string }
  | {
      readonly kind: 'refused';
      readonly node: ts.Node;
      readonly message: string;
      /**
       * `parameter` = not a props-record spelling at all (the pre-existing
       * `OEC9040` shape code); `pattern-variant` = an object-pattern element
       * shape this lowering does not carry (the `OEC9042` form code).
       */
      readonly refusal: 'parameter' | 'pattern-variant';
    };

/** Classify one component's first parameter; never throws, never guesses. */
export function classifyPropsParameter(
  parameter: ts.ParameterDeclaration | undefined,
): PropsParameterShape {
  if (parameter === undefined) return { kind: 'none' };
  if (ts.isIdentifier(parameter.name)) return { kind: 'named', name: parameter.name.text };
  if (!ts.isObjectBindingPattern(parameter.name)) {
    return {
      kind: 'refused',
      node: parameter,
      message: 'the props parameter must be an identifier or an object pattern',
      refusal: 'parameter',
    };
  }
  const pattern = parameter.name;
  for (const element of pattern.elements) {
    if (element.dotDotDotToken !== undefined) {
      return {
        kind: 'refused',
        node: element,
        message:
          'a rest element in the props parameter is outside the admitted grammar: the ' +
          'component reads a fixed typed props record, so name the forwarded members ' +
          'explicitly',
        refusal: 'pattern-variant',
      };
    }
    if (element.initializer !== undefined) {
      return {
        kind: 'refused',
        node: element,
        message:
          'a default value in the props parameter is outside the admitted grammar: the ' +
          'generated props record always supplies a declared value, so a default would ' +
          'never be observable — declare the default on the sidecar property instead',
        refusal: 'pattern-variant',
      };
    }
    if (!ts.isIdentifier(element.name)) {
      return {
        kind: 'refused',
        node: element.name,
        message:
          'a nested destructuring pattern in the props parameter is outside the admitted ' +
          'grammar: destructure one level of named members (`{ a, b }`) so each read lowers ' +
          'to one props-record member',
        refusal: 'pattern-variant',
      };
    }
    if (element.propertyName !== undefined && !isStaticPropertyName(element.propertyName)) {
      return {
        kind: 'refused',
        node: element.propertyName,
        message:
          'a computed property name in the props parameter is outside the admitted grammar: ' +
          'the props record members are static names',
        refusal: 'pattern-variant',
      };
    }
  }
  return { kind: 'destructured', record: PROPS_RECORD_NAME };
}

/** A binding-element property name that is statically readable. */
function isStaticPropertyName(node: ts.PropertyName): boolean {
  return ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node);
}
