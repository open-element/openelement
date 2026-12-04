import ts from 'typescript';
import { unwrap } from './component-body-grammar.ts';
import { isValueIdentifier } from './expression-refusals.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

export interface ComponentRegistryChoice {
  readonly key: ts.Expression;
  readonly entries: readonly (readonly [key: string, arm: number])[];
  readonly targets: readonly string[];
}

export interface ComponentRegistries {
  readonly choices: ReadonlyMap<number, ComponentRegistryChoice>;
  readonly erasedDeclarations: ReadonlySet<number>;
}

function privateConstDeclarations(statements: readonly ts.Statement[]): ts.VariableDeclaration[] {
  return statements.flatMap((statement) =>
    ts.isVariableStatement(statement) &&
    (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
    !statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
      ? [...statement.declarationList.declarations]
      : [],
  );
}

/** A sealed ordinary data table can be represented solely by its recipe arms. */
export function componentRegistries(
  host: FunctionFrontendBuilder,
  body: ts.ConciseBody | undefined,
): ComponentRegistries {
  const choices = new Map<number, ComponentRegistryChoice>();
  const erasedDeclarations = new Set<number>();
  if (body === undefined || !ts.isBlock(body)) return { choices, erasedDeclarations };

  const source = host.sourceFile;
  const local = privateConstDeclarations(body.statements);
  const lookups = local.flatMap((selection) => {
    const { initializer, name } = selection;
    if (!ts.isIdentifier(name) || !/^[A-Z]/u.test(name.text) || initializer === undefined)
      return [];
    const access = unwrap(initializer);
    return ts.isElementAccessExpression(access) && access.questionDotToken === undefined
      ? [{ selection, access }]
      : [];
  });
  if (lookups.length === 0) return { choices, erasedDeclarations };
  const tables = [...privateConstDeclarations(source.statements), ...local];
  const declarationStart = (declaration: ts.VariableDeclaration): number =>
    declaration.name.getStart(source);
  const byStart = new Map(
    tables.map((declaration) => [declarationStart(declaration), declaration]),
  );

  for (const { selection, access } of lookups) {
    const selected = declarationStart(selection);
    if (!hasJsxUse(host, body, selected)) continue;
    const tableName = unwrap(access.expression);
    if (!ts.isIdentifier(tableName)) continue;
    const binding = host.resolved.resolveIdentifier(tableName);
    if (binding === undefined) continue;
    const tableStart = binding.declarationSpan.start;
    const table = byStart.get(tableStart);
    if (table?.initializer === undefined || (local.includes(table) && tableStart >= selected))
      continue;
    const literal = unwrap(table.initializer);
    if (!ts.isObjectLiteralExpression(literal) || !isPrivateTable(host, tableName, tableStart))
      continue;
    const fact = registryEntries(host, literal);
    if (fact === null) continue;
    choices.set(selected, { key: access.argumentExpression, ...fact });
    if (local.includes(table)) erasedDeclarations.add(tableStart);
  }
  return { choices, erasedDeclarations };
}

function hasJsxUse(host: FunctionFrontendBuilder, body: ts.Node, selected: number): boolean {
  function visit(node: ts.Node): true | undefined {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      host.resolved.resolveIdentifier(node.tagName)?.declarationSpan.start === selected
    )
      return true;
    return ts.forEachChild(node, visit);
  }
  return visit(body) === true;
}

function isPrivateTable(
  host: FunctionFrontendBuilder,
  lookup: ts.Identifier,
  tableStart: number,
): boolean {
  let privateTable = true;
  function visit(node: ts.Node): void {
    if (!privateTable || ts.isPartOfTypeNode(node)) return;
    if (ts.isIdentifier(node) && node !== lookup && node.text === lookup.text) {
      const parent = node.parent;
      if (ts.isExportSpecifier(parent) && (parent.propertyName ?? parent.name) === node) {
        privateTable = false;
      }
      if (
        (isValueIdentifier(node) || (ts.isBindingElement(parent) && parent.initializer === node)) &&
        host.resolved.resolveIdentifier(node)?.declarationSpan.start === tableStart
      )
        privateTable = false;
    }
    ts.forEachChild(node, visit);
  }
  visit(host.sourceFile);
  return privateTable;
}

function registryEntries(
  host: FunctionFrontendBuilder,
  table: ts.ObjectLiteralExpression,
): Omit<ComponentRegistryChoice, 'key'> | null {
  const targets: string[] = [];
  const arms = new Map<string, number>();
  const entries = new Map<string, number>();
  const imports = new Map(
    host
      .collectModuleImports()
      .filter(({ form }) => form !== 'namespace')
      .map((entry) => [entry.local, entry]),
  );
  for (const property of table.properties) {
    if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property))
      return null;
    const { name } = property;
    if (
      (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) ||
      name.text === '__proto__' ||
      entries.has(name.text)
    )
      return null;
    const component = ts.isPropertyAssignment(property) ? unwrap(property.initializer) : name;
    if (!ts.isIdentifier(component) || !/^[A-Z]/u.test(component.text)) return null;
    const binding = host.resolved.resolveIdentifier(component);
    if (binding === undefined) return null;
    const declaration = host.componentBindings.get(component.text);
    const imported =
      binding.origin.form === 'import' && binding.declarations.some(({ kind }) => kind === 'import')
        ? imports.get(component.text)
        : undefined;
    const identity =
      imported !== undefined
        ? JSON.stringify([imported.specifier, imported.imported])
        : declaration !== undefined &&
            ts.isFunctionDeclaration(declaration.parent) &&
            declaration.getStart(host.sourceFile) === binding.declarationSpan.start
          ? String(binding.declarationSpan.start)
          : undefined;
    if (identity === undefined) return null;
    const existing = arms.get(identity);
    if (existing !== undefined) {
      entries.set(name.text, existing);
    } else {
      const arm = targets.length;
      targets.push(component.text);
      arms.set(identity, arm);
      entries.set(name.text, arm);
    }
  }
  return entries.size === 0 ? null : { entries: [...entries], targets };
}
