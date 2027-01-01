/** One canonical static-import binding reader for the semantic-core passes. */
import ts from 'typescript';

/** One local binding introduced by a static import declaration. */
export interface ImportBinding {
  readonly specifier: string;
  readonly imported: string;
  readonly form: 'named' | 'default' | 'namespace';
  readonly typeOnly: boolean;
}

/** Collect every local binding introduced by the module's static imports. */
export function collectImportBindings(sourceFile: ts.SourceFile): Map<string, ImportBinding> {
  const imports = new Map<string, ImportBinding>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (clause === undefined) continue;
    const clauseTypeOnly = clause.isTypeOnly === true;
    if (clause.name !== undefined) {
      imports.set(clause.name.text, {
        specifier,
        imported: 'default',
        form: 'default',
        typeOnly: clauseTypeOnly,
      });
    }
    const bindings = clause.namedBindings;
    if (bindings !== undefined && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        imports.set(element.name.text, {
          specifier,
          imported: element.propertyName?.text ?? element.name.text,
          form: 'named',
          typeOnly: clauseTypeOnly || element.isTypeOnly === true,
        });
      }
    } else if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
      imports.set(bindings.name.text, {
        specifier,
        imported: '*',
        form: 'namespace',
        typeOnly: clauseTypeOnly,
      });
    }
  }
  return imports;
}

/** A top-level import with no value bindings: `import './x'` or `import {} from './x'`. */
export function isSideEffectOnlyImport(statement: ts.ImportDeclaration): boolean {
  const clause = statement.importClause;
  return (
    clause === undefined ||
    (!clause.isTypeOnly &&
      clause.name === undefined &&
      clause.namedBindings !== undefined &&
      ts.isNamedImports(clause.namedBindings) &&
      clause.namedBindings.elements.length === 0)
  );
}
