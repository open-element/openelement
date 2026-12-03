/**
 * Authored-AST syntax readers and diagnostic builders shared by the
 * generated-element site readers.
 *
 * Split from `generated-element/site.ts` (Alpha18 L1). Every reader in this
 * lane reports against the authored source, so the span/diagnostic constructors
 * and the small syntax facts (modifier test, static property name, static style
 * specifiers, the island-policy statement) live once here instead of once per
 * reader module.
 */

import ts from 'typescript';
import {
  hasIslandPolicyStatement as locateIslandPolicyStatement,
  islandPolicyObjectLiteral as locateIslandPolicyObjectLiteral,
} from '../../semantic-core/island-policy-statement.ts';
import { type SourceSpan } from '../../semantic-core/scope-resolution.ts';
import type { IrDiagnostic } from '../types.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from './contract.ts';

export function spanOf(sourceFile: ts.SourceFile, node: ts.Node): SourceSpan {
  const start = node.getStart(sourceFile);
  const end = node.getEnd();
  const position = sourceFile.getLineAndCharacterOfPosition(start);
  return {
    file: sourceFile.fileName,
    start,
    end,
    line: position.line + 1,
    column: position.character + 1,
  };
}

export function diagnosticAt(
  sourceFile: ts.SourceFile,
  node: ts.Node | null,
  code: string,
  message: string,
): IrDiagnostic {
  const span =
    node === null
      ? {
          file: sourceFile.fileName,
          start: 0,
          end: 0,
          line: 1,
          column: 1,
        }
      : spanOf(sourceFile, node);
  return { severity: 'error', code, message, span, origin: 'module' };
}

export function tagDiagnostic(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  message: string,
): IrDiagnostic {
  return diagnosticAt(sourceFile, node, GENERATED_ELEMENT_DIAGNOSTIC.TAG_INVALID, message);
}

export function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind);
}

/**
 * The island policy statement locator lives in `semantic-core/island-policy-statement.ts`
 * — ONE definition shared with the module-semantics fact
 * `hasGeneratedElementSidecar`, so the two readers cannot disagree about which
 * statement is the policy. Re-exported through explicit forwarding bindings (not
 * `export { ... } from`) because the bundler's re-export handling of a name this
 * module ALSO imports left the inner call site unbound.
 */
export const hasIslandPolicyStatement = (sourceFile: ts.SourceFile): boolean =>
  locateIslandPolicyStatement(sourceFile);

export const islandPolicyObjectLiteral = locateIslandPolicyObjectLiteral;

/**
 * The static string entries of a `styles` initializer. A non-array initializer
 * or a non-literal element contributes nothing here: the router scan refuses
 * that shape with its own coded diagnostic, so this reader never becomes a
 * second validator and never invents a specifier.
 */
export function staticStyleSpecifiers(initializer: ts.Expression): readonly string[] {
  if (!ts.isArrayLiteralExpression(initializer)) return [];
  const specifiers: string[] = [];
  for (const element of initializer.elements) {
    if (ts.isStringLiteralLike(element)) specifiers.push(element.text);
  }
  return specifiers;
}

/** The static property name of a key/value pair, or null when unreadable. */
export function staticPropertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) && name.text.length > 0) return name.text;
  return null;
}

export function rootDiagnostic(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  message: string,
): IrDiagnostic {
  return diagnosticAt(sourceFile, node, GENERATED_ELEMENT_DIAGNOSTIC.ROOT_INVALID, message);
}

export function delegatesFocusDiagnostic(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  message: string,
): IrDiagnostic {
  return diagnosticAt(
    sourceFile,
    node,
    GENERATED_ELEMENT_DIAGNOSTIC.DELEGATES_FOCUS_INVALID,
    message,
  );
}

export function propertyDiagnostic(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  message: string,
  code: string = GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_INVALID,
): IrDiagnostic {
  return diagnosticAt(sourceFile, node, code, message);
}
