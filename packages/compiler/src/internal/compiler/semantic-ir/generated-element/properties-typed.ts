/**
 * The authored props TYPE walk: which declared property rows the typed props
 * parameter actually proves.
 *
 * Split from `generated-element/site.ts` (Alpha18 L1). The sidecar table states
 * what the element declares; this module decides whether the authored props
 * interface/type proves each row's value shape, so admission can cross-check the
 * two and refuse a row the component cannot actually receive.
 */

import ts from 'typescript';
import { authoredPropsType } from '../../semantic-core/parse-module.ts';
import {
  effectivePrimitiveType,
  propsTypeDeclarations,
  resolvePropsTypeMembers,
  type PropsTypeModuleResolver,
} from '../../semantic-core/props-type.ts';
import {
  classifyPropsParameter,
  propsBindingPropertyName,
} from '../../semantic-core/props-parameter.ts';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import type { IrDiagnostic } from '../types.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  type GeneratedElementPlatformPropertyType,
  type GeneratedElementPrimitiveType,
} from './contract.ts';
import { IDENTIFIER_NAME } from './island-property-table.ts';
import { propertyDiagnostic } from './site-syntax.ts';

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
interface TypedPropsMember {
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
 * The STATIC value of an authored parameter default. `classifyPropsParameter`
 * has already refused every non-static initializer, so a `undefined` answer here
 * is a defensive fail-closed rather than a reachable case.
 */
function staticDefaultValue(node: ts.Expression): string | number | boolean | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

type TypedPropsRead =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'read';
      readonly parameter: ts.ParameterDeclaration;
      readonly members: readonly TypedPropsMember[];
    }
  | { readonly kind: 'refused'; readonly diagnostic: IrDiagnostic };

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

