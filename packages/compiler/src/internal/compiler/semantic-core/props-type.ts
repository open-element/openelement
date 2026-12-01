/**
 * Prove a props annotation's member list from the module's own syntax.
 *
 * Split from `generated-element/site.ts` (served size) and shared with the
 * function frontend: the generated-element props gate cross-checks the sidecar
 * table against these members, and the JSX-spread expansion (A18-06 / #1820)
 * reads its statically determinable key set from the same proof. No ts.Program,
 * no type checker — the proof is local and fail-closed.
 */

import ts from 'typescript';

/** Why a props annotation could not be resolved, with the offending node. */
export type PropsTypeResolution =
  | { readonly members: readonly ts.TypeElement[] }
  | { readonly reason: string; readonly node?: ts.Node };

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

/**
 * Resolve a props annotation to its member list without a type checker.
 *
 * Two local, statically provable shapes are admitted: an inline object type
 * literal, and a same-module non-generic `type`/`interface` alias of one
 * (an interface with heritage clauses is refused because its member list is
 * not provable from this file). An imported, generic, union or otherwise
 * computed type refuses: the generated props record cannot be cross-checked
 * against a declaration this module does not own.
 *
 * Two author-reachable shapes that a naive first-match walk gets wrong are
 * refused here, not guessed:
 *
 * - a cyclic alias chain (`type A = A`, `type A = B; type B = A`, longer
 *   cycles). The visited-name set turns the walk into a finite proof and the
 *   cycle refuses with `PROPS_TYPE_UNSUPPORTED` instead of overflowing the
 *   compiler stack (B1);
 * - a props name with more than one same-module declaration (TypeScript
 *   declaration merging). Reading only the first declaration would either
 *   refuse a legal merged interface or silently emit rows for half of it, so
 *   the merged shape is refused as unprovable (D1).
 */
export function resolvePropsTypeMembers(
  sourceFile: ts.SourceFile,
  typeNode: ts.TypeNode,
  visited: ReadonlySet<string> = new Set(),
): PropsTypeResolution {
  if (ts.isParenthesizedTypeNode(typeNode)) {
    return resolvePropsTypeMembers(sourceFile, typeNode.type, visited);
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
  const name = typeNode.typeName.text;
  if (visited.has(name)) {
    return {
      reason:
        `the props type "${name}" is cyclic/self-referential; the lane cannot prove a ` +
        'member list from it — declare the members inline or in an acyclic local alias',
      node: typeNode,
    };
  }
  const declarations = propsTypeDeclarations(sourceFile, name);
  if (declarations.length === 0) {
    return {
      reason:
        `the props type "${name}" is not declared in this module; the generated element lane ` +
        'admits an inline object type literal or a local type/interface alias',
      node: typeNode,
    };
  }
  if (declarations.length > 1) {
    return {
      reason:
        `the props type "${name}" is declared more than once in this module (merged ` +
        'declarations are not admitted); declare one interface or type alias so its member ' +
        'list is provable',
      node: declarations[1]!.name,
    };
  }
  const nextVisited = new Set(visited);
  nextVisited.add(name);
  const declaration = declarations[0]!;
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
  return resolvePropsTypeMembers(sourceFile, declaration.type, nextVisited);
}
