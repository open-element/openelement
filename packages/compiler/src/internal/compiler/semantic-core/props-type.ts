/**
 * Prove a props annotation's member list from the authored type declarations.
 *
 * Split from `generated-element/site.ts` (served size) and shared with the
 * function frontend: the generated-element props gate cross-checks the sidecar
 * table against these members, and the JSX-spread expansion (A18-06 / #1820)
 * reads its statically determinable key set from the same proof. Project
 * callers supply checker-owned fields. Source-only callers use the authored
 * declarations available in their snippet.
 */

import ts from 'typescript';

export type ProjectPropsMemberReader = (
  source: ts.SourceFile,
  annotation: ts.TypeNode,
) => PropsTypeResolution;

/** The host supplies its project facts and authored diagnostic source. */
export interface PropsTypeModuleResolver {
  (importer: ts.SourceFile, specifier: ts.StringLiteral): ts.SourceFile | undefined;
  readonly projectMembers?: ProjectPropsMemberReader;
  readonly withProjectNode?: <T>(
    node: ts.Node,
    read: (node: ts.Node, checker: ts.TypeChecker, program: ts.Program) => T,
  ) => T | undefined;
  readonly toModuleId?: (file: string) => string;
}

/** The finite authoring surface shared by property admission and JSX spread. */
export interface PropsTypeField {
  readonly name: string | null;
  readonly node: ts.Node;
  readonly nameNode: ts.Node;
  readonly kind: 'property' | 'method' | 'unsupported';
  readonly optional: boolean;
  readonly typeNode?: ts.TypeNode;
  readonly effectiveType?: ts.Type;
}

type PropsTypeRefusal = { readonly reason: string; readonly node?: ts.Node };
export type PropsTypeResolution = { readonly fields: readonly PropsTypeField[] } | PropsTypeRefusal;
type SyntaxPropsResolution = { readonly members: readonly ts.TypeElement[] } | PropsTypeRefusal;

/** Preserve authored positions for the syntax-only callers and project declarations. */
export function authoredPropsField(member: ts.TypeElement): PropsTypeField {
  const name = member.name;
  const property = ts.isPropertySignature(member);
  const method = ts.isMethodSignature(member);
  return {
    name:
      (property || method) &&
      name !== undefined &&
      (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))
        ? name.text
        : null,
    node: member,
    nameNode: name ?? member,
    kind: property ? 'property' : method ? 'method' : 'unsupported',
    optional: (property || method) && member.questionToken !== undefined,
    ...(property && member.type !== undefined ? { typeNode: member.type } : {}),
  };
}

/** The checker may prove a primitive through an instantiated type or a mapped property. */
export function effectivePrimitiveType(
  type: ts.Type | undefined,
  allowMissing: boolean,
): 'string' | 'number' | 'boolean' | undefined {
  if (type === undefined) return undefined;
  if (type.isUnion()) {
    const variants = allowMissing
      ? type.types.filter(({ flags }) => (flags & ts.TypeFlags.Undefined) === 0)
      : type.types;
    if (variants.length === 1) return effectivePrimitiveType(variants[0], false);
    if (
      variants.length === 2 &&
      variants.every(({ flags }) => (flags & ts.TypeFlags.BooleanLiteral) !== 0)
    ) {
      return 'boolean';
    }
  }
  switch (type.flags) {
    case ts.TypeFlags.String:
      return 'string';
    case ts.TypeFlags.Number:
      return 'number';
    case ts.TypeFlags.Boolean:
      return 'boolean';
  }
  return undefined;
}

