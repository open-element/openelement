import { parseSync, transformWithOxc } from 'vite';
import {
  OpenElementError,
  type CompilerDiagnostic,
  type DiagnosticLocation,
} from '@openelement/protocol/errors';

export type SourceLang = 'tsx' | 'ts' | 'jsx' | 'js';
export type AstNode = { type: string; start: number; end: number };
export type IdentifierNode = AstNode & { name: string };
export type LiteralNode = AstNode & { value: string | number | boolean | null | bigint | RegExp };
export type TemplateLiteralNode = AstNode & {
  quasis: readonly { value: { cooked?: string | null; raw: string } }[];
  expressions: readonly AstNode[];
};
export type ProgramNode = AstNode & { body: readonly AstNode[] };
export type BlockStatementNode = AstNode & { body: readonly AstNode[] };
export type FunctionNode = AstNode & {
  id?: IdentifierNode | null;
  params: readonly AstNode[];
  body: BlockStatementNode | AstNode;
};
export type VariableDeclaratorNode = AstNode & { id: AstNode; init: AstNode | null };
export type VariableDeclarationNode = AstNode & {
  kind: 'const' | 'let' | 'var';
  declarations: readonly VariableDeclaratorNode[];
};
export type ImportSpecifierNode = AstNode & {
  local?: IdentifierNode;
  imported?: IdentifierNode | LiteralNode;
  importKind?: string;
};
export type ImportDeclarationNode = AstNode & {
  specifiers: readonly ImportSpecifierNode[];
  source: LiteralNode;
  importKind?: string;
};
export type ExportNamedDeclarationNode = AstNode & {
  declaration: AstNode | null;
  exportKind?: string;
};
export type ExportDefaultDeclarationNode = AstNode & { declaration: AstNode };
export type CallExpressionNode = AstNode & { callee: AstNode; arguments: readonly AstNode[] };
export type ObjectPatternNode = AstNode & { properties: readonly AstNode[] };
export type JSXIdentifierNode = AstNode & { name: string };
export type JSXNamespacedNameNode = AstNode & {
  namespace: JSXIdentifierNode;
  name: JSXIdentifierNode;
};
export type JSXMemberExpressionNode = AstNode & { object: AstNode; property: AstNode };
export type JSXAttributeNode = AstNode & {
  name: JSXIdentifierNode | JSXNamespacedNameNode;
  value: AstNode | null;
};
export type JSXOpeningElementNode = AstNode & { name: AstNode; attributes: readonly AstNode[] };
export type JSXElementNode = AstNode & {
  openingElement: JSXOpeningElementNode;
  children: readonly AstNode[];
};
export type JSXExpressionContainerNode = AstNode & { expression: AstNode };
export type JSXTextNode = AstNode & { value: string };

export function isEventHandlerName(name: string): boolean {
  return (
    name.length >= 3 &&
    (name.charCodeAt(0) | 32) === 111 &&
    (name.charCodeAt(1) | 32) === 110 &&
    name.charCodeAt(2) >= 65 &&
    name.charCodeAt(2) <= 90
  );
}

export function jsxTagName(node: AstNode): string {
  if (node.type === 'JSXIdentifier') return nodeField<string>(node, 'name') ?? '';
  if (node.type === 'JSXNamespacedName') {
    const ns = nodeField<AstNode>(node, 'namespace');
    const name = nodeField<AstNode>(node, 'name');
    return `${ns ? jsxTagName(ns) : ''}:${name ? jsxTagName(name) : ''}`;
  }
  if (node.type === 'JSXMemberExpression') {
    const object = nodeField<AstNode>(node, 'object');
    const property = nodeField<AstNode>(node, 'property');
    return `${object ? jsxTagName(object) : ''}.${property ? jsxTagName(property) : ''}`;
  }
  return '';
}

export function jsxAttrName(attr: JSXAttributeNode): string {
  return jsxTagName(attr.name);
}

export function collectPatternNames(pattern: AstNode | null | undefined, out: Set<string>): void {
  if (!pattern) return;
  if (pattern.type === 'Identifier') {
    const name = nodeField<string>(pattern, 'name');
    if (name) out.add(name);
    return;
  }
  if (pattern.type === 'AssignmentPattern') {
    collectPatternNames(nodeField<AstNode>(pattern, 'left'), out);
    return;
  }
  if (pattern.type === 'RestElement') {
    collectPatternNames(nodeField<AstNode>(pattern, 'argument'), out);
    return;
  }
  for (const property of nodeField<readonly AstNode[]>(pattern, 'properties') ?? []) {
    if (property.type === 'Property')
      collectPatternNames(nodeField<AstNode>(property, 'value'), out);
    else if (property.type === 'RestElement')
      collectPatternNames(nodeField<AstNode>(property, 'argument'), out);
  }
  for (const element of nodeField<readonly (AstNode | null)[]>(pattern, 'elements') ?? []) {
    collectPatternNames(element, out);
  }
}

