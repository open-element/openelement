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
 * A rest element makes an ordinary setup snapshot of the record; the emitter
 * preserves the native binding pattern. A STATIC literal default on a plain
 * identifier binding does NOT (A19-01, below).
 *
 * A19-01 widens both admitted spellings to ordinary TypeScript:
 *
 * - a parameter DEFAULT may be any STATIC primitive literal (string, number or
 *   boolean) — a computed default is still refused, because the props contract
 *   cannot freeze an expression into a descriptor row. A static default on a
 *   PLAIN IDENTIFIER binding keeps that binding a LIVE props member: the
 *   parameter stays `destructured`, and the read site emits the fallback
 *   `(props.<path> === undefined ? <literal> : props.<path>)`. A default on an
 *   element whose NAME is not a plain identifier (a nested pattern) still
 *   forces the whole parameter to `snapshot`, because no props-record access
 *   path can reproduce a default that belongs to the nested pattern itself;
 * - a NESTED object pattern (`{ label: { name } }`) is admitted. Each bound
 *   identifier keeps live per-read getter semantics: a read lowers to the full
 *   props-record access path (`props.label.name`), so the reactive dependency
 *   stays the OUTERMOST member — one props member, one subscription.
 *
 * A19-01's live-default widening is a FLAT-parameter rule. Once the parameter
 * binds at least one NESTED pattern element, any element that carries a default
 * value or is a rest element demotes the WHOLE parameter to `snapshot` again:
 * a parameter that mixes a nested pattern with a default can no longer be
 * reproduced by per-read props-record fallbacks, so the emitter keeps
 * the native destructure and every leaf — nested ones included — becomes a
 * retained setup capture. A parameter with NO default and NO rest element is
 * unaffected and keeps the live nested lowering above.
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

/** The reserved generated-code prefix, and the ONE refusal that names it. */
const RESERVED_BINDING_PREFIX = '__oe_';
const RESERVED_BINDING_REFUSAL =
  'props bindings beginning with "__oe_" are reserved for generated code';

/** The ONE refusal for a computed member name in the props parameter. */
const COMPUTED_PROPS_MEMBER_REFUSAL =
  'a computed property name in the props parameter is outside the admitted grammar: ' +
  'the props record members are static names';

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
  /**
   * A19-01: the authored STATIC literal default this element carries, when it
   * has one. It is carried on the binding (not on the parameter) so a
   * DEFAULTED element stays a LIVE props member and its read site emits the
   * fallback — a path that keeps caller-resolved props applies the authored
   * default nowhere else, so the read itself is the one place it can live.
   */
  readonly defaultLiteral?: ts.Expression;
}

/**
 * The node-free facts of one authored static default literal, carried to the
 * read site so the lowering can REBUILD the literal instead of reusing an
 * authored node (a reused authored node would be re-marked by the anchor walk
 * and keep the marker comment after the transform is disposed).
 */
export interface StaticDefaultLiteral {
  /** Which static literal the authored initializer is. */
  readonly kind: 'string' | 'number' | 'boolean';
  /** The literal's authored text (a numeric literal keeps its own spelling). */
  readonly text: string;
}

/** One defaulted binding's fallback: its literal plus the path its reads use. */
export interface PropsMemberDefault extends StaticDefaultLiteral {
  /** The props-record access path this binding's reads lower to. */
  readonly path: readonly string[];
}

/** The static-literal facts of an initializer, or `null` when it is not one. */
export function staticDefaultLiteral(node: ts.Expression): StaticDefaultLiteral | null {
  if (ts.isStringLiteralLike(node)) return { kind: 'string', text: node.text };
  if (ts.isNumericLiteral(node)) return { kind: 'number', text: node.text };
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { kind: 'boolean', text: 'true' };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { kind: 'boolean', text: 'false' };
  return null;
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
 * descriptor row. The ONE predicate both this classifier and the scope
 * resolver use, so a live-member admission can never disagree with the shape.
 */
export function isStaticDefaultValue(node: ts.Expression): boolean {
  return staticDefaultLiteral(node) !== null;
}

interface PatternWalk {
  readonly bindings: PropsParameterBinding[];
  /**
   * True when any element (at any depth) forces the whole parameter to be an
   * ordinary setup snapshot on its own: a rest element, or a default on an
   * element whose NAME is not a plain identifier.
   */
  snapshot: boolean;
  /**
   * True when any element (at any depth) carries a default value or is a rest
   * element. A FLAT parameter with this flag still lowers live (A19-01); it
   * only demotes the parameter when `nested` is set too.
   */
  defaulted: boolean;
  /**
   * True when any element (at any depth) binds a NESTED object pattern. The
   * live per-read lowering is sound for a nested pattern on its own; combined
   * with `defaulted` the whole parameter becomes a setup snapshot.
   */
  nested: boolean;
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
      walk.defaulted = true;
      if (ts.isIdentifier(element.name) && element.name.text.startsWith(RESERVED_BINDING_PREFIX)) {
        return { node: element.name, message: RESERVED_BINDING_REFUSAL };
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
        message: COMPUTED_PROPS_MEMBER_REFUSAL,
      };
    }
    const member = propsBindingPropertyName(element);
    if (member === null) {
      return {
        node: element.propertyName ?? element.name,
        message: COMPUTED_PROPS_MEMBER_REFUSAL,
      };
    }
    if (element.initializer !== undefined) {
      if (!isStaticDefaultValue(element.initializer)) {
        return {
          node: element.initializer,
          message:
            'a default value in the props parameter must be a static string, number or boolean ' +
            'literal; a computed default value is not carried by the generated props contract',
        };
      }
      // A19-01: a STATIC literal default on a PLAIN IDENTIFIER binding no longer
      // demotes the whole parameter. The binding stays a LIVE props member and
      // the read site carries the `=== undefined` fallback (see
      // `staticDefaultLiteral`), so a post-mount property write still
      // re-renders. An element whose NAME is not a plain identifier keeps the
      // snapshot behaviour: its default belongs to the nested pattern itself,
      // which no props-record access path can reproduce.
      //
      // The flag pair below widens that: a default anywhere in a parameter that
      // ALSO binds a nested pattern demotes the whole parameter (`defaulted` +
      // `nested` in `classifyPropsParameter`), so `{ a: { b }, c = 1 }` keeps
      // its native destructure and every leaf is a retained setup capture.
      walk.defaulted = true;
      if (!ts.isIdentifier(element.name)) walk.snapshot = true;
    }
    const failure = walkBindingName(element.name, walk, [...path, member], element.initializer);
    if (failure !== null) return failure;
  }
  return null;
}

