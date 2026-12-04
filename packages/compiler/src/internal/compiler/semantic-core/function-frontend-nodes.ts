/**
 * The function frontend JSX node walk: elements, component references, attributes, slots, conditions and lists.
 *
 * Split out of `function-frontend.ts` (Alpha18 bigpass-l2); every body below is
 * the original builder's method text moved verbatim. The methods live in a
 * receiver-typed method table that `function-frontend-builder.ts` installs on
 * the ONE builder prototype: the frontend is a single state machine whose
 * passes call each other in both directions (an expression lowers a JSX recipe
 * through the node walk, the node walk lowers slots back through the expression
 * pass), so a table keeps the bodies byte-identical while every module stays a
 * DAG leaf that imports only the type of the shared receiver.
 */

import ts from 'typescript';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { VOID_TAGS } from '@openelement/protocol/void-tags';
import { buildJsxAttributes } from './jsx-attributes.ts';
import { isComponentTag } from './attribute-classification.ts';
import { propsParameterKeys } from './props-parameter.ts';
import { localComponentChoice } from './component-choice.ts';
import { isTextRead } from './component-text-grammar.ts';
import { CODES, spanOf, unwrap } from './component-body-grammar.ts';
import { GUARD_FALLTHROUGH } from './function-model.ts';
import type { TrackedRegistryChoice } from './component-registry.ts';
import type {
  FunctionExpressionRef,
  FunctionModelAttribute,
  FunctionModelBranchLocal,
  FunctionModelComponentRef,
  FunctionModelComponentSpread,
  FunctionModelDynamicAttribute,
  FunctionModelElement,
  FunctionModelFragment,
  FunctionModelList,
  FunctionModelNode,
} from './function-model.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

function buildTrackedRegistry(
  builder: FunctionFrontendBuilder,
  choice: TrackedRegistryChoice,
): FunctionModelNode | null {
  const { jsx, targets } = choice;
  const opening = ts.isJsxElement(jsx) ? jsx.openingElement : jsx;
  const firstArm = GUARD_FALLTHROUGH + 1;
  const test = builder.expression(choice.key, builder.currentEntryMode(), {
    componentRegistry: choice.entries.map(([key, arm]) => [key, arm + firstArm]),
  });
  const ref = builder.buildComponentRef(jsx, opening, targets[0]!, false);
  if (test === null || ref === null) return null;
  // Statement guards use positive selectors. This registry's authored site
  // uniquely identifies its separate cached selection within the same body.
  const selector = -1 - ref.span.start;
  let branch: FunctionModelNode = { ...ref, name: targets.at(-1)! };
  for (let arm = targets.length - 2; arm >= 0; arm -= 1) {
    branch = {
      kind: 'condition',
      test,
      componentCase: arm,
      guardMatch: { selector, arm: arm + firstArm },
      consequent: [{ ...ref, name: targets[arm]! }],
      alternate: [branch],
      span: ref.span,
    };
  }
  return {
    kind: 'condition',
    test,
    guardSelection: { selector, steps: [], registryLookup: true },
    consequent: [branch],
    alternate: null,
    span: ref.span,
  };
}

/** Find the initializer of this lexical binding, never a similarly named object. */
function copiedPropsOperand(
  builder: FunctionFrontendBuilder,
  reference: ts.Identifier,
): ts.Identifier | null {
  const body = builder.currentComponentNode?.body;
  const binding = builder.resolved.resolveIdentifier(reference);
  if (binding?.origin.form !== 'local' || body === undefined || !ts.isBlock(body)) return null;
  for (const statement of body.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      !(statement.declarationList.flags & ts.NodeFlags.Const)
    )
      continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (name.getStart() !== binding.declarationSpan.start || initializer === undefined) continue;
      const value = unwrap(initializer);
      if (!ts.isObjectLiteralExpression(value) || value.properties.length !== 1) return null;
      const spread = value.properties[0]!;
      if (!ts.isSpreadAssignment(spread)) return null;
      const operand = unwrap(spread.expression);
      if (!ts.isIdentifier(operand)) return null;
      // The copy is ordinary data and may outlive the recipe's connection.
      // Trust its children key only if the object cannot escape or be mutated.
      const escapes = (node: ts.Node): boolean => {
        if (
          node !== name &&
          ts.isIdentifier(node) &&
          node.text === reference.text &&
          builder.resolved.resolveIdentifier(node)?.declarationSpan.start ===
            binding.declarationSpan.start
        ) {
          let wrapped: ts.Node = node;
          while (ts.isExpression(wrapped.parent) && unwrap(wrapped.parent) === node)
            wrapped = wrapped.parent;
          return !ts.isJsxSpreadAttribute(wrapped.parent);
        }
        return ts.forEachChild(node, escapes) === true;
      };
      return escapes(body) ? null : operand;
    }
  }
  return null;
}

