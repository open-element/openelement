import ts from 'typescript';
import { CODES, unwrap } from './component-body-grammar.ts';
import { isValueIdentifier } from './expression-refusals.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

export interface ComponentRegistryChoice {
  readonly key: ts.Expression;
  readonly entries: readonly (readonly [key: string, arm: number])[];
  readonly targets: readonly string[];
}

export interface TrackedRegistryChoice extends ComponentRegistryChoice {
  readonly jsx: ts.JsxElement | ts.JsxSelfClosingElement;
}

export interface ComponentRegistries {
  readonly choices: ReadonlyMap<number, ComponentRegistryChoice>;
  readonly trackedChoices: ReadonlyMap<ts.Expression, TrackedRegistryChoice>;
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
  const trackedChoices = new Map<ts.Expression, TrackedRegistryChoice>();
  const erasedDeclarations = new Set<number>();
  const result = { choices, trackedChoices, erasedDeclarations };
  if (body === undefined) return result;

  const source = host.sourceFile;
  const local = ts.isBlock(body) ? privateConstDeclarations(body.statements) : [];
  const lookups = local.flatMap((selection) => {
    const access = registryLookup(selection);
    return access === null ? [] : [{ selection, access, tracked: null }];
  });
  const trackedLookups = trackedRegistryLookups(body);
  if (lookups.length === 0 && trackedLookups.length === 0) return result;
  const declarationStart = (declaration: ts.VariableDeclaration): number =>
    declaration.name.getStart(source);
  const byStart = new Map(
    [...privateConstDeclarations(source.statements), ...local].map((declaration) => [
      declarationStart(declaration),
      declaration,
    ]),
  );

  for (const { selection, access, tracked } of [...lookups, ...trackedLookups]) {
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
    if (!ts.isObjectLiteralExpression(literal)) continue;
    const escape = tableEscape(host, tableName, tableStart);
    if (escape !== undefined) {
      host.fail(escape, CODES.form, 'a component registry may only be read by its JSX selection');
      continue;
    }
    const fact = registryEntries(host, literal);
    if (fact === null) continue;
    const choice = { key: access.argumentExpression, ...fact };
    choices.set(selected, choice);
    if (tracked !== null) trackedChoices.set(tracked.call, { ...choice, jsx: tracked.jsx });
    if (local.includes(table)) erasedDeclarations.add(tableStart);
  }
  return result;
}

function registryLookup(selection: ts.VariableDeclaration): ts.ElementAccessExpression | null {
  const { initializer, name } = selection;
  if (!ts.isIdentifier(name) || !/^[A-Z]/u.test(name.text) || initializer === undefined)
    return null;
  const access = unwrap(initializer);
  return ts.isElementAccessExpression(access) && access.questionDotToken === undefined
    ? access
    : null;
}

interface TrackedRegistryLookup {
  readonly selection: ts.VariableDeclaration;
  readonly access: ts.ElementAccessExpression;
  readonly tracked: {
    readonly call: ts.CallExpression;
    readonly jsx: ts.JsxElement | ts.JsxSelfClosingElement;
  };
}

function trackedRegistryLookups(body: ts.ConciseBody): readonly TrackedRegistryLookup[] {
  const lookups: TrackedRegistryLookup[] = [];
  function visit(node: ts.Node): void {
    if (
      ts.isJsxExpression(node) &&
      node.expression !== undefined &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      const found = trackedRegistryLookup(unwrap(node.expression));
      if (found !== null) lookups.push(found);
    }
    ts.forEachChild(node, visit);
  }
  visit(body);
  return lookups;
}

/** A direct reactive JSX slot can own the callback's setup and returned tag. */
function trackedRegistryLookup(call: ts.Node): TrackedRegistryLookup | null {
  if (
    !ts.isCallExpression(call) ||
    call.arguments.length > 0 ||
    call.questionDotToken !== undefined
  )
    return null;
  const callback = unwrap(call.expression);
  if (
    !ts.isArrowFunction(callback) ||
    !ts.isBlock(callback.body) ||
    callback.parameters.length > 0 ||
    callback.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword) ||
    callback.body.statements.length !== 2
  )
    return null;
  const [declaration, returned] = callback.body.statements;
  if (
    declaration === undefined ||
    returned === undefined ||
    !ts.isReturnStatement(returned) ||
    returned.expression === undefined
  )
    return null;
  const [selection, ...other] = privateConstDeclarations([declaration]);
  if (selection === undefined || other.length > 0 || !ts.isIdentifier(selection.name)) return null;
  const access = registryLookup(selection);
  const jsx = unwrap(returned.expression);
  if (access === null || (!ts.isJsxElement(jsx) && !ts.isJsxSelfClosingElement(jsx))) return null;
  const tag = ts.isJsxElement(jsx) ? jsx.openingElement.tagName : jsx.tagName;
  if (!ts.isIdentifier(tag) || tag.text !== selection.name.text) return null;
  return { selection, access, tracked: { call, jsx } };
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

function tableEscape(
  host: FunctionFrontendBuilder,
  lookup: ts.Identifier,
  tableStart: number,
): ts.Identifier | undefined {
  function visit(node: ts.Node): ts.Identifier | undefined {
    if (ts.isPartOfTypeNode(node)) return undefined;
    if (ts.isIdentifier(node) && node !== lookup && node.text === lookup.text) {
      const parent = node.parent;
      if (ts.isExportSpecifier(parent) && (parent.propertyName ?? parent.name) === node)
        return node;
      if (
        (isValueIdentifier(node) || (ts.isBindingElement(parent) && parent.initializer === node)) &&
        host.resolved.resolveIdentifier(node)?.declarationSpan.start === tableStart
      )
        return node;
    }
    return ts.forEachChild(node, visit);
  }
  return visit(host.sourceFile);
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
