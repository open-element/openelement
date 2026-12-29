/**
 * The admitted VALUE TYPE of one authored props member.
 *
 * Split from `properties-typed.ts` (Alpha19 file-size lane); every declaration
 * below is that module's text moved verbatim. `properties-typed.ts` owns WHICH
 * declared rows the authored props interface/type proves; this module owns the
 * grammar of the value type each proven member may carry — a primitive keyword,
 * `T[]`/`Array<T>` (primitive or opaque object element), an opaque object
 * shape, or the canonical `TrustedHtml` type — and the member shape that
 * grammar produces.
 */

import ts from 'typescript';
import { propsTypeDeclarations } from '../../semantic-core/props-type.ts';
import type {
  GeneratedElementPlatformPropertyType,
  GeneratedElementPrimitiveType,
} from './contract.ts';

/**
 * The canonical trustedHtml TYPE provenance (design §3.3): exactly a named
 * `TrustedHtml` import from '@openelement/element', no alias, not shadowed by
 * a same-module declaration. Checked syntactically; the compiler does not
 * import the element package.
 */
function canonicalTrustedHtmlTypeName(sourceFile: ts.SourceFile): boolean {
  let imported = false;
  let shadowed = false;
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@openelement/element'
    ) {
      continue;
    }
    const clause = statement.importClause;
    if (clause === undefined || clause.namedBindings === undefined) continue;
    if (!ts.isNamedImports(clause.namedBindings)) continue;
    for (const element of clause.namedBindings.elements) {
      // Alias-followed import spellings are deliberately NOT admitted: the
      // reference must be the canonical `TrustedHtml` name.
      if (element.propertyName === undefined && element.name.text === 'TrustedHtml')
        imported = true;
    }
  }
  for (const statement of sourceFile.statements) {
    if (
      (ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isFunctionDeclaration(statement)) &&
      statement.name?.text === 'TrustedHtml'
    ) {
      shadowed = true;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === 'TrustedHtml') {
          shadowed = true;
        }
      }
    }
  }
  return imported && !shadowed;
}

/** One admitted member of the root component's typed props parameter. */
export interface TypedPropsMember {
  readonly name: string;
  /** Primitive member, or the property-only non-primitive family. */
  readonly kind: 'primitive' | 'array' | 'object' | 'trustedHtml';
  readonly type: GeneratedElementPlatformPropertyType;
  readonly node: ts.Node;
  /** A19-01: the member is declared optional (`label?: string`). */
  readonly optional?: true;
  /** The runtime's missing-preserving string carrier applies to this member. */
  readonly parameterDefault?: true;
  /**
   * A19-01: the authored STATIC parameter default (`{ label = 0 }`). It is the
   * descriptor row's declared default when the sidecar declares none, so an
   * authored default is never lost to the shell's implicit type zero.
   */
  readonly parameterDefaultValue?: string | number | boolean;
}

/**
 * Prove that a type node denotes an opaque object shape: an inline type
 * literal, or a same-module single, non-generic, heritage-free, acyclic
 * interface/type alias chain that ends in one. Members of the object are NOT
 * inspected (the design keeps the shape opaque); only the default literal graph
 * is checked.
 */
function proveObjectShape(
  sourceFile: ts.SourceFile,
  typeNode: ts.TypeNode,
  visited: ReadonlySet<string> = new Set(),
):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string; readonly node?: ts.Node } {
  if (ts.isParenthesizedTypeNode(typeNode)) {
    return proveObjectShape(sourceFile, typeNode.type, visited);
  }
  if (ts.isTypeLiteralNode(typeNode)) return { ok: true };
  if (!ts.isTypeReferenceNode(typeNode) || !ts.isIdentifier(typeNode.typeName)) {
    return {
      ok: false,
      reason: `the value type "${typeNode.getText(sourceFile)}" is not an object type literal`,
      node: typeNode,
    };
  }
  if (typeNode.typeArguments !== undefined && typeNode.typeArguments.length > 0) {
    return {
      ok: false,
      reason: `the value type "${typeNode.getText(sourceFile)}" is generic`,
      node: typeNode,
    };
  }
  const name = typeNode.typeName.text;
  if (visited.has(name)) {
    return {
      ok: false,
      reason:
        `the value type "${name}" is cyclic/self-referential; the lane cannot prove a ` +
        'literal default graph for it',
      node: typeNode,
    };
  }
  const declarations = propsTypeDeclarations(sourceFile, name);
  if (declarations.length === 0) {
    return {
      ok: false,
      reason:
        `the value type "${name}" is not declared in this module; only an inline object type ` +
        'literal or a local type/interface alias is admitted',
      node: typeNode,
    };
  }
  if (declarations.length > 1) {
    return {
      ok: false,
      reason:
        `the value type "${name}" is declared more than once in this module (merged declarations ` +
        'are not admitted)',
      node: declarations[1]!.name,
    };
  }
  const nextVisited = new Set(visited);
  nextVisited.add(name);
  const declaration = declarations[0]!;
  if (ts.isInterfaceDeclaration(declaration)) {
    if (declaration.typeParameters !== undefined) {
      return {
        ok: false,
        reason: `the value interface "${name}" is generic`,
        node: declaration.name,
      };
    }
    if ((declaration.heritageClauses ?? []).length > 0) {
      return {
        ok: false,
        reason: `the value interface "${name}" has extends clauses this lane cannot prove`,
        node: declaration.name,
      };
    }
    return { ok: true };
  }
  if (declaration.typeParameters !== undefined) {
    return {
      ok: false,
      reason: `the value type alias "${name}" is generic`,
      node: declaration.name,
    };
  }
  return proveObjectShape(sourceFile, declaration.type, nextVisited);
}