function resolveValueMemberType(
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

/** Cross-check typed props against the component's admitted parameter bindings. */
export function readTypedProps(
  sourceFile: ts.SourceFile,
  node: ts.FunctionLikeDeclaration,
  resolveTypeModule?: PropsTypeModuleResolver,
): TypedPropsRead {
  const parameter = node.parameters[0];
  if (parameter === undefined) return { kind: 'none' };
  // A18-06 / #1820: a DESTRUCTURED parameter lowers onto the same named props
  // record, so the typed-member cross-check below is unchanged — only the
  // pattern's own member names are validated against the member list.
  const parameterShape = classifyPropsParameter(parameter);
  if (parameterShape.kind === 'refused') {
    return {
      kind: 'refused',
      diagnostic: propertyDiagnostic(
        sourceFile,
        parameterShape.node,
        parameterShape.message,
        GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
      ),
    };
  }
  const annotation = authoredPropsType(parameter);
  if (annotation === undefined) {
    const label = ts.isIdentifier(parameter.name) ? parameter.name.text : 'props';
    return {
      kind: 'refused',
      diagnostic: propertyDiagnostic(
        sourceFile,
        parameter,
        `the root component's props parameter "${label}" has no type annotation; ` +
          'declare its primitive members inline (`props: { label: string }` in TSX or ' +
          '`@param {{ label: string }} props` in JSX) so the sidecar ' +
          'property table can be cross-checked',
        GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
      ),
    };
  }
  const resolved = resolvePropsTypeMembers(
    sourceFile,
    annotation,
    resolveTypeModule,
    'field-shape',
  );
  if ('reason' in resolved) {
    return {
      kind: 'refused',
      diagnostic: propertyDiagnostic(
        (resolved.node ?? annotation).getSourceFile(),
        resolved.node ?? annotation,
        resolved.reason,
        GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
      ),
    };
  }
  const destructuredPattern = ts.isObjectBindingPattern(parameter.name) ? parameter.name : null;
  const defaults = new Map(
    (destructuredPattern?.elements ?? []).flatMap((binding) => {
      const name = propsBindingPropertyName(binding);
      return binding.initializer !== undefined && name !== null
        ? [[name, binding.initializer] as const]
        : [];
    }),
  );
  const members: TypedPropsMember[] = [];
  const seen = new Set<string>();
  for (const field of resolved.fields) {
    const member = field.node;
    const declarationFile = member.getSourceFile();
    if (field.kind !== 'property') {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          declarationFile,
          member,
          'the props type must contain only primitive property signatures; ' +
            `"${member.getText(declarationFile)}" is not one`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    const name = field.name;
    if (name === null || !IDENTIFIER_NAME.test(name)) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          declarationFile,
          field.nameNode,
          `the props member "${field.nameNode.getText(declarationFile)}" is not an identifier the ` +
            'generated props record can expose',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    const sinkReason = forbiddenSinkReason('prop', name);
    if (sinkReason !== null) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          declarationFile,
          field.nameNode,
          `the props member "${name}" is not an admissible property name: ${sinkReason}`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    if (seen.has(name)) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          declarationFile,
          field.nameNode,
          `the props type declares "${name}" more than once`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    seen.add(name);
    const parameterDefault = defaults.get(name);
    const primitive = effectivePrimitiveType(field.effectiveType, field.optional);
    const typeNode = field.typeNode;
    const resolvedType =
      primitive !== undefined
        ? { kind: 'primitive' as const, type: primitive }
        : typeNode !== undefined
          ? resolveValueMemberType(typeNode.getSourceFile(), typeNode)
          : {
              reason: 'the project could not prove a primitive or supported property-only carrier',
              node: field.nameNode,
            };
    if ('reason' in resolvedType) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          resolvedType.node.getSourceFile(),
          resolvedType.node,
          `the props member "${name}" is not admitted: ${resolvedType.reason}`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    // A19-01: an authored parameter default must agree with the member type. The
    // value travels to the descriptor row when the sidecar declares no default,
    // so a mismatched literal would be refused by the shell at class creation.
    const parameterDefaultValue =
      parameterDefault === undefined ? undefined : staticDefaultValue(parameterDefault);
    if (parameterDefault !== undefined && parameterDefaultValue === undefined) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          sourceFile,
          parameterDefault,
          'a default value in the props parameter must be a static string, number or boolean ' +
            'literal; a computed default value is not carried by the generated props contract',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    if (parameterDefaultValue !== undefined && typeof parameterDefaultValue !== resolvedType.type) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          sourceFile,
          parameterDefault!,
          `the parameter default for "${name}" must be a ${resolvedType.type} literal to match ` +
            `the typed member, got ${typeof parameterDefaultValue}`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    if (parameterDefault !== undefined && resolvedType.kind !== 'primitive') {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          sourceFile,
          parameterDefault,
          `the parameter default for "${name}" is only carried by a primitive props member; ` +
            'a property-only non-primitive member takes its default from the sidecar table',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    members.push({
      name,
      kind: resolvedType.kind,
      type: resolvedType.type,
      node: member,
      ...(field.optional ? { optional: true as const } : {}),
      // Only the STRING carrier preserves a missing value at runtime
      // (`hasParameterDefault`); a number/boolean parameter default travels as
      // the row's declared value instead.
      ...(parameterDefault !== undefined && resolvedType.type === 'string'
        ? { parameterDefault: true as const }
        : {}),
      ...(parameterDefaultValue === undefined ? {} : { parameterDefaultValue }),
    });
  }
  if (destructuredPattern !== null) {
    // Every destructured member must name a typed member: a typo would lower to
    // `props.<unknown>` and silently read `undefined`.
    const memberNames = new Set(members.map((member) => member.name));
    for (const element of destructuredPattern.elements) {
      if (element.dotDotDotToken !== undefined) continue;
      const propName = propsBindingPropertyName(element);
      if (propName !== null && memberNames.has(propName)) continue;
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          sourceFile,
          element,
          `the destructured member "${propName ?? element.name.getText(sourceFile)}" is not a typed props member; the pattern may ` +
            'destructure only members the sidecar table also declares',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
  }
  return { kind: 'read', parameter, members };
}
