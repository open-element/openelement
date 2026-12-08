/**
 * recipe-forwarded-value.ts — the ONE symbol-identity oracle for a forwarded
 * local component import.
 *
 * A barrel may forward a component it imported (`import { Child as Local } …
 * export { Local as Public }`). The compiled recipe lane substitutes the
 * authored binding with a generated entry, so the authored value may be used
 * as a JSX tag or re-exported, but must never be READ as a JavaScript value:
 * the read would observe the wrong identity. Proving "this identifier use is
 * the import binding, not a shadowed local of the same name" needs TypeScript's
 * binder, so the recipe-edges scan used to build a single-file `ts.Program` +
 * checker for EVERY barrel it forwarded through (DUP-04).
 *
 * This module owns that check once per scan:
 *
 * - {@link localValueImports} is the one reader of the authored value-import
 *   bindings (named and default imports; a duplicated local in one module is
 *   `null`, so no binding can be proven);
 * - ONE Program covers every barrel source the scan forwards through. The
 *   compiler host serves exactly those already-parsed sources — `noLib` and
 *   `noResolve` mean no filesystem, no module resolution, and no type work:
 *   the only question asked is "does this use resolve to that import symbol?".
 *   The Program is created lazily, so a scan whose barrels hold no candidate
 *   value use never builds one;
 * - {@link RecipeForwardedValueChecker.assertOnlyJsxOrReexport} keeps the
 *   authored diagnostic order (forwarded binding order, then source order) and
 *   the exact `file:line:col - OEIR_LEAF_UNSUPPORTED_COMPONENT` message the
 *   per-file checker produced.
 */

import ts from 'typescript';

interface LocalValueImport {
  readonly specifier: string;
  readonly imported: string;
  readonly node: ts.ImportSpecifier | ts.Identifier;
}

/** The value imports a source's local exports can forward, by local name. */
export function localValueImports(source: ts.SourceFile): Map<string, LocalValueImport | null> {
  const imports = new Map<string, LocalValueImport | null>();
  const remember = (local: string, entry: LocalValueImport): void => {
    imports.set(local, imports.has(local) ? null : entry);
  };
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const clause = statement.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    const specifier = statement.moduleSpecifier.text;
    const bindings = clause.namedBindings;
    if (bindings !== undefined && !ts.isNamedImports(bindings)) continue;
    if (clause.name !== undefined) {
      remember(clause.name.text, { specifier, imported: 'default', node: clause.name });
    }
    for (const node of bindings?.elements ?? []) {
      if (node.isTypeOnly) continue;
      remember(node.name.text, {
        specifier,
        imported: (node.propertyName ?? node.name).text,
        node,
      });
    }
  }
  return imports;
}

/** The check one scan owns: `assertOnlyJsxOrReexport` per forwarded barrel. */
export interface RecipeForwardedValueChecker {
  /**
   * Throw the authored diagnostic when `locals` is read as a JavaScript value
   * in `source`. JSX tag references, re-export declarations and a forwarded
   * `export default Local` assignment are the only allowed uses; a use that
   * resolves to a shadowing local is not the forwarded value and is ignored.
   */
  assertOnlyJsxOrReexport(source: ts.SourceFile, locals: ReadonlyMap<string, boolean>): void;
}

const CHECK_OPTIONS: ts.CompilerOptions = { noLib: true, noResolve: true, allowJs: true };

/**
 * Candidate value uses of the forwarded locals in one source: identifiers that
 * are neither a JSX tag name nor the forwarded `export default Local`
 * assignment. Symbol identity is decided later, by the shared checker.
 */
function forwardedValueUses(
  source: ts.SourceFile,
  locals: ReadonlyMap<string, boolean>,
): Map<string, ts.Identifier[]> {
  const candidates = new Map<string, ts.Identifier[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isIdentifier(node) && locals.has(node.text)) {
      const parent = node.parent;
      const isTag =
        (ts.isJsxOpeningLikeElement(parent) || ts.isJsxClosingElement(parent)) &&
        parent.tagName === node;
      const isForwardedAssignment =
        locals.get(node.text) && ts.isExportAssignment(parent) && !parent.isExportEquals;
      if (!isTag && !isForwardedAssignment) {
        const uses = candidates.get(node.text) ?? [];
        uses.push(node);
        candidates.set(node.text, uses);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return candidates;
}

/**
 * Create the ONE forwarded-value checker for a scan.
 *
 * `sources` are the barrel modules the scan will assert, already parsed by the
 * scan's own pass (DUP-02); the checker serves exactly those SourceFiles to a
 * single lazy Program. Symbol identity never crosses a module boundary, so the
 * multi-file Program answers each source exactly like the retired per-file
 * Program did — proven against that oracle by
 * `packages/router/__tests__/recipe-forwarded-value.test.ts`.
 */
export function createRecipeForwardedValueChecker(
  sources: Iterable<ts.SourceFile>,
): RecipeForwardedValueChecker {
  const byFileName = new Map<string, ts.SourceFile>();
  for (const source of sources) byFileName.set(source.fileName, source);
  let checker: ts.TypeChecker | undefined;
  const typeChecker = (): ts.TypeChecker => {
    if (checker !== undefined) return checker;
    const options = CHECK_OPTIONS;
    const host = ts.createCompilerHost(options);
    host.getSourceFile = (fileName) => byFileName.get(fileName);
    checker = ts.createProgram([...byFileName.keys()], options, host).getTypeChecker();
    return checker;
  };
  return {
    assertOnlyJsxOrReexport(source, locals) {
      const candidates = forwardedValueUses(source, locals);
      if (candidates.size === 0) return;
      const symbols = typeChecker();
      const imports = localValueImports(source);
      // Keep the first diagnostic in forwarded binding order, then source order.
      for (const local of locals.keys()) {
        const uses = candidates.get(local);
        const imported = imports.get(local)?.node;
        if (uses === undefined || imported === undefined) continue;
        const binding = symbols.getSymbolAtLocation(
          ts.isImportSpecifier(imported) ? imported.name : imported,
        );
        if (binding === undefined) continue;
        for (const use of uses) {
          const symbol = ts.isShorthandPropertyAssignment(use.parent)
            ? symbols.getShorthandAssignmentValueSymbol(use.parent)
            : symbols.getSymbolAtLocation(use);
          if (symbol !== binding) continue;
          const { line, character } = source.getLineAndCharacterOfPosition(use.getStart(source));
          throw new Error(
            `${source.fileName}:${line + 1}:${character + 1} - OEIR_LEAF_UNSUPPORTED_COMPONENT: ` +
              `forwarded component '${local}' can be used in JSX or re-exported, but cannot be read as a JavaScript value`,
          );
        }
      }
    },
  };
}