export function collectBlockNames(statements: readonly AstNode[]): Set<string> {
  const names = new Set<string>();
  for (const statement of statements) {
    if (statement.type === 'VariableDeclaration') {
      const kind = nodeField<string>(statement, 'kind');
      if (kind === 'const' || kind === 'let') {
        for (const declarator of nodeField<readonly AstNode[]>(statement, 'declarations') ?? []) {
          collectPatternNames(nodeField<AstNode>(declarator, 'id'), names);
        }
      }
    } else if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') {
      const id = nodeField<AstNode | null>(statement, 'id');
      const name = id?.type === 'Identifier' ? nodeField<string>(id, 'name') : undefined;
      if (name) names.add(name);
    }
  }
  return names;
}

export interface OxcParseError {
  readonly message?: string;
  readonly severity?: string;
  readonly labels?: readonly { readonly start?: number; readonly end?: number }[];
}

export interface ParsedModule {
  readonly program: ProgramNode;
  readonly lang: SourceLang;
  readonly errors: readonly OxcParseError[];
}

export function detectSourceLang(filePath: string): SourceLang {
  const lower = (filePath.split('?', 1)[0] ?? filePath).toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) return 'ts';
  return 'js';
}

export function parseSource(source: string, filePath: string): ParsedModule {
  const lang = detectSourceLang(filePath);
  const result = parseSync(filePath, source, { lang }) as unknown as {
    program: ProgramNode;
    errors?: readonly OxcParseError[];
  };
  return { program: result.program, lang, errors: result.errors ?? [] };
}

export async function transformTypeScript(
  code: string,
  filePath: string,
  lang?: SourceLang,
): Promise<string> {
  const result = await transformWithOxc(code, filePath, {
    lang: lang ?? detectSourceLang(filePath),
  });
  return result.code;
}

export function offsetToLocation(
  source: string,
  offset: number,
  file?: string,
): DiagnosticLocation {
  const limit = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < limit; i++) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return file === undefined
    ? { line, column: limit - lineStart + 1 }
    : { file, line, column: limit - lineStart + 1 };
}

export function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    typeof (value as { start?: unknown }).start === 'number' &&
    typeof (value as { end?: unknown }).end === 'number'
  );
}

export function nodeField<T>(node: AstNode, key: string): T | undefined {
  return (node as unknown as Record<string, unknown>)[key] as T | undefined;
}

export function walkAst(
  node: AstNode | null | undefined,
  visitor: (node: AstNode, parent: AstNode | null) => void,
  parent: AstNode | null = null,
): void {
  if (!node || !isAstNode(node)) return;
  visitor(node, parent);
  for (const [key, value] of Object.entries(node as unknown as Record<string, unknown>)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'raw') continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isAstNode(item)) walkAst(item, visitor, node);
    } else if (isAstNode(value)) walkAst(value, visitor, node);
  }
}

export function parseErrorsToDiagnostics(
  errors: readonly OxcParseError[],
  source: string,
  filePath: string,
): CompilerDiagnostic[] {
  return errors.map((error) => {
    const offset = error.labels?.[0]?.start ?? 0;
    return {
      code: 'OEC9000',
      message: error.message ?? 'Syntax error',
      severity: 'error' as const,
      loc: offsetToLocation(source, offset, filePath),
      reason: 'The Oxc parser rejected this module before code generation.',
      fix: 'Fix the TypeScript/JSX syntax error and retry the build.',
    };
  });
}

export function throwIfErrorDiagnostics(diagnostics: readonly CompilerDiagnostic[]): void {
  const error = diagnostics.find((diagnostic) => diagnostic.severity === 'error');
  if (!error) return;
  throw new OpenElementError(error.code, error.message, {
    loc: error.loc,
    reason: error.reason,
    fix: error.fix,
    diagnostics,
  });
}

export function unwrapExpression(node: AstNode): AstNode {
  let current = node;
  for (;;) {
    if (current.type === 'ParenthesizedExpression') {
      current = nodeField<AstNode>(current, 'expression') ?? current;
    } else if (
      current.type === 'TSAsExpression' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'TSTypeAssertion' ||
      current.type === 'TSInstantiationExpression'
    ) {
      current = nodeField<AstNode>(current, 'expression') ?? current;
      continue;
    } else {
      return current;
    }
  }
}
