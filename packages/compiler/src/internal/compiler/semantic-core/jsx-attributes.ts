/**
 * The JSX attribute grammar of the function-component frontend
 * (compiler-private).
 *
 * Split out of `function-frontend.ts` (served size) so the admitted attribute
 * shapes live in one place:
 *
 * - one literal or one dynamic channel per explicit attribute, with the class
 *   literal/dynamic mutual-exclusion rule (`class` has one value);
 * - A18-06 / #1820 JSX spreads with a STATICALLY DETERMINABLE key set: the
 *   component's typed props record (`{...props}`) or a component-local
 *   `const attrs = { ... }` object literal (`{...attrs}`). A spread expands to
 *   explicit per-channel writes at the authored position, in source order, with
 *   left-to-right override (a later explicit attribute or spread key replaces an
 *   earlier entry for the same DOM name). The authored spread VALUE is the one
 *   lowered expression record every expanded key reads through a static member
 *   accessor, so the emitted write reads the live member exactly where the
 *   spread sits and every phase (mount/claim/SSR/update) uses the existing
 *   per-attribute machinery — no new node kind, no new emitter.
 *
 * Everything outside that set fails closed at the authored node with the
 * existing code vocabulary (`OEC9042` form, the screening codes for unsafe
 * names, the security code for `innerHTML`): a DOM spread source whose keys are not statically provable (a call, an imported
 * object, a rest/namespace member, a destructured parameter's local), a spread
 * carrying the `key`/`ref` identity/attach channels, and a spread on a
 * class-lane or server-function module (those lanes keep their own refusals).
 */

import ts from 'typescript';
import { isBindingWrite, isValueIdentifier } from './expression-refusals.ts';
import { type EvaluationMode, type ResolvedModule } from './scope-resolution.ts';
import type { FunctionExpressionRef, FunctionModelAttribute } from './function-frontend.ts';
import {
  type AttributeChannel,
  screenDynamicAttribute,
  screenStaticAttribute,
} from './attribute-screening.ts';
import { classifyIntrinsicAttribute } from './attribute-classification.ts';
import { CODES, spanOf, unwrap } from './component-body-grammar.ts';
import type { PropsTypeModuleResolver } from './props-type.ts';
import { propsParameterKeys } from './props-parameter.ts';

/** The frontend services one attribute build needs. */
export interface JsxAttributeHost {
  readonly sourceFile: ts.SourceFile;
  /** The module's A1 resolution (binding identity, not spelling). */
  readonly resolved: ResolvedModule;
  /** The component whose subtree is being built (spread key facts come from it). */
  readonly componentNode: ts.FunctionLikeDeclaration | null;
  readonly resolveTypeModule?: PropsTypeModuleResolver | undefined;
  /** The enclosing statement entry mode (setup/inline/derived/...). */
  readonly entryMode: EvaluationMode;
  /** Lower one authored expression (the frontend's registry port). */
  readonly expression: (
    node: ts.Expression,
    mode: EvaluationMode,
    event?: true,
  ) => FunctionExpressionRef | null;
  /** Source-located refusal port. */
  readonly fail: (node: ts.Node, code: string, message: string) => void;
}

/** One spread's statically proven expansion. */
interface SpreadExpansion {
  /** The authored spread value (`props` / `attrs`); each key lowers its own read. */
  readonly expression: ts.Expression;
  readonly keys: readonly string[];
  readonly node: ts.Node;
}

/** Which class value channel the element has already taken. */
interface ClassChannels {
  literal: boolean;
  dynamic: boolean;
}

/**
 * Enforce the one-class-value rule for one built class attribute (#1820
 * verifier G1): an element carries exactly one literal class or one dynamic
 * class channel, never both, and a spread-carried class may not override an
 * earlier literal one. Returns false when the authored value was refused.
 */
function noteClassAttribute(
  host: JsxAttributeHost,
  channels: ClassChannels,
  kind: 'literal' | 'dynamic' | 'spread',
  node: ts.Node,
): boolean {
  const conflict =
    kind === 'spread'
      ? channels.literal
        ? 'the element already carries a literal class: the class attribute has one value, so a ' +
          'literal class and a spread-carried class are mutually exclusive'
        : null
      : kind === 'literal'
        ? channels.dynamic
          ? 'the element already carries a dynamic class channel: the class attribute has one ' +
            'value, so a literal class and a dynamic class are mutually exclusive'
          : null
        : channels.literal
          ? 'the element already carries a literal class: the class attribute has one value, so a ' +
            'literal class and a dynamic class are mutually exclusive'
          : null;
  if (conflict !== null) {
    host.fail(node, CODES.form, conflict);
    return false;
  }
  if (kind === 'literal') channels.literal = true;
  else channels.dynamic = true;
  return true;
}

