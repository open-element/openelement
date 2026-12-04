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
 * A rest element or literal string initializer makes an ordinary setup
 * snapshot of the record. The emitter preserves the native binding pattern.
 */

import ts from 'typescript';
import { authoredPropsType } from './parse-module.ts';
import { resolvePropsTypeMembers, type PropsTypeModuleResolver } from './props-type.ts';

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
      readonly kind: 'snapshot';
      readonly pattern: ts.ObjectBindingPattern;
      readonly names: readonly string[];
    }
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
  const names: string[] = [];
  for (const element of pattern.elements) {
    if (element.initializer !== undefined && !ts.isStringLiteralLike(element.initializer)) {
      return {
        kind: 'refused',
        node: element,
        message:
          'a default value in the props parameter must be a string literal; other default values ' +
          'are not carried by the generated props contract',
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
    names.push(element.name.text);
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
  if (
    pattern.elements.some(
      (element) => element.dotDotDotToken !== undefined || element.initializer !== undefined,
    )
  ) {
    const reserved = pattern.elements.find(
      (element) => ts.isIdentifier(element.name) && element.name.text.startsWith('__oe_'),
    );
    if (reserved !== undefined) {
      return {
        kind: 'refused',
        node: reserved.name,
        message: 'props bindings beginning with "__oe_" are reserved for generated code',
        refusal: 'pattern-variant',
      };
    }
    return { kind: 'snapshot', pattern, names };
  }
  return { kind: 'destructured', record: PROPS_RECORD_NAME };
}

/** Authored property selected by an object binding, excluding the rest element. */
export function propsBindingPropertyName(element: ts.BindingElement): string | null {
  if (element.dotDotDotToken !== undefined) return null;
  const name = element.propertyName ?? element.name;
  return ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)
    ? name.text
    : null;
}

/** A binding-element property name that is statically readable. */
function isStaticPropertyName(node: ts.PropertyName): boolean {
  return ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node);
}

/** One statically known member of the props parameter's annotation. */
export interface PropsParameterMember {
  readonly name: string;
  /** The member's authored span (the diagnostic location). */
  readonly node: ts.Node;
}

/**
 * The statically determinable key set of a component's typed props parameter,
 * or the source-located reason the set cannot be proven.
 *
 * This is the key set a JSX spread (`{...props}`) expands to: an inline object
 * type literal, or a same-module non-generic interface/type alias of one. The
 * value types are deliberately ignored — a spread lowers EACH key through the
 * same name-based channel classifier an explicit attribute uses, so the lane
 * does not invent a second type system.
 */
export function propsParameterKeys(
  parameter: ts.ParameterDeclaration,
  resolveTypeModule?: PropsTypeModuleResolver,
):
  | { readonly members: readonly PropsParameterMember[] }
  | { readonly reason: string; readonly node: ts.Node } {
  const annotation = authoredPropsType(parameter);
  if (annotation === undefined) {
    return {
      reason:
        'the props parameter has no type annotation; a spread needs the statically ' +
        'determinable key set of a typed props parameter',
      node: parameter,
    };
  }
  const resolved = resolvePropsTypeMembers(
    parameter.getSourceFile(),
    annotation,
    resolveTypeModule,
  );
  if ('reason' in resolved) return { reason: resolved.reason, node: resolved.node ?? annotation };
  const members: PropsParameterMember[] = [];
  for (const member of resolved.members) {
    const name = staticMemberName(member);
    if (name === null) {
      return {
        reason:
          'the props type contains a member whose name is not statically readable ' +
          '(a computed or index signature member); a spread needs named members',
        node: member,
      };
    }
    members.push({ name, node: member.name ?? member });
  }
  return { members };
}

/** The statically readable name of one type element, or null. */
function staticMemberName(member: ts.TypeElement): string | null {
  if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member)) return null;
  const name = member.name;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}