function walkBindingName(
  name: ts.BindingName,
  walk: PatternWalk,
  path: readonly string[],
  defaultLiteral?: ts.Expression,
): PatternRefusal | null {
  if (ts.isIdentifier(name)) {
    if (name.text.startsWith(RESERVED_BINDING_PREFIX)) {
      return { node: name, message: RESERVED_BINDING_REFUSAL };
    }
    walk.bindings.push({
      name: name.text,
      node: name,
      path,
      ...(defaultLiteral === undefined ? {} : { defaultLiteral }),
    });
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
  walk.nested = true;
  return walkPattern(name, walk, path);
}

/** Classify one component's first parameter; never throws, never guesses. */
export function classifyPropsParameter(
  parameter: ts.ParameterDeclaration | undefined,
): PropsParameterShape {
  if (parameter === undefined) return { kind: 'none' };
  if (ts.isIdentifier(parameter.name)) {
    // The named parameter is emitted verbatim as the props alias of the
    // generated mount/claim/SSR prologues, so the `__oe_` prefix — reserved for
    // generated code — is refused here exactly like the object-pattern
    // spellings below, at the AUTHORED identifier. Refusing in the grammar
    // (rather than downstream) is what makes the diagnostic land on the
    // parameter instead of a synthesized file-start span (ADR-0185 D-6).
    if (parameter.name.text.startsWith(RESERVED_BINDING_PREFIX)) {
      return {
        kind: 'refused',
        node: parameter.name,
        message: 'a props parameter beginning with "__oe_" is reserved for generated code',
        refusal: 'pattern-variant',
      };
    }
    return { kind: 'named', name: parameter.name.text };
  }
  if (!ts.isObjectBindingPattern(parameter.name)) {
    return {
      kind: 'refused',
      node: parameter,
      message: 'the props parameter must be an identifier or an object pattern',
      refusal: 'parameter',
    };
  }
  const pattern = parameter.name;
  const walk: PatternWalk = { bindings: [], snapshot: false, defaulted: false, nested: false };
  const failure = walkPattern(pattern, walk, []);
  if (failure !== null) {
    return {
      kind: 'refused',
      node: failure.node,
      message: failure.message,
      refusal: 'pattern-variant',
    };
  }
  if (walk.snapshot || (walk.defaulted && walk.nested)) {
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

/**
 * A19-01 — whether one binding element lowers to LIVE props-member reads.
 *
 * The classifier (`classifyPropsParameter`) and the scope resolver
 * (`declarePropsMember`) MUST agree on this answer: a parameter classified
 * `destructured` whose element the resolver still declared as a plain local
 * would emit a host binding nothing provides. So the predicate is owned here,
 * once.
 *
 * A rest element and a computed property name are never live. A default keeps
 * the element live only when it is a STATIC literal on a PLAIN IDENTIFIER name
 * — the read site then carries the `=== undefined` fallback. A default on a
 * nested pattern keeps the current snapshot behaviour.
 *
 * This is the ELEMENT-level predicate. The PARAMETER-level decision belongs to
 * `classifyPropsParameter`, which returns `snapshot` for a parameter that mixes
 * a nested pattern with any default or rest element; the scope resolver only
 * consults this predicate when the classifier returned a live shape, so the two
 * can never disagree.
 */
export function isLivePropsMemberElement(element: ts.BindingElement): boolean {
  if (element.dotDotDotToken !== undefined) return false;
  if (element.propertyName !== undefined && !isStaticPropertyName(element.propertyName)) {
    return false;
  }
  if (propsBindingPropertyName(element) === null) return false;
  if (element.initializer === undefined) return true;
  return ts.isIdentifier(element.name) && isStaticDefaultValue(element.initializer);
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