/**
 * Build one JSX element's model attributes. Explicit attributes keep the
 * pre-spread lowering exactly (including its byte paths); a spread switches the
 * element to the source-ordered override map.
 */
export function buildJsxAttributes(
  host: JsxAttributeHost,
  attributes: ts.JsxAttributes,
  tag: string,
  intrinsic: boolean,
): readonly FunctionModelAttribute[] {
  const hasSpread = attributes.properties.some(ts.isJsxSpreadAttribute);
  if (!hasSpread || !intrinsic) {
    return buildExplicitAttributes(host, attributes, tag, intrinsic, hasSpread);
  }

  const ordered = new Map<string, FunctionModelAttribute>();
  const classChannels: ClassChannels = { literal: false, dynamic: false };
  const add = (attribute: FunctionModelAttribute): void => {
    // A later entry with the same DOM name replaces the earlier one (TSX-11
    // left-to-right override). Insertion order is preserved for the surviving
    // entry, so writes keep source order relative to the other names.
    ordered.delete(attribute.name);
    ordered.set(attribute.name, attribute);
  };
  for (const property of attributes.properties) {
    if (ts.isJsxSpreadAttribute(property)) {
      const expansion = expandSpread(host, property);
      if (expansion === null) continue;
      for (const key of expansion.keys) {
        const channel = classifyIntrinsicAttribute(key, tag);
        const reserved = reservedSpreadChannel(channel);
        if (reserved !== null) {
          host.fail(expansion.node, CODES.form, reserved);
          continue;
        }
        if (channel === 'html') {
          host.fail(
            expansion.node,
            CODES.security,
            'innerHTML sinks are not admitted by the M03 function-component model (the ' +
              'trusted-HTML capability contract is a class-authoring mechanism); fail closed',
          );
          continue;
        }
        if (screenDynamicAttribute((n, c, m) => host.fail(n, c, m), key, channel, property)) {
          continue;
        }
        // Event keys are attach-once handlers; every other channel keeps the
        // enclosing entry mode, exactly like the explicit channel lowering.
        const built = host.expression(
          expansion.expression,
          channel === 'event' ? 'handler' : host.entryMode,
        );
        if (built === null) continue;
        if (channel === 'class') {
          // #1820 verifier G1: the one-class-value rule must hold for a
          // spread-carried class too, otherwise an earlier literal class is
          // silently overridden (the explicit-attribute path already refuses
          // this mix). Refuse instead of leaving a dead authored value.
          if (!noteClassAttribute(host, classChannels, 'spread', expansion.node)) continue;
        }
        add({
          kind: 'dynamic',
          name: key,
          channel,
          expression: built,
          accessor: memberAccessor(key),
          span: spanOf(host.sourceFile, property),
        });
      }
      continue;
    }
    const built = buildExplicitAttribute(host, property, tag, intrinsic);
    if (built === null) continue;
    if (built.name === 'class') {
      const kind =
        built.kind === 'static' ? 'literal' : built.channel === 'class' ? 'dynamic' : null;
      if (kind !== null && !noteClassAttribute(host, classChannels, kind, property)) continue;
    }
    add(built);
  }
  return [...ordered.values()];
}

/** The class literal/dynamic mix rule applies to residual explicit entries too. */
function reservedSpreadChannel(channel: AttributeChannel): string | null {
  if (channel === 'key') {
    return (
      'a spread may not carry the reserved `key` identity channel: key is list identity, ' +
      'not a DOM write — write `key={…}` explicitly on the element'
    );
  }
  if (channel === 'ref') {
    return (
      'a spread may not carry the reserved `ref` attach channel: write `ref={handle}` ' +
      'explicitly on the element'
    );
  }
  return null;
}