/**
 * A void element has no content model. Whitespace-only JSX text and an empty
 * JSX expression slot are formatting and emit no child; any real child is a
 * source diagnostic rather than a child the mount appends and the SSR producer
 * silently drops.
 */
function hasMeaningfulVoidChild(child: ts.JsxChild): boolean {
  if (ts.isJsxText(child)) return child.text.trim() !== '';
  if (ts.isJsxExpression(child)) return child.expression !== undefined;
  return true;
}

function isAndExpression(node: ts.Node): boolean {
  return (
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  );
}

/**
 * A19-01 — the PURE shape gate for a block-bodied list mapper.
 *
 * `const … ;* return <expr>` with plain-value declarations only. Everything
 * else (an early return, a statement of another kind, a `signal(...)`/`ref(...)`
 * resource, a JSX recipe initializer, a component choice) is NOT admitted here,
 * so the caller keeps the pre-existing mapper-body refusal instead of turning a
 * documented gap into a differently-labelled diagnostic.
 *
 * The predicate is deliberately a strict SUBSET of what `buildBranchLocals`
 * accepts: over-refusing only falls back to the old refusal, never to a lie.
 */
function isAdmittedEntryBlock(builder: FunctionFrontendBuilder, body: ts.Block): boolean {
  const statements = body.statements;
  if (statements.length === 0) return false;
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) return false;
      for (const declaration of statement.declarationList.declarations) {
        if (!isPlainEntryLocalDeclaration(builder, declaration)) return false;
      }
      continue;
    }
    if (!ts.isReturnStatement(statement) || statement.expression === undefined) return false;
    if (statement !== statements[statements.length - 1]) return false;
  }
  return true;
}

/**
 * A19-01 — a conditional whose every arm produces TEXT, so the whole ternary is
 * one ordinary expression in the escaped text channel. `null`, `undefined` and
 * every JSX arm keep the branch grammar (and its fail-closed refusal).
 */
function isTextValuedConditional(node: ts.ConditionalExpression): boolean {
  const arm = (expression: ts.Expression): boolean => {
    const value = unwrap(expression);
    if (ts.isConditionalExpression(value)) return isTextValuedConditional(value);
    return ts.isStringLiteralLike(value) || ts.isNumericLiteral(value) || isTextRead(value);
  };
  return arm(node.whenTrue) && arm(node.whenFalse);
}

/** One declaration `buildBranchLocals` would accept as a plain entry value. */
function isPlainEntryLocalDeclaration(
  builder: FunctionFrontendBuilder,
  declaration: ts.VariableDeclaration,
): boolean {
  if (!ts.isIdentifier(declaration.name)) return false;
  const start = declaration.name.getStart(builder.sourceFile);
  if (builder.registries.erasedDeclarations.has(start)) return false;
  if (builder.registries.choices.has(start)) return false;
  const initializer = declaration.initializer;
  if (initializer === undefined) return false;
  const value = unwrap(initializer);
  if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value)) {
    return false;
  }
  if (localComponentChoice(builder, declaration, value) !== null) return false;
  if (!ts.isCallExpression(value)) return true;
  // A call initializer is plain only when `buildDeclaration` would classify it
  // as an ordinary lowered snapshot. Every compiler-owned resource factory
  // (signal/computed/ref/useHost/useContext) stays outside this lane.
  if (builder.useContextIntrinsicImport(value) !== null) return false;
  if (builder.refIntrinsicImport(value) !== null) return false;
  if (builder.useHostIntrinsicImport(value) !== null) return false;
  const kind = builder.resolved.resolveIdentifier(declaration.name)?.value;
  return kind !== 'signal' && kind !== 'computed';
}

