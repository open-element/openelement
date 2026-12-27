import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import ts from 'typescript';

export interface DefinedElementSource {
  readonly source: string;
  readonly tag: string;
  readonly root: 'light' | 'shadow' | 'closed';
  readonly named?: string;
}

function propertyName(node: ts.PropertyName): string | undefined {
  return ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : undefined;
}

function literal(node: ts.Expression): unknown {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((item) => literal(item));
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(
      node.properties.map((prop) => {
        if (!ts.isPropertyAssignment(prop))
          throw new Error('defineElement options must use literal properties');
        const name = propertyName(prop.name);
        if (!name) throw new Error('defineElement options require static names');
        return [name, literal(prop.initializer)];
      }),
    );
  }
  throw new Error('defineElement options must be static literals');
}

function propsType(
  fn: ts.FunctionLikeDeclaration,
  file: ts.SourceFile,
): Record<string, unknown> | undefined {
  const parameter = fn.parameters[0];
  if (!parameter) return undefined;
  let type = parameter.type;
  if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const name = type.typeName.text;
    const declaration = file.statements.find(
      (statement) =>
        (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
        statement.name.text === name,
    );
    if (declaration && ts.isInterfaceDeclaration(declaration)) {
      return propertyDefaults(declaration.members);
    }
    if (declaration && ts.isTypeAliasDeclaration(declaration)) type = declaration.type;
  }
  if (type && ts.isTypeLiteralNode(type)) return propertyDefaults(type.members);
  throw new Error('defineElement props require a local interface or an object type');
}

function propertyDefaults(members: ts.NodeArray<ts.TypeElement>): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null);
  for (const member of members) {
    if (!ts.isPropertySignature(member) || !member.type)
      throw new Error('defineElement props must be properties');
    const name = propertyName(member.name);
    if (!name || ['__proto__', 'constructor', 'prototype'].includes(name))
      throw new Error('Invalid defineElement property');
    const type = member.type;
    if (type.kind === ts.SyntaxKind.StringKeyword) result[name] = '';
    else if (type.kind === ts.SyntaxKind.NumberKeyword) result[name] = 0;
    else if (type.kind === ts.SyntaxKind.BooleanKeyword) result[name] = false;
    else if (
      ts.isArrayTypeNode(type) ||
      (ts.isTypeReferenceNode(type) && type.typeName.getText() === 'Array')
    )
      result[name] = [];
    else if (
      ts.isTypeLiteralNode(type) ||
      (ts.isTypeReferenceNode(type) && type.typeName.getText() === 'Record')
    )
      result[name] = {};
    else throw new Error(`Unsupported defineElement prop type for ${name}: ${type.getText()}`);
  }
  return result;
}

/** Translate the public declaration into the existing generated-element compiler contract. */
export function normalizeDefinedElement(source: string, id: string): DefinedElementSource | null {
  if (!source.includes('defineElement') || !/\.[cm]?[jt]sx?(?:\?|$)/.test(id)) return null;
  const file = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const aliases = new Set<string>();
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@openelement/element'
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) {
        if ((item.propertyName ?? item.name).text === 'defineElement') aliases.add(item.name.text);
      }
    }
  }
  if (!aliases.size) return null;
  let found: DefinedElementSource | null = null;
  for (const statement of file.statements) {
    let call: ts.CallExpression | undefined;
    let named: string | undefined;
    if (ts.isExportAssignment(statement) && ts.isCallExpression(statement.expression))
      call = statement.expression;
    if (
      ts.isVariableStatement(statement) &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) &&
      statement.declarationList.declarations.length === 1
    ) {
      const declaration = statement.declarationList.declarations[0]!;
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.initializer &&
        ts.isCallExpression(declaration.initializer)
      ) {
        call = declaration.initializer;
        named = declaration.name.text;
      }
    }
    if (!call || !ts.isIdentifier(call.expression) || !aliases.has(call.expression.text)) continue;
    if (found) throw new Error('One defineElement declaration is supported per module');
    const [component, optionsNode] = call.arguments;
    if (!component || !ts.isIdentifier(component) || !optionsNode) {
      throw new Error('defineElement requires a local named component and literal options');
    }
    const fn = file.statements.find(
      (node): node is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(node) && node.name?.text === component.text,
    );
    if (!fn) throw new Error('defineElement component must be a local function declaration');
    const options = literal(optionsNode) as {
      tag?: unknown;
      shadow?: boolean | { mode?: string; delegatesFocus?: boolean } | null;
      formAssociated?: boolean;
      styles?: readonly string[];
      props?: Record<string, Record<string, unknown>>;
    };
    if (!options || typeof options !== 'object' || Array.isArray(options))
      throw new Error('Invalid defineElement options');
    const stem =
      basename(id.split('?')[0]!)
        .replace(/\.[^.]+$/, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-') || 'component';
    const tag =
      options.tag ?? 'oe-' + stem + '-' + createHash('sha256').update(id).digest('hex').slice(0, 8);
    if (typeof tag !== 'string' || !/^[a-z][a-z0-9]*-[a-z0-9-]+$/.test(tag))
      throw new Error('Invalid custom element tag');
    const shadow = options.shadow;
    const shadowObj = shadow !== null && typeof shadow === 'object' ? shadow : undefined;
    const root =
      shadow === true || shadowObj !== undefined
        ? shadowObj?.mode === 'closed'
          ? 'closed'
          : 'shadow'
        : 'light';
    const defaults = propsType(fn, file);
    const properties =
      defaults === undefined
        ? undefined
        : Object.fromEntries(
            Object.entries(defaults).map(([name, value]) => [
              name,
              { default: value, ...options.props?.[name] },
            ]),
          );
    const policy = {
      tag,
      root,
      ...(shadowObj?.delegatesFocus ? { delegatesFocus: true } : {}),
      ...(options.formAssociated ? { formAssociated: true } : {}),
      ...(options.styles ? { styles: options.styles } : {}),
      ...(properties === undefined ? {} : { properties }),
    };
    const replacement = 'export default ' + component.text + ';';
    found = {
      tag,
      root,
      ...(named ? { named } : {}),
      source:
        source.slice(0, statement.getStart(file)) +
        replacement +
        source.slice(statement.end) +
        '\nexport const openElement = ' +
        JSON.stringify(policy) +
        ';\n',
    };
  }
  return found;
}