/** Is this exactly the canonical `TrustedHtml` type reference? */
function isCanonicalTrustedHtmlType(sourceFile: ts.SourceFile, typeNode: ts.TypeNode): boolean {
  if (!ts.isTypeReferenceNode(typeNode) || !ts.isIdentifier(typeNode.typeName)) return false;
  if (typeNode.typeName.text !== 'TrustedHtml') return false;
  if (typeNode.typeArguments !== undefined && typeNode.typeArguments.length > 0) return false;
  return canonicalTrustedHtmlTypeName(sourceFile);
}

/**
 * The admitted value type of one props member:
 * primitive keyword, `T[]`/`Array<T>` (primitive or opaque object element),
 * opaque object shape, or the canonical TrustedHtml type. `ReadonlyArray`,
 * tuples, nested arrays, nested TrustedHtml and imported non-brand types refuse.
 */
/**
 * Local names bound to the canonical `TrustedHtml` type import, including
 * aliases. Used only by the defensive nested-brand scan below; top-level type
 * admission still requires the exact canonical name.
 */
function trustedHtmlTypeLocalNames(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@openelement/element'
    ) {
      continue;
    }
    const clause = statement.importClause;
    if (clause?.namedBindings === undefined || !ts.isNamedImports(clause.namedBindings)) continue;
    for (const element of clause.namedBindings.elements) {
      const importedName = element.propertyName?.text ?? element.name.text;
      if (importedName === 'TrustedHtml') names.add(element.name.text);
    }
  }
  return names;
}

/**
 * Defensive nested-brand scan for opaque object shapes (design §3.3: nested
 * `TrustedHtml` refuses until a type-honest nested carrier exists). The object
 * shape stays opaque for ordinary members, but a type reference to the
 * canonical `TrustedHtml` (or a canonical aliased import / local alias chain
 * that resolves to it) anywhere inside the shape is rejected. Imported types
 * that hide the brand behind an alias not visible in this module remain the
 * documented opaque boundary.
 */
function findNestedTrustedHtml(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  brandLocals: ReadonlySet<string>,
  visited: ReadonlySet<string> = new Set(),
): ts.Node | null {
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
    const name = node.typeName.text;
    if (brandLocals.has(name)) return node;
    const declarations = propsTypeDeclarations(sourceFile, name);
    if (declarations.length === 1 && !visited.has(name)) {
      const nextVisited = new Set(visited);
      nextVisited.add(name);
      const declaration = declarations[0]!;
      if (ts.isInterfaceDeclaration(declaration)) {
        for (const member of declaration.members) {
          const found = findNestedTrustedHtml(sourceFile, member, brandLocals, nextVisited);
          if (found !== null) return found;
        }
        return null;
      }
      if (ts.isTypeAliasDeclaration(declaration)) {
        return findNestedTrustedHtml(sourceFile, declaration.type, brandLocals, nextVisited);
      }
    }
  }
  let found: ts.Node | null = null;
  ts.forEachChild(node, (child) => {
    if (found !== null) return;
    found = findNestedTrustedHtml(sourceFile, child, brandLocals, visited);
  });
  return found;
}