/** Same-module `interface`/`type` declarations with the given name. */
export function propsTypeDeclarations(
  sourceFile: ts.SourceFile,
  name: string,
): readonly (ts.InterfaceDeclaration | ts.TypeAliasDeclaration)[] {
  const declarations: Array<ts.InterfaceDeclaration | ts.TypeAliasDeclaration> = [];
  for (const statement of sourceFile.statements) {
    if (
      (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      statement.name.text === name
    ) {
      declarations.push(statement);
    }
  }
  return declarations;
}

/** These authored fields cannot acquire additional facts from project scope. */
function selfContainedPrimitiveFields(type: ts.TypeNode): readonly PropsTypeField[] | undefined {
  if (!ts.isTypeLiteralNode(type) || ts.findAncestor(type, ts.isJSDoc) !== undefined) {
    return undefined;
  }
  const names = new Set<string>();
  const fields: PropsTypeField[] = [];
  for (const member of type.members) {
    if (
      !ts.isPropertySignature(member) ||
      !ts.isIdentifier(member.name) ||
      member.questionToken !== undefined ||
      (member.type?.kind !== ts.SyntaxKind.StringKeyword &&
        member.type?.kind !== ts.SyntaxKind.NumberKeyword &&
        member.type?.kind !== ts.SyntaxKind.BooleanKeyword) ||
      names.has(member.name.text)
    ) {
      return undefined;
    }
    names.add(member.name.text);
    fields.push(authoredPropsField(member));
  }
  return fields;
}

/** Resolve the finite member list of an inline or statically named object type. */
export function resolvePropsTypeMembers(
  sourceFile: ts.SourceFile,
  typeNode: ts.TypeNode,
  resolveModule?: PropsTypeModuleResolver,
  facts: 'effective-types' | 'field-shape' = 'effective-types',
): PropsTypeResolution {
  if (facts === 'field-shape') {
    const inline = selfContainedPrimitiveFields(typeNode);
    if (inline !== undefined) return { fields: inline };
  }
  const project = resolveModule?.projectMembers?.(sourceFile, typeNode);
  if (project !== undefined && 'fields' in project) return project;
  const syntax = resolveAnnotation(sourceFile, typeNode, resolveModule, new Set());
  // Keep existing useful authored refusals when the project cannot prove the
  // type. A syntax proof cannot override a failed project proof.
  if ('reason' in syntax) return syntax;
  return project ?? { fields: syntax.members.map(authoredPropsField) };
}

function resolveAnnotation(
  sourceFile: ts.SourceFile,
  typeNode: ts.TypeNode,
  resolveModule: PropsTypeModuleResolver | undefined,
  visited: Set<string>,
): SyntaxPropsResolution {
  if (ts.isParenthesizedTypeNode(typeNode)) {
    return resolveAnnotation(sourceFile, typeNode.type, resolveModule, visited);
  }
  if (ts.isTypeLiteralNode(typeNode)) return { members: typeNode.members };
  if (!ts.isTypeReferenceNode(typeNode) || !ts.isIdentifier(typeNode.typeName)) {
    return {
      reason: `the props type "${typeNode.getText(sourceFile)}" is not an object type literal`,
      node: typeNode,
    };
  }
  if (typeNode.typeArguments !== undefined && typeNode.typeArguments.length > 0) {
    return {
      reason: `the props type "${typeNode.getText(sourceFile)}" is generic`,
      node: typeNode,
    };
  }
  return resolveNamedType(sourceFile, typeNode.typeName.text, typeNode, resolveModule, visited);
}

function resolveNamedType(
  sourceFile: ts.SourceFile,
  name: string,
  reference: ts.Node,
  resolveModule: PropsTypeModuleResolver | undefined,
  visited: Set<string>,
  exportedOnly = false,
): SyntaxPropsResolution {
  const localExport = exportedOnly ? localTypeExport(sourceFile, name) : undefined;
  const declarationName = localExport ?? name;
  const key = JSON.stringify([sourceFile.fileName, declarationName]);
  if (visited.has(key)) {
    return {
      reason:
        `the props type "${name}" is cyclic/self-referential; the lane cannot prove a ` +
        'member list from it — declare the members inline or in an acyclic type alias',
      node: reference,
    };
  }
  visited.add(key);
  const declarations = propsTypeDeclarations(sourceFile, declarationName);
  if (declarations.length > 1) {
    return {
      reason:
        `the props type "${name}" is declared more than once in this module (merged ` +
        'declarations are not admitted); declare one interface or type alias so its member ' +
        'list is provable',
      node: declarations[1]!.name,
    };
  }

  const declaration = declarations[0];
  if (declaration === undefined) {
    if (resolveModule !== undefined && !exportedOnly) {
      const imported = namedTypeImport(sourceFile, name);
      if (imported !== undefined) {
        const target = resolveModule(sourceFile, imported.specifier);
        if (target !== undefined) {
          return resolveNamedType(target, imported.name, reference, resolveModule, visited, true);
        }
        return {
          reason: `cannot resolve the props type "${name}" from "${imported.specifier.text}"`,
          node: reference,
        };
      }
    }
    return {
      reason: `the props type "${name}" is not declared in this module; declare it inline or in an object type alias or interface`,
      node: reference,
    };
  }
  const modifiers = declaration.modifiers ?? [];
  const directNamedExport =
    modifiers.some((item) => item.kind === ts.SyntaxKind.ExportKeyword) &&
    !modifiers.some((item) => item.kind === ts.SyntaxKind.DefaultKeyword);
  if (exportedOnly && localExport === undefined && !directNamedExport) {
    return {
      reason: `the imported props type "${name}" is not exported by "${resolveModule?.toModuleId?.(sourceFile.fileName) ?? sourceFile.fileName}"`,
      node: reference,
    };
  }
  if (ts.isInterfaceDeclaration(declaration)) {
    if (declaration.typeParameters !== undefined) {
      return { reason: `the props interface "${name}" is generic`, node: declaration.name };
    }
    if ((declaration.heritageClauses ?? []).length > 0) {
      return {
        reason: `the props interface "${name}" has extends clauses this lane cannot prove`,
        node: declaration.name,
      };
    }
    return { members: declaration.members };
  }
  if (declaration.typeParameters !== undefined) {
    return { reason: `the props type alias "${name}" is generic`, node: declaration.name };
  }
  return resolveAnnotation(sourceFile, declaration.type, resolveModule, visited);
}

/** Explicit type export lists can name an existing local declaration under an alias. */
function localTypeExport(sourceFile: ts.SourceFile, name: string): string | undefined {
  let localName: string | undefined;
  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier !== undefined) continue;
    const clause = statement.exportClause;
    if (clause === undefined || !ts.isNamedExports(clause)) continue;
    for (const item of clause.elements) {
      if (item.name.text !== name || !(statement.isTypeOnly || item.isTypeOnly)) continue;
      if (localName !== undefined) return undefined;
      localName = (item.propertyName ?? item.name).text;
    }
  }
  return localName !== undefined && propsTypeDeclarations(sourceFile, localName).length > 0
    ? localName
    : undefined;
}

function namedTypeImport(
  sourceFile: ts.SourceFile,
  name: string,
): { readonly specifier: ts.StringLiteral; readonly name: string } | undefined {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const item of bindings.elements) {
      if (item.name.text === name && (clause?.isTypeOnly === true || item.isTypeOnly)) {
        return {
          specifier: statement.moduleSpecifier,
          name: (item.propertyName ?? item.name).text,
        };
      }
    }
  }
  return undefined;
}
