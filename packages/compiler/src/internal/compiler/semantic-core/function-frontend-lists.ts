/**
 * The function frontend LIST walk: a `map` call lowered as a keyed list and one
 * entry's template with its entry locals.
 *
 * Split out of `function-frontend-nodes.ts` (Alpha19 file-size lane); every
 * body below is the original builder's method text moved verbatim. The methods
 * live in a receiver-typed method table that `function-frontend-nodes.ts`
 * merges into the ONE `nodeMethods` table `function-frontend-builder.ts`
 * installs on the builder prototype, so this module stays a DAG leaf that
 * imports only the type of the shared receiver.
 */

import ts from 'typescript';
import { localComponentChoice } from './component-choice.ts';
import { CODES, spanOf, unwrap } from './component-body-grammar.ts';
import type {
  FunctionExpressionRef,
  FunctionModelBranchLocal,
  FunctionModelDynamicAttribute,
  FunctionModelList,
  FunctionModelNode,
} from './function-model.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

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

function buildEntryReturn(
  builder: FunctionFrontendBuilder,
  expression: ts.Expression,
): readonly FunctionModelNode[] {
  const value = unwrap(expression);
  const before = builder.diagnostics.length;
  const list = builder.tryBuildList(value);
  if (list !== null) return [list];
  if (builder.diagnostics.length !== before) return [];
  if (
    ts.isConditionalExpression(value) ||
    (ts.isBinaryExpression(value) &&
      value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
  ) {
    const condition = builder.buildSlot(expression);
    return condition === null ? [] : [condition];
  }
  return builder.buildBranch(expression);
}

export const listMethods = {
  tryBuildList(this: FunctionFrontendBuilder, value: ts.Node): FunctionModelList | null {
    if (!ts.isCallExpression(value)) return null;
    const access = value.expression;
    if (!ts.isPropertyAccessExpression(access) || access.name.text !== 'map') return null;
    if (
      value.questionDotToken !== undefined ||
      (access.questionDotToken === undefined &&
        ts.isPropertyAccessChain(access) &&
        ts.isOptionalChain(access.expression))
    ) {
      this.fail(
        access,
        CODES.form,
        'a JSX list supports optional access directly on its array receiver',
      );
      return null;
    }
    if (value.arguments.length > 1) {
      this.fail(value.arguments[1]!, CODES.form, 'a JSX list mapper does not support a thisArg');
      return null;
    }
    const callback = value.arguments[0];
    if (
      callback === undefined ||
      (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))
    ) {
      this.fail(value, CODES.form, 'a list mapper must be a single inline function');
      return null;
    }
    if (
      callback.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ||
      (ts.isFunctionExpression(callback) && callback.asteriskToken !== undefined)
    ) {
      this.fail(callback, CODES.form, 'a JSX list mapper must return its JSX synchronously');
      return null;
    }
    // TypeScript's erased `this` parameter does not occupy a callback argument.
    const parameters =
      ts.isFunctionExpression(callback) &&
      callback.parameters[0]?.name.getText(this.sourceFile) === 'this'
        ? callback.parameters.slice(1)
        : callback.parameters;
    const sourceParameter = parameters[2];
    if (sourceParameter !== undefined) {
      this.fail(
        sourceParameter,
        CODES.form,
        'a JSX list mapper supports only the item and index parameters',
      );
      return null;
    }
    const nonPlain = parameters.find(
      (parameter) => parameter.dotDotDotToken !== undefined || parameter.initializer !== undefined,
    );
    if (nonPlain !== undefined) {
      this.fail(nonPlain, CODES.form, 'a JSX list mapper cannot use rest or default parameters');
      return null;
    }
    const parameter = parameters[0];
    if (parameter === undefined || !ts.isIdentifier(parameter.name)) {
      this.fail(value, CODES.form, 'a list mapper must take one plain identifier parameter');
      return null;
    }
    // A19-01: `map((item, index) => …)` — the second parameter is the entry's
    // positional index. It is entry-local exactly like the item, so the emitter
    // binds it in every phase and the reads-gate stops demanding a host binding
    // for it.
    const indexParameter = parameters[1];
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
    const items = this.expression(access.expression, 'inline');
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
      ...(access.questionDotToken === undefined ? {} : { optionalReceiver: true }),
      key,
      ...(locals.length === 0 ? {} : { locals }),
      template,
      span: spanOf(this.sourceFile, value),
    };
  },

  /** Validate the entire mapper before lowering any declaration. */
  buildEntryTemplate(
    this: FunctionFrontendBuilder,
    body: ts.ConciseBody,
  ): {
    readonly template: readonly FunctionModelNode[];
    readonly locals: readonly FunctionModelBranchLocal[];
  } | null {
    if (!ts.isBlock(body)) return { template: buildEntryReturn(this, body), locals: [] };
    if (body.statements.length === 0) return { template: this.buildBranch(body), locals: [] };
    const declarations: (ts.VariableStatement | ts.FunctionDeclaration)[] = [];
    let output: ts.Expression | undefined;
    for (const statement of body.statements) {
      if (ts.isFunctionDeclaration(statement)) {
        declarations.push(statement);
      } else if (!output && ts.isReturnStatement(statement) && statement.expression) {
        output = statement.expression;
      } else if (
        !output &&
        ts.isVariableStatement(statement) &&
        statement.declarationList.flags & ts.NodeFlags.Const &&
        statement.declarationList.declarations.every((declaration) =>
          isPlainEntryLocalDeclaration(this, declaration),
        )
      ) {
        declarations.push(statement);
      } else {
        // Preserve the mapper-body diagnostic for control flow and resource declarations.
        return { template: this.buildBranch(body), locals: [] };
      }
    }
    if (!output) {
      this.fail(body, CODES.shape, 'a list entry needs one JSX return');
      return null;
    }
    const locals = declarations.flatMap((statement) => this.buildBranchLocals(statement));
    return { template: buildEntryReturn(this, output), locals };
  },
};
