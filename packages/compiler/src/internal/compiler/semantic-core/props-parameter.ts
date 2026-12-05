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
 * A rest element or a literal initializer makes an ordinary setup snapshot of
 * the record. The emitter preserves the native binding pattern.
 *
 * A19-01 widens both admitted spellings to ordinary TypeScript:
 *
 * - a parameter DEFAULT may be any STATIC primitive literal (string, number or
 *   boolean) — a computed default is still refused, because the props contract
 *   cannot freeze an expression into a descriptor row;
 * - a NESTED object pattern (`{ label: { name } }`) is admitted. Each bound
 *   identifier keeps live per-read getter semantics: a read lowers to the full
 *   props-record access path (`props.label.name`), so the reactive dependency
 *   stays the OUTERMOST member — one props member, one subscription.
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

/**
 * One identifier a destructured props parameter binds, and the props-record
 * access path its reads lower to (outermost member first).
 */
export interface PropsParameterBinding {
  /** The identifier the component body reads. */
  readonly name: string;
  /** The identifier node the pattern binds (binding-identity resolution). */
  readonly node: ts.Identifier;
  /** The props-record access path, outermost member first. */
  readonly path: readonly string[];
}

/** The admitted spelling of one component's props parameter. */
export type PropsParameterShape =
  | { readonly kind: 'none' }
  | { readonly kind: 'named'; readonly name: string }
  | {
      readonly kind: 'destructured';
      readonly record: string;
      readonly pattern: ts.ObjectBindingPattern;
      readonly bindings: readonly PropsParameterBinding[];
    }
  | {
      readonly kind: 'snapshot';
      readonly pattern: ts.ObjectBindingPattern;
      /**
       * EVERY identifier the pattern binds, in authored (written) order: the
       * nested leaves and the rest names too, each with its own identifier node.
       * The emitter preserves the native pattern verbatim, so every one of them
       * exists at runtime and must be declared as a setup capture — a model that
       * carried only the top-level element names would let a nested leaf fall
       * through to the host-binding record and emit a redeclaration.
       */
      readonly bindings: readonly PropsParameterBinding[];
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

/**
 * A default value the generated props contract can carry: a static string,
 * number or boolean literal. Anything else (a call, an identifier, a template
 * literal, a unary minus) is an expression the lane cannot freeze into a
 * descriptor row.
 */
function isStaticDefaultValue(node: ts.Expression): boolean {
  return (
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword
  );
}

interface PatternWalk {
  readonly bindings: PropsParameterBinding[];
  /** True when any element (at any depth) is a rest element or has a default. */
  snapshot: boolean;
}

interface PatternRefusal {
  readonly message: string;
  readonly node: ts.Node;
}

/** Walk one object pattern; returns the refusal, or null when admitted. */
function walkPattern(
  pattern: ts.ObjectBindingPattern,
  walk: PatternWalk,
  path: readonly string[],
): PatternRefusal | null {
  for (const element of pattern.elements) {
    if (element.dotDotDotToken !== undefined) {
      walk.snapshot = true;
      if (ts.isIdentifier(element.name) && element.name.text.startsWith('__oe_')) {
        return {
          node: element.name,
          message: 'props bindings beginning with "__oe_" are reserved for generated code',
        };
      }
      // A rest element binds a REAL identifier the native destructure creates, so
      // it is a pattern leaf like any other and the model must carry it. Its
      // props-record path is the enclosing one (the remaining members of that
      // object); a snapshot parameter never lowers onto the props record, so the
      // path is inert here.
      if (ts.isIdentifier(element.name)) {
        walk.bindings.push({ name: element.name.text, node: element.name, path });
      }
      continue;
    }
    if (element.propertyName !== undefined && !isStaticPropertyName(element.propertyName)) {
      return {
        node: element.propertyName,
        message:
          'a computed property name in the props parameter is outside the admitted grammar: ' +
          'the props record members are static names',
      };
    }
    const member = propsBindingPropertyName(element);
    if (member === null) {
      return {
        node: element.propertyName ?? element.name,
        message:
          'a computed property name in the props parameter is outside the admitted grammar: ' +
          'the props record members are static names',
      };
    }
    if (element.initializer !== undefined) {
      walk.snapshot = true;
      if (!isStaticDefaultValue(element.initializer)) {
        return {
          node: element.initializer,
          message:
            'a default value in the props parameter must be a static string, number or boolean ' +
            'literal; a computed default value is not carried by the generated props contract',
        };
      }
    }
    const failure = walkBindingName(element.name, walk, [...path, member]);
    if (failure !== null) return failure;
  }
  return null;
}

function walkBindingName(
  name: ts.BindingName,
  walk: PatternWalk,
  path: readonly string[],
): PatternRefusal | null {
  if (ts.isIdentifier(name)) {
    if (name.text.startsWith('__oe_')) {
      return {
        node: name,
        message: 'props bindings beginning with "__oe_" are reserved for generated code',
      };
    }
    walk.bindings.push({ name: name.text, node: name, path });
    return null;
  }
  if (!ts.isObjectBindingPattern(name)) {
    return {
      node: name,
      message:
        'an array destructuring pattern in the props parameter is outside the admitted ' +
        'grammar: destructure named props members with an object pattern',
    };
  }
  return walkPattern(name, walk, path);
}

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
  const walk: PatternWalk = { bindings: [], snapshot: false };
  const failure = walkPattern(pattern, walk, []);
  if (failure !== null) {
    return {
      kind: 'refused',
      node: failure.node,
      message: failure.message,
      refusal: 'pattern-variant',
    };
  }
  if (walk.snapshot) {
    // The emitter preserves the native pattern verbatim, so the model carries
    // EVERY leaf the walk recorded — nested identifiers and rest names included,
    // each with its own node — never only the top-level element names.
    return { kind: 'snapshot', pattern, bindings: walk.bindings };
  }
  return { kind: 'destructured', record: PROPS_RECORD_NAME, pattern, bindings: walk.bindings };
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
    'field-shape',
  );
  if ('reason' in resolved) return { reason: resolved.reason, node: resolved.node ?? annotation };
  const members: PropsParameterMember[] = [];
  for (const field of resolved.fields) {
    const { name } = field;
    if (name === null) {
      return {
        reason:
          'the props type contains a member whose name is not statically readable ' +
          '(a computed or index signature member); a spread needs named members',
        node: field.node,
      };
    }
    members.push({ name, node: field.nameNode });
  }
  return { members };
}