export const nodeMethods = {
  // ── JSX / node tree ────────────────────────────────────────────────────

  buildBranch(this: FunctionFrontendBuilder, node: ts.Node): readonly FunctionModelNode[] {
    const value = unwrap(node);
    if (
      value.kind === ts.SyntaxKind.NullKeyword ||
      value.kind === ts.SyntaxKind.FalseKeyword ||
      (ts.isIdentifier(value) && value.text === 'undefined')
    ) {
      return [];
    }
    const built = this.buildNode(value);
    if (built === null) {
      // Fail closed: a branch value that is neither JSX nor nullish must not be
      // silently dropped (the class frontend's OEC9012 branch boundary analogue).
      this.fail(value, CODES.form, 'a conditional branch must be JSX or null');
      return [];
    }
    return [built];
  },

  buildNode(this: FunctionFrontendBuilder, node: ts.Node): FunctionModelNode | null {
    const value = unwrap(node);
    if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value)) {
      const opening = ts.isJsxElement(value) ? value.openingElement : value;
      if (ts.isPropertyAccessExpression(opening.tagName)) {
        this.fail(opening.tagName, CODES.form, 'a JSX component tag must be a plain identifier');
        return null;
      }
      const tag = opening.tagName.getText(this.sourceFile);
      if (!isComponentTag(tag)) return this.buildElement(value, opening, tag);
      if (ts.isIdentifier(opening.tagName)) {
        const binding = this.resolved.resolveIdentifier(opening.tagName);
        const registry =
          binding === undefined
            ? undefined
            : this.registries.choices.get(binding.declarationSpan.start);
        if (registry !== undefined) {
          const test = this.expression(opening.tagName, this.currentEntryMode());
          const ref = this.buildComponentRef(value, opening, registry.targets[0]!, false);
          if (test === null || ref === null) return null;
          let branch: FunctionModelNode | null = null;
          for (let arm = registry.targets.length - 1; arm >= 0; arm -= 1) {
            branch = {
              kind: 'condition',
              test,
              componentCase: arm,
              consequent: [{ ...ref, name: registry.targets[arm]! }],
              alternate: branch === null ? null : [branch],
              span: ref.span,
            };
          }
          return branch;
        }
        const choice =
          binding === undefined
            ? undefined
            : this.componentChoices.get(binding.declarationSpan.start);
        if (choice !== undefined) {
          const test = this.expression(opening.tagName, this.currentEntryMode());
          const ref = this.buildComponentRef(value, opening, choice.whenTrue, false);
          if (test === null || ref === null) return null;
          return {
            kind: 'condition',
            test,
            consequent: [ref],
            alternate: [{ ...ref, name: choice.whenFalse }],
            span: ref.span,
          };
        }
      }
      return this.buildComponentRef(value, opening, tag);
    }
    if (ts.isJsxFragment(value)) {
      return {
        kind: 'fragment',
        children: this.buildChildren(value.children),
        span: spanOf(this.sourceFile, value),
      };
    }
    return null;
  },

  buildChildren(
    this: FunctionFrontendBuilder,
    children: ts.NodeArray<ts.JsxChild>,
  ): readonly FunctionModelNode[] {
    const nodes: FunctionModelNode[] = [];
    for (const child of children) {
      if (ts.isJsxText(child)) {
        const text = child.text.replace(/\s+/g, ' ');
        if (text.trim() === '') continue;
        nodes.push({ kind: 'text', value: text, span: spanOf(this.sourceFile, child) });
        continue;
      }
      if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxFragment(child)) {
        // Direct nested JSX children are model nodes (not expressions): build
        // them through the same node path so they are never silently dropped.
        const nested = this.buildNode(child);
        if (nested !== null) nodes.push(nested);
        continue;
      }
      if (!ts.isJsxExpression(child) || child.expression === undefined) continue;
      const built = this.buildSlot(child.expression);
      if (built !== null) nodes.push(built);
    }
    return nodes;
  },

  /** One `{...}` child slot: projection, insertion, condition, list or text. */
  buildSlot(this: FunctionFrontendBuilder, expression: ts.Expression): FunctionModelNode | null {
    const value = unwrap(expression);
    const propsParam = this.currentPropsParam;
    if (
      propsParam !== null &&
      ts.isPropertyAccessExpression(value) &&
      ts.isIdentifier(value.expression) &&
      value.expression.text === propsParam &&
      value.name.text === 'children'
    ) {
      return { kind: 'children-projection', span: spanOf(this.sourceFile, value) };
    }
    if (ts.isIdentifier(value)) {
      // A component-scope local bound to a direct JSX initializer is a reusable
      // JSX value: every `{name}` slot is an insertion site for its recipe
      // (M06b1a-2). An enclosing list-mapper parameter with the same name
      // shadows the component local inside its template.
      const recipeId = this.entryParameters.includes(value.text)
        ? undefined
        : this.localRecipeNames.get(value.text);
      if (recipeId !== undefined) {
        return { kind: 'insertion-site', recipeId, span: spanOf(this.sourceFile, value) };
      }
    }
    const registry = ts.isExpression(value) ? this.registries.trackedChoices.get(value) : undefined;
    if (registry !== undefined) return buildTrackedRegistry(this, registry);
    const list = this.tryBuildList(value);
    if (list !== null) return list;
    // A19-01: a conditional whose EVERY arm is a text value (`{ok ? "yes" : "no"}`)
    // is one ordinary expression in the escaped text channel, exactly like the
    // `{props.label ?? "x"}` and `{format(props.label)}` spellings. It is lowered
    // as ONE dynamic-text slot instead of a branch pair, so the branch grammar
    // keeps refusing an arm that is neither JSX nor nullish.
    if (ts.isConditionalExpression(value) && isTextValuedConditional(value)) {
      const text = this.expression(value, this.currentEntryMode());
      if (text === null) return null;
      return { kind: 'dynamic-text', expression: text, span: spanOf(this.sourceFile, value) };
    }
    if (ts.isConditionalExpression(value) || isAndExpression(value)) {
      const conditional = value as ts.ConditionalExpression | ts.BinaryExpression;
      const test = ts.isConditionalExpression(conditional)
        ? conditional.condition
        : conditional.left;
      const consequent = ts.isConditionalExpression(conditional)
        ? conditional.whenTrue
        : conditional.right;
      const alternate = ts.isConditionalExpression(conditional) ? conditional.whenFalse : undefined;
      const testRef = this.expression(test, 'inline');
      if (testRef === null) return null;
      return {
        kind: 'condition',
        test: testRef,
        consequent: this.buildBranch(consequent),
        alternate: alternate === undefined ? null : this.buildBranch(alternate),
        span: spanOf(this.sourceFile, conditional),
      };
    }
    const dynamic = this.expression(value, this.currentEntryMode());
    if (dynamic === null) return null;
    return { kind: 'dynamic-text', expression: dynamic, span: spanOf(this.sourceFile, value) };
  },

  tryBuildList(this: FunctionFrontendBuilder, value: ts.Node): FunctionModelList | null {
    if (!ts.isCallExpression(value)) return null;
    if (!ts.isPropertyAccessExpression(value.expression)) return null;
    if (value.expression.name.text !== 'map') return null;
    const callback = value.arguments[0];
    if (
      callback === undefined ||
      (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))
    ) {
      this.fail(value, CODES.form, 'a list mapper must be a single inline function');
      return null;
    }
    const parameter = callback.parameters[0];
    if (parameter === undefined || !ts.isIdentifier(parameter.name)) {
      this.fail(value, CODES.form, 'a list mapper must take one plain identifier parameter');
      return null;
    }
    // A19-01: `map((item, index) => …)` — the second parameter is the entry's
    // positional index. It is entry-local exactly like the item, so the emitter
    // binds it in every phase and the reads-gate stops demanding a host binding
    // for it.
    const indexParameter = callback.parameters[1];
    if (indexParameter !== undefined && !ts.isIdentifier(indexParameter.name)) {
      this.fail(
        indexParameter,
        CODES.form,
        'a list mapper index parameter must be a plain identifier',
      );
      return null;
    }
    const indexName =
      indexParameter === undefined ? null : (indexParameter.name as ts.Identifier).text;
    if (indexName === parameter.name.text) {
      this.fail(
        indexParameter!,
        CODES.form,
        'a list mapper index parameter must differ from the item parameter',
      );
      return null;
    }
    const items = this.expression(value.expression.expression, 'inline');
    if (items === null) return null;
    const previousMode = this.entryMode;
    this.entryMode = 'per-entry';
    // The mapper parameter shadows any component-scope recipe name while its
    // template is built (M06b1a-2): `items.map((x) => <p>{x}</p>)` reads the
    // entry, never the reusable JSX value `x` from the component scope.
    this.entryParameters.push(parameter.name.text);
    if (indexName !== null) this.entryParameters.push(indexName);
    // A19-01: an ordinary block-bodied mapper — `v => { const text = …; return <li/> }`.
    // Its const declarations are entry locals emitted once per entry, and its
    // single `return` is the entry template.
    const built = this.buildEntryTemplate(callback.body);
    this.entryParameters.pop();
    if (indexName !== null) this.entryParameters.pop();
    this.entryMode = previousMode;
    if (built === null) return null;
    const { template, locals } = built;
    const first = template[0];
    let key: FunctionExpressionRef | null = null;
    if (first !== undefined && (first.kind === 'element' || first.kind === 'component-ref')) {
      const attributes =
        first.kind === 'element'
          ? first.attributes
          : first.kind === 'component-ref'
            ? first.props
            : [];
      const keyAttribute = attributes.find(
        (attribute): attribute is FunctionModelDynamicAttribute =>
          attribute.kind === 'dynamic' && attribute.channel === 'key',
      );
      key = keyAttribute?.expression ?? null;
    }
    return {
      kind: 'list',
      parameter: parameter.name.text,
      ...(indexName === null ? {} : { indexParameter: indexName }),
      items,
      key,
      ...(locals.length === 0 ? {} : { locals }),
      template,
      span: spanOf(this.sourceFile, value),
    };
  },

  /**
   * A19-01 — one list entry's template: an expression body, or a block of plain
   * const declarations followed by exactly one `return`.
   *
   * The admission test is a PURE shape gate evaluated before anything is
   * lowered: a block that is not exactly `const … ;* return <expr>` — or whose
   * declarations are not plain values (a `signal(...)`, a `ref(...)`, a JSX
   * recipe, a component choice) — is handed back to `buildBranch`, which keeps
   * the pre-existing mapper-body refusal (`OEC9042`) byte-for-byte instead of
   * re-labelling it. Only the newly admitted shape produces entry locals.
   */
  buildEntryTemplate(
    this: FunctionFrontendBuilder,
    body: ts.ConciseBody,
  ): {
    readonly template: readonly FunctionModelNode[];
    readonly locals: readonly FunctionModelBranchLocal[];
  } | null {
    if (!ts.isBlock(body)) return { template: this.buildBranch(body), locals: [] };
    if (!isAdmittedEntryBlock(this, body)) {
      return { template: this.buildBranch(body), locals: [] };
    }
    const locals: FunctionModelBranchLocal[] = [];
    let returnExpression: ts.Expression | null = null;
    for (const statement of body.statements) {
      if (ts.isVariableStatement(statement)) {
        locals.push(...this.buildBranchLocals(statement));
        continue;
      }
      if (ts.isReturnStatement(statement)) {
        if (returnExpression !== null) {
          this.fail(statement, CODES.statement, 'a list entry has exactly one return');
          return null;
        }
        if (statement.expression === undefined) {
          this.fail(statement, CODES.statement, 'the return must produce JSX');
          return null;
        }
        returnExpression = statement.expression;
        continue;
      }
      this.fail(
        statement,
        CODES.statement,
        `statement '${ts.SyntaxKind[statement.kind]}' is outside the admitted list-entry grammar`,
      );
      return null;
    }
    if (returnExpression === null) {
      this.fail(body, CODES.shape, 'a list entry needs one JSX return');
      return null;
    }
    return { template: this.buildBranch(returnExpression), locals };
  },

  buildElement(
    this: FunctionFrontendBuilder,
    node: ts.JsxElement | ts.JsxSelfClosingElement,
    opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    tag: string,
  ): FunctionModelElement | null {
    const tagReason = forbiddenSinkReason('tag', tag);
    if (tagReason !== null) {
      this.fail(opening.tagName, 'OEC9010', `tag <${tag}> is a ${tagReason}`);
      return null;
    }
    // The HTML parser treats a void element as childless. Refuse authored
    // children here, at the source, instead of letting mount append nodes the
    // SSR producer would have to drop.
    const voidChild = ts.isJsxElement(node)
      ? node.children.find(hasMeaningfulVoidChild)
      : undefined;
    if (VOID_TAGS.has(tag) && voidChild !== undefined) {
      this.fail(voidChild, 'OEC9013', `void element <${tag}> may not have children`);
      return null;
    }
    const attributes = this.buildAttributes(opening.attributes, tag, true);
    const children = ts.isJsxElement(node) ? this.buildChildren(node.children) : [];
    return { kind: 'element', tag, attributes, children, span: spanOf(this.sourceFile, node) };
  },

  buildComponentRef(
    this: FunctionFrontendBuilder,
    node: ts.JsxElement | ts.JsxSelfClosingElement,
    opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    tag: string,
    verifyBinding = true,
  ): FunctionModelComponentRef | null {
    const target = this.componentBindings.get(tag);
    if (verifyBinding && target !== undefined && ts.isIdentifier(opening.tagName)) {
      const binding = this.resolved.resolveIdentifier(opening.tagName);
      if (binding?.declarationSpan.start !== target.getStart(this.sourceFile)) {
        this.fail(
          opening.tagName,
          CODES.form,
          `component '<${tag}>' refers to a local value that shadows the component declaration`,
        );
        return null;
      }
    }
    const props = this.buildAttributes(opening.attributes, tag, false);
    const spreads: FunctionModelComponentSpread[] = [];
    for (const attribute of opening.attributes.properties) {
      if (!ts.isJsxSpreadAttribute(attribute)) continue;
      const expression = this.expression(attribute.expression, this.currentEntryMode());
      if (expression !== null) {
        spreads.push({ kind: 'spread', expression, span: spanOf(this.sourceFile, attribute) });
      }
    }
    const spreadProps =
      spreads.length === 0
        ? undefined
        : [...props, ...spreads].sort((left, right) => left.span.start - right.span.start);
    // JSX children on a component reference are the children recipe passed as
    // `props.children` (JSX value model §4.4): one fragment recipe per ref site,
    // owned by the component that authors the ref. A whitespace-only child list
    // builds no node and therefore passes no recipe (same as no children).
    let childrenRecipeId: string | null = null;
    let forwardsChildren: FunctionModelComponentRef['forwardsChildren'];
    if (ts.isJsxElement(node) && node.children.length > 0) {
      const children = this.buildChildren(node.children);
      if (
        spreadProps !== undefined &&
        children.length === 1 &&
        children[0]?.kind === 'children-projection'
      ) {
        forwardsChildren = true;
      } else if (children.length > 0) {
        const fragment: FunctionModelFragment = {
          kind: 'fragment',
          children,
          span: spanOf(this.sourceFile, node),
        };
        childrenRecipeId = this.registerChildrenRecipe(fragment);
      }
    }
    if (spreadProps !== undefined && childrenRecipeId === null && !forwardsChildren) {
      const parameter = this.currentComponentNode?.parameters[0];
      // Only the last spread can safely supply the incoming children recipe.
      // A later object could have overwritten the owned channel at runtime.
      const lastSpread = opening.attributes.properties.findLast(ts.isJsxSpreadAttribute);
      const value = lastSpread === undefined ? undefined : unwrap(lastSpread.expression);
      if (parameter !== undefined && value !== undefined && ts.isIdentifier(value)) {
        const keys = propsParameterKeys(parameter, this.resolveTypeModule);
        if ('members' in keys && keys.members.some(({ name }) => name === 'children')) {
          if (this.resolved.resolveIdentifier(value)?.origin.form === 'prop-param') {
            forwardsChildren = true;
          } else {
            const operand = copiedPropsOperand(this, value);
            if (
              operand !== null &&
              this.resolved.resolveIdentifier(operand)?.declarationSpan.start ===
                parameter.name.getStart()
            ) {
              forwardsChildren = 'copy';
            }
          }
        }
      }
    }
    return {
      kind: 'component-ref',
      name: tag,
      props,
      ...(spreadProps === undefined ? {} : { spreadProps }),
      ...(forwardsChildren === undefined ? {} : { forwardsChildren }),
      childrenRecipeId,
      span: spanOf(this.sourceFile, node),
    };
  },

  buildAttributes(
    this: FunctionFrontendBuilder,
    attributes: ts.JsxAttributes,
    tag: string,
    intrinsic: boolean,
  ): readonly FunctionModelAttribute[] {
    // The attribute grammar (literal/dynamic channels, the class one-value rule,
    // and the A18-06 / #1820 spreads with a statically determinable key set)
    // lives in `jsx-attributes.ts`; this port hands it the frontend services.
    return buildJsxAttributes(
      {
        sourceFile: this.sourceFile,
        resolved: this.resolved,
        componentNode: this.currentComponentNode,
        resolveTypeModule: this.resolveTypeModule,
        entryMode: this.currentEntryMode(),
        expression: (node, mode, event) => this.expression(node, mode, { event }),
        fail: (node, code, message) => this.fail(node, code, message),
      },
      attributes,
      tag,
      intrinsic,
    );
  },
};

export type NodeMethods = typeof nodeMethods;