export function resolveValueMemberType(
  sourceFile: ts.SourceFile,
  typeNode: ts.TypeNode,
):
  | { readonly kind: TypedPropsMember['kind']; readonly type: GeneratedElementPlatformPropertyType }
  | {
      readonly reason: string;
      readonly node: ts.Node;
    } {
  const brandLocals = trustedHtmlTypeLocalNames(sourceFile);
  const primitive = primitiveType(typeNode);
  if (primitive !== undefined) return { kind: 'primitive', type: primitive };
  if (isCanonicalTrustedHtmlType(sourceFile, typeNode)) {
    return { kind: 'trustedHtml', type: 'trustedHtml' };
  }
  if (
    ts.isTypeReferenceNode(typeNode) &&
    ts.isIdentifier(typeNode.typeName) &&
    typeNode.typeName.text === 'TrustedHtml'
  ) {
    return {
      reason:
        'TrustedHtml must be exactly the canonical named type import from ' +
        "'@openelement/element' (no alias, no local rebinding/shadowing)",
      node: typeNode,
    };
  }
  const resolveArrayMember = (
    element: ts.TypeNode,
  ):
    | { readonly kind: 'array'; readonly type: 'array' }
    | { readonly reason: string; readonly node: ts.Node } => {
    if (primitiveType(element) !== undefined) return { kind: 'array', type: 'array' };
    const shape = proveObjectShape(sourceFile, element);
    if (!shape.ok) {
      return {
        reason: `the array element type "${element.getText(sourceFile)}" is not admitted (${shape.reason})`,
        node: shape.node ?? element,
      };
    }
    const nestedBrand = findNestedTrustedHtml(sourceFile, element, brandLocals);
    if (nestedBrand !== null) {
      return {
        reason:
          'a nested TrustedHtml inside an opaque array element is not admitted; declare a ' +
          'top-level property-only trustedHtml member instead',
        node: nestedBrand,
      };
    }
    return { kind: 'array', type: 'array' };
  };
  if (ts.isTupleTypeNode(typeNode)) {
    return {
      reason:
        `the props member type "${typeNode.getText(sourceFile)}" is a tuple; this lane admits ` +
        'T[] or Array<T> with a primitive or opaque object element',
      node: typeNode,
    };
  }
  if (ts.isArrayTypeNode(typeNode)) return resolveArrayMember(typeNode.elementType);
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    const referenceName = typeNode.typeName.text;
    if (referenceName === 'ReadonlyArray') {
      return {
        reason:
          `the props member type "${typeNode.getText(sourceFile)}" uses ReadonlyArray; this ` +
          'lane admits T[] or Array<T>',
        node: typeNode,
      };
    }
    if (referenceName === 'Array') {
      const args = typeNode.typeArguments;
      if (args === undefined || args.length !== 1) {
        return {
          reason: `the props member type "${typeNode.getText(sourceFile)}" must have exactly one type argument`,
          node: typeNode,
        };
      }
      return resolveArrayMember(args[0]!);
    }
  }
  const objectShape = proveObjectShape(sourceFile, typeNode);
  if (objectShape.ok) {
    const nestedBrand = findNestedTrustedHtml(sourceFile, typeNode, brandLocals);
    if (nestedBrand !== null) {
      return {
        reason:
          'a nested TrustedHtml inside an opaque object shape is not admitted; declare a ' +
          'top-level property-only trustedHtml member instead',
        node: nestedBrand,
      };
    }
    return { kind: 'object', type: 'object' };
  }
  return {
    reason:
      `the props member type "${typeNode.getText(sourceFile)}" is not an admitted value type ` +
      `(${objectShape.reason}); this lane admits string/number/boolean, T[] or Array<T> of a ` +
      'primitive or opaque object, an opaque object shape, or the canonical TrustedHtml type',
    node: objectShape.node ?? typeNode,
  };
}

function primitiveType(node: ts.TypeNode): GeneratedElementPrimitiveType | undefined {
  if (ts.isParenthesizedTypeNode(node)) return primitiveType(node.type);
  if (ts.isUnionTypeNode(node)) {
    const defined = node.types.filter(
      (part) =>
        part.kind !== ts.SyntaxKind.UndefinedKeyword &&
        !(ts.isParenthesizedTypeNode(part) && part.type.kind === ts.SyntaxKind.UndefinedKeyword),
    );
    if (defined.length !== 1 || defined.length === node.types.length) return undefined;
    return primitiveType(defined[0]!);
  }
  switch (node.kind) {
    case ts.SyntaxKind.StringKeyword:
      return 'string';
    case ts.SyntaxKind.NumberKeyword:
      return 'number';
    case ts.SyntaxKind.BooleanKeyword:
      return 'boolean';
  }
  return undefined;
}
