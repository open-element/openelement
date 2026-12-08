/**
 * `definePage(...)` source parsing for the build-only page facts (extracted
 * from page-classification.ts).
 *
 * The compiler semantic core reports the admitted server function page but not
 * the `definePage` argument's binding shape, so the route scan parses the
 * default export once, syntax-only: no execution, no type-checking, no
 * resolution. `buildPageModuleFacts` folds that parse (plus the `.mdx` rule)
 * into the recorded `PageModuleFacts`.
 */

import ts from 'typescript';
import type { PageArgument, PageModuleFacts } from './page-classification.ts';

/* ------------------------------------------------------------------------- *
 * Route-scan side: record the build-only facts.
 * ------------------------------------------------------------------------- */

/** The compiler semantic-core facts the route scan already computed. */
export interface PageModuleSourceFacts {
  readonly source: string;
  /**
   * The route module's ALREADY-PARSED TypeScript AST, when the scan owns a
   * pass-scoped parse (DUP-02). `readPageArgument` reads only the
   * `definePage(...)` argument; asking the pass for the AST keeps that read
   * from parsing the same route source a second time in one scan pass.
   */
  readonly sourceFile?: ts.SourceFile;
  /** The route's routes-dir-relative file path (POSIX). */
  readonly filePath: string;
  readonly definePage: boolean;
  readonly compiledElement: boolean;
  readonly functionPage: string | undefined;
}

/** Describe a `definePage` first argument for the diagnostic reasons. */
function describeExpression(node: ts.Expression): string {
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return 'an inline function';
  if (ts.isCallExpression(node)) return 'a call expression';
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    return 'a member expression';
  }
  if (ts.isConditionalExpression(node)) return 'a conditional expression';
  return 'a non-identifier expression';
}

/** Resolve one identifier to the module-local declaration or import that binds it. */
function resolvePageArgumentIdentifier(name: string, sourceFile: ts.SourceFile): PageArgument {
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return { kind: 'local', name, binding: 'function' };
    }
    if (ts.isClassDeclaration(statement) && statement.name?.text === name) {
      return { kind: 'local', name, binding: 'class' };
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
        const initializer = declaration.initializer;
        if (
          initializer !== undefined &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        ) {
          return { kind: 'local', name, binding: 'function' };
        }
        // An arbitrary initializer (class expression included) has no
        // statically known page shape: report it as a local non-function.
        return { kind: 'local', name, binding: 'class' };
      }
    }
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (statement.importClause?.name?.text === name) {
      return { kind: 'import', name, specifier: statement.moduleSpecifier.text };
    }
    if (bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) {
      if (bindings.name.text === name) {
        return { kind: 'import', name, specifier: statement.moduleSpecifier.text };
      }
      continue;
    }
    for (const element of bindings.elements) {
      if (element.name.text === name) {
        return { kind: 'import', name, specifier: statement.moduleSpecifier.text };
      }
    }
  }
  return { kind: 'unresolved', name };
}

/**
 * Read the `definePage(…)` first-argument shape out of one route module.
 *
 * Called only when the semantic core already answered `definePage: true`
 * (the page-definition binding authority stays the semantic core); this parse
 * adds the argument binding the `ModuleSemanticFacts` do not carry. It is a
 * bounded, syntax-only parse: no execution, no type-checking, no resolution.
 */
export function readPageArgument(
  source: string,
  filePath: string,
  parsed?: ts.SourceFile,
): PageArgument | undefined {
  const sourceFile =
    parsed ??
    ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  for (const statement of sourceFile.statements) {
    if (!ts.isExportAssignment(statement)) continue;
    if (!ts.isCallExpression(statement.expression)) return undefined;
    const argument = statement.expression.arguments[0];
    if (argument === undefined) return undefined;
    if (ts.isIdentifier(argument)) {
      return resolvePageArgumentIdentifier(argument.text, sourceFile);
    }
    return { kind: 'inline', expression: describeExpression(argument) };
  }
  return undefined;
}

/**
 * Build the build-only page facts for one scanned page route.
 *
 * `.mdx` routes short-circuit to a class page: the router's MDX lowering
 * emits a compiled `@element` class module, so there is no authored
 * `definePage` call to read.
 */
export function buildPageModuleFacts(facts: PageModuleSourceFacts): PageModuleFacts {
  const mdx = /\.mdx(?:[?#]|$)/.test(facts.filePath);
  if (mdx) {
    return {
      definePage: true,
      mdx: true,
      compiledElement: false,
      functionPage: undefined,
      pageArgument: undefined,
    };
  }
  return {
    definePage: facts.definePage,
    mdx: false,
    compiledElement: facts.compiledElement,
    functionPage: facts.functionPage,
    pageArgument: facts.definePage
      ? readPageArgument(facts.source, facts.filePath, facts.sourceFile)
      : undefined,
  };
}
