import { collectBlockNames, collectPatternNames, isAstNode, nodeField } from './parse.ts';
import type { AstNode } from './parse.ts';
export interface ScopedIdentifierContext {
  readonly name: string;
  readonly shadowed: boolean;
  readonly client: boolean;
}
export interface ScopedWalkVisitor {
  readonly isClientNode?: (node: AstNode) => boolean;
  readonly onIdentifier?: (node: AstNode, context: ScopedIdentifierContext) => void;
  readonly onShorthandProperty?: (key: AstNode, context: ScopedIdentifierContext) => boolean | void;
  readonly onCall?: (
    node: AstNode,
    calleeName: string | undefined,
    context: { client: boolean; shadowed: boolean },
  ) => 'skip' | void;
}
const SKIP_TYPES: ReadonlySet<string> = new Set(
  'Literal ThisExpression Super MetaProperty PrivateIdentifier JSXText JSXEmptyExpression JSXIdentifier TemplateElement ImportDeclaration ExportNamedDeclaration ExportDefaultDeclaration BreakStatement ContinueStatement DebuggerStatement EmptyStatement'.split(
    ' ',
  ),
);
const TS_WRAPPERS: ReadonlySet<string> = new Set(
  'TSAsExpression TSSatisfiesExpression TSNonNullExpression TSTypeAssertion TSInstantiationExpression'.split(
    ' ',
  ),
);
const SKIP_KEYS: ReadonlySet<string> = new Set(
  'type start end raw decorators typeAnnotation returnType typeParameters typeArguments importKind exportKind'.split(
    ' ',
  ),
);
export function walkScoped(
  node: AstNode | null | undefined,
  visitor: ScopedWalkVisitor,
  initialScopes: readonly Set<string>[] = [],
): void {
  const scopes: Set<string>[] = [...initialScopes];
  const shadowed = (name: string): boolean => scopes.some((scope) => scope.has(name));
  const context = (name: string, client: boolean): ScopedIdentifierContext => ({
    name,
    shadowed: shadowed(name),
    client,
  });
  const parameters = (n: AstNode): readonly AstNode[] =>
    nodeField<readonly AstNode[]>(n, 'params') ?? [];
  const isFunction = (type: string): boolean =>
    type === 'FunctionDeclaration' ||
    type === 'FunctionExpression' ||
    type === 'ArrowFunctionExpression';
  const defaults = (pattern: AstNode | null | undefined, client: boolean): void => {
    if (!pattern) return;
    if (pattern.type === 'AssignmentPattern') {
      defaults(nodeField<AstNode>(pattern, 'left'), client);
      visit(nodeField<AstNode>(pattern, 'right'), client);
      return;
    }
    if (pattern.type === 'RestElement') {
      defaults(nodeField<AstNode>(pattern, 'argument'), client);
      return;
    }
    for (const property of nodeField<readonly AstNode[]>(pattern, 'properties') ?? []) {
      if (property.type === 'Property') {
        if (nodeField<boolean>(property, 'computed') === true)
          visit(nodeField<AstNode>(property, 'key'), client);
        defaults(nodeField<AstNode>(property, 'value'), client);
      } else if (property.type === 'RestElement') {
        defaults(nodeField<AstNode>(property, 'argument'), client);
      }
    }
    for (const element of nodeField<readonly (AstNode | null)[]>(pattern, 'elements') ?? [])
      defaults(element, client);
  };
  const visitFunction = (fn: AstNode, client: boolean): void => {
    const names = new Set<string>();
    const id = nodeField<AstNode | null>(fn, 'id');
    if (fn.type === 'FunctionExpression' && id) collectPatternNames(id, names);
    for (const param of parameters(fn)) collectPatternNames(param, names);
    scopes.push(names);
    for (const param of parameters(fn)) defaults(param, client);
    visit(nodeField<AstNode | null>(fn, 'body'), client);
    scopes.pop();
  };
  const visitBlock = (block: AstNode, client: boolean): void => {
    const statements = nodeField<readonly AstNode[]>(block, 'body') ?? [];
    scopes.push(collectBlockNames(statements));
    for (const statement of statements) visit(statement, client);
    scopes.pop();
  };
  const children = (n: AstNode, client: boolean): void => {
    for (const [key, value] of Object.entries(n as unknown as Record<string, unknown>)) {
      if (SKIP_KEYS.has(key)) continue;
      if (Array.isArray(value)) {
        for (const item of value) if (isAstNode(item)) visit(item, client);
      } else if (isAstNode(value)) visit(value, client);
    }
  };
  const visit = (current: AstNode | null | undefined, client: boolean): void => {
    if (!current) return;
    const type = current.type;
    if (type.startsWith('TS')) {
      if (TS_WRAPPERS.has(type)) visit(nodeField<AstNode>(current, 'expression'), client);
      return;
    }
    if (SKIP_TYPES.has(type)) return;
    const scoped = client || visitor.isClientNode?.(current) === true;
    if (type === 'Identifier') {
      const name = nodeField<string>(current, 'name') ?? '';
      if (name) visitor.onIdentifier?.(current, context(name, scoped));
      return;
    }
    if (type === 'VariableDeclaration') {
      for (const declarator of nodeField<readonly AstNode[]>(current, 'declarations') ?? []) {
        defaults(nodeField<AstNode>(declarator, 'id'), scoped);
        visit(nodeField<AstNode | null>(declarator, 'init'), scoped);
      }
      return;
    }
    if (isFunction(type)) {
      visitFunction(current, scoped);
      return;
    }
    if (type === 'BlockStatement') {
      visitBlock(current, scoped);
      return;
    }
    if (type === 'ObjectExpression') {
      for (const property of nodeField<readonly AstNode[]>(current, 'properties') ?? []) {
        if (property.type === 'SpreadElement') {
          visit(nodeField<AstNode>(property, 'argument'), scoped);
          continue;
        }
        if (property.type !== 'Property') continue;
        const key = nodeField<AstNode>(property, 'key');
        const value = nodeField<AstNode>(property, 'value');
        if (!key || !value) continue;
        if (nodeField<boolean>(property, 'computed') === true) visit(key, scoped);
        if (nodeField<boolean>(property, 'shorthand') === true && key.type === 'Identifier') {
          const name = nodeField<string>(key, 'name') ?? '';
          if (name && visitor.onShorthandProperty?.(key, context(name, scoped)) === true) continue;
        }
        visit(value, scoped);
      }
      return;
    }
    if (type === 'MemberExpression') {
      visit(nodeField<AstNode>(current, 'object'), scoped);
      if (nodeField<boolean>(current, 'computed') === true)
        visit(nodeField<AstNode>(current, 'property'), scoped);
      return;
    }
    if (type === 'CallExpression') {
      const callee = nodeField<AstNode>(current, 'callee');
      const name = callee?.type === 'Identifier' ? nodeField<string>(callee, 'name') : undefined;
      if (
        visitor.onCall?.(current, name, {
          client: scoped,
          shadowed: name ? shadowed(name) : false,
        }) === 'skip'
      )
        return;
      visit(callee, scoped);
      for (const arg of nodeField<readonly AstNode[]>(current, 'arguments') ?? [])
        visit(arg, scoped);
      return;
    }
    if (type === 'ForStatement' || type === 'ForInStatement' || type === 'ForOfStatement') {
      const source =
        type === 'ForStatement'
          ? nodeField<AstNode | null>(current, 'init')
          : nodeField<AstNode | null>(current, 'left');
      const names = new Set<string>();
      if (source?.type === 'VariableDeclaration') {
        for (const declarator of nodeField<readonly AstNode[]>(source, 'declarations') ?? []) {
          collectPatternNames(nodeField<AstNode>(declarator, 'id'), names);
        }
      }
      scopes.push(names);
      children(current, scoped);
      scopes.pop();
      return;
    }
    if (type === 'CatchClause') {
      const names = new Set<string>();
      collectPatternNames(nodeField<AstNode | null>(current, 'param'), names);
      scopes.push(names);
      visit(nodeField<AstNode | null>(current, 'body'), scoped);
      scopes.pop();
      return;
    }
    children(current, scoped);
  };
  visit(node, false);
}