/** The member accessor a spread key appends to the lowered source record. */
export function memberAccessor(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`;
}

/**
 * Expand one supported spread to its statically proven keys, or refuse with a
 * source-located diagnostic and return null.
 */
function expandSpread(
  host: JsxAttributeHost,
  property: ts.JsxSpreadAttribute,
): SpreadExpansion | null {
  const argument = property.expression;
  const refuse = (node: ts.Node, message: string): null => {
    host.fail(node, CODES.form, message);
    return null;
  };
  if (!ts.isIdentifier(argument)) {
    return refuse(
      argument,
      'a JSX spread needs a statically determinable key set: spread the typed props record ' +
        '(`{...props}`) or a component-local object literal binding (`const attrs = { ... }`), ' +
        'not a call, member access or literal',
    );
  }
  const binding = host.resolved.resolveIdentifier(argument);
  if (binding === undefined) {
    return refuse(
      argument,
      `the spread source '${argument.text}' does not resolve to a binding; a spread needs the ` +
        'typed props record or a component-local object literal binding',
    );
  }
  if (binding.origin.form === 'prop-param') {
    const parameter = host.componentNode?.parameters[0];
    if (parameter === undefined) return refuse(argument, 'the props parameter was not found');
    const resolved = propsParameterKeys(parameter, host.resolveTypeModule);
    if ('reason' in resolved) return refuse(resolved.node, resolved.reason);
    return {
      expression: argument,
      keys: resolved.members.map((member) => member.name),
      node: property,
    };
  }
  if (binding.origin.form === 'prop-param-member') {
    return refuse(
      argument,
      `the spread source '${argument.text}' is one destructured props member, not the props ` +
        'record: a destructured parameter has no spreadable record — declare the named record ' +
        '(`props: { … }`) to spread it',
    );
  }
  if (binding.origin.form !== 'local') {
    return refuse(
      argument,
      `the spread source '${argument.text}' is not a component-local object: a spread needs the ` +
        'typed props record or a component-local object literal binding',
    );
  }
  const keys = localSpreadKeys(host, binding.declarationSpan.start);
  if (!keys) {
    return refuse(
      argument,
      `the spread source '${argument.text}' has no statically determinable key set: use a setup ` +
        'const that never escapes or mutates, with static property names and the same keys in each conditional arm ' +
        '(no methods, accessors, computed names or nested spreads)',
    );
  }
  return { expression: argument, keys, node: property };
}

/** A write or escape through any alias invalidates every possible source. */
function unstableSpreadBindings(body: ts.Block, resolved: ResolvedModule): Set<number> {
  const unstable = new Set<number>();
  const sources = new Map<number, number[]>();
  function inspect(node: ts.Node): void {
    if (ts.isTypeNode(node)) return;
    if (!ts.isIdentifier(node) || !isValueIdentifier(node)) return ts.forEachChild(node, inspect);
    const binding = resolved.resolveIdentifier(node);
    if (binding?.origin.form !== 'local') return;
    const id = binding.declarationSpan.start;
    let value: ts.Expression = node;
    while (true) {
      const parent = value.parent;
      if (ts.isExpression(parent) && unwrap(parent) !== parent) value = parent;
      else if (ts.isConditionalExpression(parent) && parent.condition !== value) value = parent;
      else break;
    }
    const use = value.parent;
    if (ts.isJsxSpreadAttribute(use) || ts.isSpreadAssignment(use)) return;
    if (
      ts.isVariableDeclaration(use) &&
      ts.isIdentifier(use.name) &&
      ts.isVariableDeclarationList(use.parent) &&
      use.parent.flags & ts.NodeFlags.Const
    ) {
      const alias = use.name.getStart();
      sources.set(alias, [...(sources.get(alias) ?? []), id]);
      return;
    }
    if (
      (ts.isPropertyAccessExpression(use) || ts.isElementAccessExpression(use)) &&
      use.expression === value &&
      !isBindingWrite(use)
    ) {
      // A method can mutate its receiver, even when its return value is unused.
      let member: ts.Expression = use;
      while (ts.isExpression(member.parent) && unwrap(member.parent) !== member)
        member = member.parent;
      const parent = member.parent;
      if (
        !(ts.isCallExpression(parent) && parent.expression === member) &&
        !(ts.isTaggedTemplateExpression(parent) && parent.tag === member)
      )
        return;
    }
    unstable.add(id);
  }
  inspect(body);
  // Set iteration also visits entries added while tracing transitive aliases.
  for (const alias of unstable) for (const id of sources.get(alias) ?? []) unstable.add(id);
  return unstable;
}

/**
 * Prove only keys. JavaScript evaluates the chosen object once in setup.
 * Distinct shapes cannot be merged: an absent key would incorrectly erase
 * an earlier explicit attribute. Follow binding identities, never names.
 */
function localSpreadKeys(host: JsxAttributeHost, start: number): string[] | undefined {
  const body = host.componentNode?.body;
  if (!body || !ts.isBlock(body)) return;
  const unstable = unstableSpreadBindings(body, host.resolved);
  const locals = new Map<number, string[]>();
  function keys(expression: ts.Expression): string[] | undefined {
    const value = unwrap(expression);
    if (ts.isIdentifier(value)) {
      const binding = host.resolved.resolveIdentifier(value);
      return binding && locals.get(binding.declarationSpan.start);
    }
    if (ts.isConditionalExpression(value)) {
      const left = keys(value.whenTrue);
      const right = keys(value.whenFalse);
      return left &&
        right &&
        left.length === right.length &&
        left.every((key, i) => key === right[i])
        ? left
        : undefined;
    }
    if (!ts.isObjectLiteralExpression(value)) return;
    const names = value.properties.map(staticObjectKey);
    if (names.every((key) => key !== null)) return names;
  }
  for (const statement of body.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const immutable = statement.declarationList.flags & ts.NodeFlags.Const;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
      if (!immutable && !ts.isObjectLiteralExpression(declaration.initializer)) continue;
      const names = keys(declaration.initializer);
      const position = declaration.name.getStart(host.sourceFile);
      if (unstable.has(position)) continue;
      if (position === start) return names;
      if (immutable && names) locals.set(position, names);
    }
  }
  return undefined;
}

/** The static property name of one object-literal member, or null. */
function staticObjectKey(member: ts.ObjectLiteralElementLike): string | null {
  if (ts.isShorthandPropertyAssignment(member)) return member.name.text;
  if (!ts.isPropertyAssignment(member)) return null;
  const name = member.name;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

/** The pre-spread explicit-attribute lowering (unchanged bytes for a spread-free element). */
function buildExplicitAttributes(
  host: JsxAttributeHost,
  attributes: ts.JsxAttributes,
  tag: string,
  intrinsic: boolean,
  componentSpread: boolean,
): readonly FunctionModelAttribute[] {
  const built: FunctionModelAttribute[] = [];
  const classChannels: ClassChannels = { literal: false, dynamic: false };
  for (const property of attributes.properties) {
    if (ts.isJsxSpreadAttribute(property)) continue;
    const attribute = buildExplicitAttribute(host, property, tag, intrinsic, componentSpread);
    if (attribute === null) continue;
    if (intrinsic && attribute.name === 'class') {
      const kind =
        attribute.kind === 'static' ? 'literal' : attribute.channel === 'class' ? 'dynamic' : null;
      if (kind !== null && !noteClassAttribute(host, classChannels, kind, property)) continue;
    }
    built.push(attribute);
  }
  return built;
}

/** One explicit JSX attribute, or null when it is screened/refused. */
function buildExplicitAttribute(
  host: JsxAttributeHost,
  property: ts.JsxAttribute,
  tag: string,
  intrinsic: boolean,
  componentSpread = false,
): FunctionModelAttribute | null {
  const name = property.name.getText(host.sourceFile);
  const initializer = property.initializer;
  if (initializer === undefined || ts.isStringLiteral(initializer)) {
    if (intrinsic && screenStaticAttribute((n, c, m) => host.fail(n, c, m), name, property)) {
      return null;
    }
    return {
      kind: 'static',
      name,
      value: initializer === undefined ? 'true' : initializer.text,
      ...(componentSpread && initializer === undefined ? { bare: true } : {}),
      span: spanOf(host.sourceFile, property),
    };
  }
  if (!ts.isJsxExpression(initializer) || initializer.expression === undefined) return null;
  const expressionNode = initializer.expression;
  const channel =
    componentSpread && name !== 'key' && name !== 'ref'
      ? 'attribute'
      : classifyIntrinsicAttribute(name, tag);
  if (
    intrinsic &&
    screenDynamicAttribute((n, c, m) => host.fail(n, c, m), name, channel, property)
  ) {
    return null;
  }
  // Event and ref values are attach-once client channels, not tracked slots:
  // handler mode records their reads (so the generator can declare them)
  // without reactive dependencies, so a replacement cannot be mistaken for a
  // tracked write and a ref handler is evaluated once at attach (element) /
  // detach (null). Every other channel keeps the enclosing entry mode.
  const mode =
    channel === 'event' || channel === 'ref'
      ? 'handler'
      : channel === 'key'
        ? 'key'
        : host.entryMode;
  const expression = host.expression(
    expressionNode,
    mode,
    intrinsic && channel === 'event' ? true : undefined,
  );
  if (expression === null) return null;
  return {
    kind: 'dynamic',
    name,
    channel,
    expression,
    span: spanOf(host.sourceFile, property),
  };
}
