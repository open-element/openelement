/**
 * Shared AST facts for the Beta 4 codemod: redundant `globalThis.` prefixes on
 * the B4-02a tiered standard globals. The allowlist and the client-only scope
 * rules stay owned here (one source with the compiler's scope resolver) so the
 * codemod cannot diverge from what the compiler admits.
 */
import ts from 'typescript';
import { BROWSER_DOM_GLOBALS, BUILTIN_GLOBALS } from './semantic-core/builtin-globals.ts';
import { isClientOnlyModule } from './semantic-core/module-analysis.ts';
import { resolveModule, type ResolvedModule } from './semantic-core/scope-resolution.ts';
import { unwrapExpression } from './semantic-core/scope-resolution-contract.ts';

/** One `globalThis.<name>` access the codemod may reduce to `<name>`. */
export interface MigratableGlobalThisAccess {
  /** Start offset of the `globalThis` receiver (inclusive). */
  readonly start: number;
  /** End offset of the property name (exclusive). */
  readonly end: number;
  /** Allowlisted global name. */
  readonly name: string;
  /** Allowlist tier (1 universal, 2 browser/DOM client-only). */
  readonly tier: 1 | 2;
}

export interface MigratableGlobalThisOptions {
  /** The module is client-only (legacy `ssr: false` / `hydrate: 'only'`). */
  readonly clientOnly?: boolean;
}

const CLIENT_INTRINSICS: ReadonlySet<string> = new Set([
  'effect',
  'onConnect',
  'onDispose',
  'onError',
  'onPropertyChange',
  'ref',
  'provideContext',
]);

function elementIntrinsicImports(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (statement.moduleSpecifier.text !== '@openelement/element') continue;
    const clause = statement.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    const bindings = clause.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue;
      const imported = (element.propertyName ?? element.name).text;
      if (CLIENT_INTRINSICS.has(imported)) names.add(element.name.text);
    }
  }
  return names;
}

function isClientAttribute(attribute: ts.JsxAttribute): boolean {
  const name = ts.isIdentifier(attribute.name)
    ? attribute.name.text
    : attribute.name.getText().replace(/^['"]|['"]$/g, '');
  return /^on[A-Z]/.test(name) || name === 'ref';
}

function clientScopeFunctions(
  sourceFile: ts.SourceFile,
  resolved: ResolvedModule,
): ReadonlySet<ts.Node> {
  const client = new Set<ts.Node>();
  const intrinsicImports = elementIntrinsicImports(sourceFile);
  const localFunctions = new Map<number, ts.Node>();
  const collectLocalFunctions = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
      localFunctions.set(node.name.getStart(sourceFile), node);
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined
    ) {
      const init = unwrapExpression(node.initializer);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
        localFunctions.set(node.name.getStart(sourceFile), init);
      }
    }
    ts.forEachChild(node, collectLocalFunctions);
  };
  collectLocalFunctions(sourceFile);
  const addCallbackValue = (expression: ts.Expression): void => {
    const value = unwrapExpression(expression);
    if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) {
      client.add(value);
      return;
    }
    if (ts.isIdentifier(value)) {
      const start = resolved.resolveIdentifier(value)?.declarationSpan.start;
      const target = start === undefined ? undefined : localFunctions.get(start);
      if (target !== undefined) client.add(target);
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && isClientAttribute(node)) {
      const initializer = node.initializer;
      if (initializer !== undefined && ts.isJsxExpression(initializer)) {
        if (initializer.expression !== undefined) addCallbackValue(initializer.expression);
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      intrinsicImports.has(node.expression.text) &&
      node.arguments.length > 0
    ) {
      for (const argument of node.arguments) addCallbackValue(argument);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return client;
}

function isShadowed(resolved: ResolvedModule, identifier: ts.Identifier): boolean {
  const binding = resolved.resolveIdentifier(identifier);
  return binding !== undefined && binding.origin.form !== 'builtin';
}

const ASSIGNMENT_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.MinusEqualsToken,
  ts.SyntaxKind.AsteriskEqualsToken,
  ts.SyntaxKind.AsteriskAsteriskEqualsToken,
  ts.SyntaxKind.SlashEqualsToken,
  ts.SyntaxKind.PercentEqualsToken,
  ts.SyntaxKind.LessThanLessThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.AmpersandEqualsToken,
  ts.SyntaxKind.CaretEqualsToken,
  ts.SyntaxKind.BarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

function isAssignmentTarget(node: ts.PropertyAccessExpression): boolean {
  const parent = node.parent;
  if (parent === undefined) return false;
  if (ts.isBinaryExpression(parent)) {
    return parent.left === node && ASSIGNMENT_OPERATORS.has(parent.operatorToken.kind);
  }
  if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
    return (
      parent.operand === node &&
      (parent.operator === ts.SyntaxKind.PlusPlusToken ||
        parent.operator === ts.SyntaxKind.MinusMinusToken)
    );
  }
  if (ts.isDeleteExpression(parent)) return parent.expression === node;
  return false;
}

/**
 * Every `globalThis.<name>` access the codemod may safely reduce to `<name>`
 * under the B4-02a tiered allowlist and client-only scope rules.
 */
export function migratableGlobalThisAccesses(
  sourceFile: ts.SourceFile,
  options: MigratableGlobalThisOptions = {},
): MigratableGlobalThisAccess[] {
  const resolved = resolveModule(sourceFile);
  const clientOnly = options.clientOnly ?? isClientOnlyModule(sourceFile);
  const clientScopes = clientOnly ? null : clientScopeFunctions(sourceFile, resolved);
  const isClientScope = (node: ts.Node): boolean => {
    if (clientOnly) return true;
    if (clientScopes === null) return false;
    for (let current: ts.Node | undefined = node; current !== undefined; current = current.parent) {
      if (clientScopes.has(current)) return true;
    }
    return false;
  };
  const result: MigratableGlobalThisAccess[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPartOfTypeNode(node)) return;
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'globalThis' &&
      ts.isIdentifier(node.name) &&
      node.questionDotToken === undefined &&
      !isShadowed(resolved, node.expression)
    ) {
      const name = node.name.text;
      const tier: 1 | 2 | null = BUILTIN_GLOBALS.has(name)
        ? name === 'globalThis'
          ? null
          : 1
        : BROWSER_DOM_GLOBALS.has(name)
          ? 2
          : null;
      if (
        tier !== null &&
        !isAssignmentTarget(node) &&
        !isShadowed(resolved, node.name) &&
        (tier === 1 || isClientScope(node))
      ) {
        result.push({
          start: node.expression.getStart(sourceFile),
          end: node.name.getEnd(),
          name,
          tier,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return result;
}
