/**
 * The island/component policy sidecar locator — ONE definition for every reader.
 *
 * A generated element declares its platform facts in the pure-object sidecar
 * statement `export const openElement = { ... }` (optional TypeScript
 * identity wrappers included). Call-shaped policy helpers are not admitted.
 *
 * Two independent readers need this shape: the generated-element lane (which
 * validates and reads the config) and the module-semantics fact
 * `hasGeneratedElementSidecar` (which lets the router's auto-admission
 * derivation recognize a generated component module). Duplicating the locator
 * would let them disagree about WHICH statement is the policy — the drift class
 * P6/P8 forbid — so it lives here and both import it.
 *
 * Binding provenance (which local name a host's descriptor binds) is NOT
 * decided here: the host's admission has already answered that question before
 * either reader runs. This is the statement SHAPE only.
 */
import ts from 'typescript';
import { unwrapExpression } from './scope-resolution-contract.ts';

/** The exported name the sidecar statement must bind. */
const SIDECAR_NAME = 'openElement';

/** The located shape of one module's island/component policy sidecar. */
export interface IslandPolicyStatement {
  readonly statement: ts.VariableStatement;
  readonly declaration: ts.VariableDeclaration;
  readonly object: ts.ObjectLiteralExpression;
}

/**
 * Locate the sidecar statement, or `null` when the module has none. Exactly
 * one `export const openElement = { ... }` statement is
 * recognized: extra modifiers, a multi-declaration list, a non-identifier
 * name, a non-const declaration or a non-object initializer all mean "not the
 * sidecar". Direct const objects (with optional parentheses or erased
 * TypeScript wrappers) are admitted; call-shaped initializers are not.
 */
export function findIslandPolicyStatement(sourceFile: ts.SourceFile): IslandPolicyStatement | null {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const modifiers = ts.getModifiers(statement) ?? [];
    if (modifiers.length !== 1 || modifiers[0]!.kind !== ts.SyntaxKind.ExportKeyword) continue;
    const declarations = statement.declarationList.declarations;
    if (declarations.length !== 1) continue;
    const declaration = declarations[0]!;
    if (!ts.isIdentifier(declaration.name) || declaration.name.text !== SIDECAR_NAME) continue;
    if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    const initializer = declaration.initializer;
    if (initializer === undefined) continue;
    const object = unwrapExpression(initializer);
    if (ts.isObjectLiteralExpression(object)) return { statement, declaration, object };
  }
  return null;
}

/**
 * Locate the sidecar's config object literal, or `null` when the module has
 * none. Delegates to {@link findIslandPolicyStatement} so every reader agrees
 * on which statement is the policy.
 */
export function islandPolicyObjectLiteral(
  sourceFile: ts.SourceFile,
): ts.ObjectLiteralExpression | null {
  return findIslandPolicyStatement(sourceFile)?.object ?? null;
}

/** Whether the module carries the sidecar statement at all. */
export function hasIslandPolicyStatement(sourceFile: ts.SourceFile): boolean {
  return islandPolicyObjectLiteral(sourceFile) !== null;
}
