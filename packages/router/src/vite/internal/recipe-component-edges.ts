import { readFile } from 'node:fs/promises';
import type { GeneratedComponentModuleAnalysis } from '@openelement/compiler';
import ts from 'typescript';
import { COMPILED_ENTRY_MARKER } from './package-component-module.ts';

/** A static export through an ESM barrel, in the walk's real source graph. */
interface Reexport {
  readonly file: string;
  readonly specifier: string;
  readonly imported: string;
  readonly exported: string;
  readonly star?: true;
  readonly assignment?: true;
  /** Local name of a value import used by a separate export declaration. */
  readonly local?: string;
}

interface RecipeOrigin {
  readonly file: string;
  readonly name: string;
  readonly entry: string;
  readonly children: boolean;
  readonly reexports: readonly Reexport[];
}

export interface RecipeComponentEdge {
  readonly importerFile: string;
  readonly targetFile: string;
  readonly specifier: string;
  readonly imported: string;
  readonly target: RecipeOrigin;
}

export interface RecipeForwardedExport extends Omit<Reexport, 'file'> {
  readonly sourceEntry: string;
  readonly exportedEntry: string;
  readonly children: boolean;
}

export async function collectRecipeComponentEdges(
  analyses: ReadonlyMap<string, GeneratedComponentModuleAnalysis>,
  resolved: ReadonlyMap<string, ReadonlyMap<string, string>>,
  staticSourceTarget: (file: string, specifier: string) => string | undefined,
  refuseQueriedPath: (file: string, specifier: string) => void,
): Promise<RecipeComponentEdge[]> {
  const sources = new Map<string, ts.SourceFile | null>();
  const readSource = async (
    file: string,
    includeTerminal = false,
  ): Promise<ts.SourceFile | null> => {
    const dependencies = resolved.get(file);
    if (dependencies === undefined || (!includeTerminal && dependencies.size === 0)) return null;
    const known = sources.get(file);
    if (known !== undefined) return known;
    let source: ts.SourceFile | null = null;
    try {
      source = ts.createSourceFile(
        file,
        await readFile(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
    } catch {
      // The graph walk has already reported unreadable source files.
    }
    sources.set(file, source);
    return source;
  };

  // Find the first explicit declaration that can supply this name through star
  // exports. A common declaration is a witness even when two arms reach it.
  // Undefined proves absence. Null means a competing or unobserved declaration
  // might supply the name, so another arm cannot be chosen over this one.
  const starDeclaration = async (
    target: string | undefined,
    name: string,
    ancestors: ReadonlySet<string>,
  ): Promise<string | null | undefined> => {
    const pending = [target];
    const visited = new Set<string>();
    let declaration: string | undefined;
    for (const file of pending) {
      if (file === undefined) return null;
      if (visited.has(file) || ancestors.has(JSON.stringify([file, name]))) continue;
      visited.add(file);
      const source = await readSource(file, true);
      if (source === null || !isStaticEsm(source)) return null;
      if (hasExplicitExport(source, name)) {
        if (declaration !== undefined && declaration !== file) return null;
        declaration = file;
        continue;
      }
      for (const { specifier } of starReexports(source)) {
        pending.push(staticSourceTarget(file, specifier));
      }
    }
    return declaration;
  };

  const uniqueStar = async (
    importer: string,
    stars: ReturnType<typeof starReexports>,
    name: string,
    ancestors: ReadonlySet<string>,
  ) => {
    let candidate: (typeof stars)[number] | undefined;
    let declaration: string | null | undefined;
    for (const star of stars) {
      const file = staticSourceTarget(importer, star.specifier);
      const witness = await starDeclaration(file, name, ancestors);
      if (witness === undefined) continue;
      if (candidate !== undefined) {
        if (witness === null || witness !== declaration) return undefined;
        continue;
      }
      candidate = star;
      declaration = witness;
    }
    return candidate;
  };

  const originFor = async (file: string, name: string, queried: boolean) => {
    const path: Reexport[] = [];
    const visited = new Set<string>();
    let requireStaticTargets = false;
    while (!visited.has(JSON.stringify([file, name]))) {
      visited.add(JSON.stringify([file, name]));
      const analysis = analyses.get(file);
      if (analysis?.components.includes(name)) {
        return {
          file,
          name,
          entry: COMPILED_ENTRY_MARKER + name,
          reexports: path,
          children: analysis.children.includes(name),
        };
      }
      const source = await readSource(file);
      if (source === null) break;
      const explicit = explicitReexports(source).find((candidate) => candidate.exported === name);
      let step: Reexport;
      if (explicit !== undefined) {
        const { specifier, imported, local, node } = explicit;
        step = {
          file,
          specifier,
          imported,
          exported: name,
          ...(local === undefined ? {} : { local }),
          ...(ts.isExportAssignment(node) ? { assignment: true } : {}),
        };
      } else {
        // ESM never forwards default through a star. Local exports take precedence.
        if (name === 'default' || hasExplicitExport(source, name)) break;
        const stars = starReexports(source);
        if (queried && stars.length > 1) return 'queried' as const;
        requireStaticTargets ||= stars.length > 1;
        const star = stars.length > 1 ? await uniqueStar(file, stars, name, visited) : stars[0];
        if (star === undefined) break;
        step = { file, specifier: star.specifier, imported: name, exported: name, star: true };
      }
      const staticTarget = staticSourceTarget(file, step.specifier);
      const targetFile = staticTarget ?? resolved.get(file)?.get(step.specifier);
      if (targetFile === undefined) break;
      if (requireStaticTargets && staticTarget === undefined) return 'queried' as const;
      queried ||= staticTarget === undefined;
      path.push(step);
      file = targetFile;
      name = step.imported;
    }
    return null;
  };

  const edges: RecipeComponentEdge[] = [];
  for (const [file, analysis] of analyses) {
    const seen = new Set<string>();
    for (const ref of analysis.imports) {
      if (ref.form === 'namespace') continue;
      const importedFile = resolved.get(file)?.get(ref.specifier);
      if (importedFile === undefined) continue;
      const key = JSON.stringify([ref.specifier, ref.imported]);
      if (seen.has(key)) continue;
      seen.add(key);
      const queried = staticSourceTarget(file, ref.specifier) === undefined;
      const target = await originFor(importedFile, ref.imported, queried);
      if (target === 'queried') {
        refuseQueriedPath(file, ref.specifier);
        continue;
      }
      if (target === null || target.file === file) continue;
      edges.push({
        importerFile: file,
        targetFile: target.file,
        target,
        specifier: ref.specifier,
        imported: ref.imported,
      });
    }
  }
  const localExports = new Map<string, Map<string, boolean>>();
  for (const { target } of edges) {
    for (const { file, local, assignment } of target.reexports) {
      if (local === undefined) continue;
      const locals = localExports.get(file) ?? new Map<string, boolean>();
      locals.set(local, assignment === true || locals.get(local) === true);
      localExports.set(file, locals);
    }
  }
  for (const [file, locals] of localExports) {
    const source = await readSource(file);
    if (source !== null) assertRecipeOnlyUses(source, locals);
  }
  return edges;
}

export function forwardedRecipeExports(
  edges: readonly RecipeComponentEdge[],
): Map<string, Map<string, RecipeForwardedExport>> {
  const modules = new Map<string, Map<string, RecipeForwardedExport>>();
  for (const { target } of edges) {
    let sourceEntry = target.entry;
    for (const hop of [...target.reexports].reverse()) {
      const { file, ...names } = hop;
      const entries = modules.get(file) ?? new Map<string, RecipeForwardedExport>();
      const exportedEntry = `__oe_forwarded_${hop.exported}`;
      entries.set(hop.exported, {
        ...names,
        sourceEntry,
        exportedEntry,
        children: target.children,
      });
      modules.set(file, entries);
      sourceEntry = exportedEntry;
    }
  }
  return modules;
}

interface LocalValueImport {
  readonly specifier: string;
  readonly imported: string;
  readonly node: ts.ImportSpecifier | ts.Identifier;
}

/** A local export can forward a named or default ESM value import. */
function localValueImports(source: ts.SourceFile): Map<string, LocalValueImport | null> {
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

/** A private recipe entry cannot stand in for the author's function value. */
function assertRecipeOnlyUses(source: ts.SourceFile, locals: ReadonlyMap<string, boolean>): void {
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
  if (candidates.size === 0) return;
  const options = { noLib: true, noResolve: true, allowJs: true };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (file) => (file === source.fileName ? source : undefined);
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker();
  const imports = localValueImports(source);
  // Keep the first diagnostic in forwarded binding order, then source order.
  for (const local of locals.keys()) {
    const uses = candidates.get(local);
    const imported = imports.get(local)?.node;
    if (uses === undefined || imported === undefined) continue;
    const binding = checker.getSymbolAtLocation(
      ts.isImportSpecifier(imported) ? imported.name : imported,
    );
    if (binding === undefined) continue;
    for (const use of uses) {
      const symbol = ts.isShorthandPropertyAssignment(use.parent)
        ? checker.getShorthandAssignmentValueSymbol(use.parent)
        : checker.getSymbolAtLocation(use);
      if (symbol !== binding) continue;
      const { line, character } = source.getLineAndCharacterOfPosition(use.getStart(source));
      throw new Error(
        `${source.fileName}:${line + 1}:${character + 1} - OEIR_LEAF_UNSUPPORTED_COMPONENT: ` +
          `forwarded component '${local}' can be used in JSX or re-exported, but cannot be read as a JavaScript value`,
      );
    }
  }
}

function explicitReexports(source: ts.SourceFile): Array<{
  specifier: string;
  imported: string;
  exported: string;
  local?: string;
  node: ts.ExportSpecifier | ts.ExportAssignment;
}> {
  const entries = [];
  const imports = localValueImports(source);
  const addLocal = (
    local: string,
    exported: string,
    node: ts.ExportSpecifier | ts.ExportAssignment,
  ) => {
    const imported = imports.get(local);
    if (imported === null || imported === undefined) return;
    entries.push({
      specifier: imported.specifier,
      imported: imported.imported,
      exported,
      local,
      node,
    });
  };
  for (const statement of source.statements) {
    if (
      ts.isExportAssignment(statement) &&
      !statement.isExportEquals &&
      ts.isIdentifier(statement.expression)
    ) {
      addLocal(statement.expression.text, 'default', statement);
      continue;
    }
    if (
      !ts.isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause)
    )
      continue;
    for (const node of statement.exportClause.elements) {
      if (node.isTypeOnly || !ts.isIdentifier(node.name)) continue;
      const name = node.propertyName ?? node.name;
      if (
        statement.moduleSpecifier !== undefined &&
        ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        entries.push({
          specifier: statement.moduleSpecifier.text,
          imported: name.text,
          exported: node.name.text,
          node,
        });
      } else if (statement.moduleSpecifier === undefined && ts.isIdentifier(name)) {
        addLocal(name.text, node.name.text, node);
      }
    }
  }
  return entries;
}

function starReexports(source: ts.SourceFile): Array<{ specifier: string; end: number }> {
  const stars = [];
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.exportClause === undefined &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      stars.push({ specifier: statement.moduleSpecifier.text, end: statement.end });
    }
  }
  return stars;
}

function bindingIncludes(binding: ts.BindingName, name: string): boolean {
  return ts.isIdentifier(binding)
    ? binding.text === name
    : binding.elements.some(
        (element) => ts.isBindingElement(element) && bindingIncludes(element.name, name),
      );
}

function hasExplicitExport(source: ts.SourceFile, name: string): boolean {
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.exportClause !== undefined
    ) {
      const clause = statement.exportClause;
      if (ts.isNamespaceExport(clause) && clause.name.text === name) return true;
      if (
        ts.isNamedExports(clause) &&
        clause.elements.some((element) => !element.isTypeOnly && element.name.text === name)
      )
        return true;
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    if (!modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) {
      if (name === 'default') return true;
      continue;
    }
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some((declaration) =>
        bindingIncludes(declaration.name, name),
      )
    )
      return true;
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement) ||
        ts.isModuleDeclaration(statement) ||
        ts.isImportEqualsDeclaration(statement)) &&
      statement.name?.text === name
    )
      return true;
  }
  return false;
}

/** Only statically read ESM can prove the absence of a value export. */
function isStaticEsm(source: ts.SourceFile): boolean {
  const { parseDiagnostics } = source as ts.SourceFile & {
    readonly parseDiagnostics?: readonly ts.Diagnostic[];
  };
  if (
    !/\.(?:[jt]sx?|m[jt]s)$/.test(source.fileName) ||
    parseDiagnostics?.length !== 0 ||
    !ts.isExternalModule(source)
  )
    return false;

  const mayUseCommonJs = (node: ts.Node): boolean =>
    (ts.isExportAssignment(node) && node.isExportEquals === true) ||
    ts.isExternalModuleReference(node) ||
    (ts.isIdentifier(node) && /^(?:module|exports|require)$/.test(node.text)) ||
    ts.forEachChild(node, mayUseCommonJs) === true;
  return !mayUseCommonJs(source);
}

function forwardStatement(row: RecipeForwardedExport): string {
  if (row.assignment) {
    const source = `${row.exportedEntry}_source`;
    return `import { ${row.sourceEntry} as ${source} } from ${JSON.stringify(row.specifier)}; export const ${row.exportedEntry} = ${source};`;
  }
  return `export { ${row.sourceEntry} as ${row.exportedEntry} } from ${JSON.stringify(row.specifier)};`;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function renameLocalImports(source: ts.SourceFile, rows: Iterable<RecipeForwardedExport>): Edit[] {
  const imports = localValueImports(source);
  const edits: Edit[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const local = row.local;
    if (local === undefined || seen.has(local)) continue;
    const found = imports.get(local);
    if (found?.specifier !== row.specifier || found.imported !== row.imported) continue;
    seen.add(local);
    const node = found.node;
    const start = node.getStart(source);
    const binding = `${row.sourceEntry} as ${local}`;
    if (ts.isImportSpecifier(node)) {
      const originalLines = source.text.slice(start, node.end).match(/\r?\n/g) ?? [];
      edits.push({ start, end: node.end, text: `${binding}${originalLines.join('')}` });
    } else if (ts.isImportClause(node.parent)) {
      const clause = node.parent;
      const named = clause.namedBindings;
      if (named === undefined) {
        edits.push({ start, end: node.end, text: `{ ${binding} }` });
      } else if (ts.isNamedImports(named)) {
        const comma = clause
          .getChildren(source)
          .find((child) => child.kind === ts.SyntaxKind.CommaToken);
        if (comma === undefined) continue;
        const afterBrace = named.getStart(source) + 1;
        edits.push(
          { start, end: node.end, text: '' },
          { start: comma.getStart(source), end: comma.end, text: '' },
          { start: afterBrace, end: afterBrace, text: ` ${binding},` },
        );
      }
    }
  }
  return edits;
}

function applyForwardEdits(code: string, edits: Edit[]): string {
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
    code = code.slice(0, start) + text + code.slice(end);
  }
  return code;
}

/** Keep normal ESM dependency order and untouched exports around a compiled recipe. */
export function rewriteRecipeReexports(
  code: string,
  id: string,
  forwards: ReadonlyMap<string, RecipeForwardedExport> | undefined,
): { code: string; map: null } | null {
  if (forwards === undefined) return null;
  const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true);
  const edits: Edit[] = [];
  const localRows: RecipeForwardedExport[] = [];
  for (const { specifier, imported, exported, local, node } of explicitReexports(source)) {
    const row = forwards.get(exported);
    if (
      row === undefined ||
      row.star ||
      (row.assignment === true) !== ts.isExportAssignment(node) ||
      row.specifier !== specifier ||
      row.imported !== imported ||
      row.local !== local
    )
      continue;
    if (local !== undefined) localRows.push(row);
    if (ts.isExportAssignment(node)) {
      // Keep the evaluation at its authored statement and preserve surrounding trivia.
      const keyword = node
        .getChildren(source)
        .find((child) => child.kind === ts.SyntaxKind.DefaultKeyword);
      if (keyword !== undefined)
        edits.push({
          start: keyword.getStart(source),
          end: keyword.end,
          text: `const ${row.exportedEntry} =`,
        });
      continue;
    }
    const start = node.getStart(source);
    const originalLines = code.slice(start, node.end).match(/\r?\n/g) ?? [];
    edits.push({
      start,
      end: node.end,
      text: `${local ?? row.sourceEntry} as ${row.exportedEntry}${originalLines.join('')}`,
    });
  }
  const forwardedStarSpecifiers = new Set<string>();
  for (const { specifier, end } of starReexports(source)) {
    if (forwardedStarSpecifiers.has(specifier)) continue;
    forwardedStarSpecifiers.add(specifier);
    const statements = [...forwards.values()]
      .filter((row) => row.star && row.specifier === specifier)
      .map(forwardStatement);
    if (statements.length > 0) edits.push({ start: end, end, text: `; ${statements.join(' ')}` });
  }
  if (edits.length === 0) return null;
  if (localRows.length > 0) edits.push(...renameLocalImports(source, localRows));
  return { code: applyForwardEdits(code, edits), map: null };
}

/** Append compiler-only exports without shifting the authored mappings of the compiled prefix. */
export function appendRecipeReexports(
  code: string,
  forwards: ReadonlyMap<string, RecipeForwardedExport> | undefined,
): string {
  if (forwards === undefined) return code;
  const rows = [...forwards.values()];
  if (rows.some((row) => row.local !== undefined)) {
    const source = ts.createSourceFile('compiled-recipe.ts', code, ts.ScriptTarget.Latest, true);
    code = applyForwardEdits(code, renameLocalImports(source, rows));
  }
  return `${code}\n${rows.map(forwardStatement).join('\n')}\n`;
}
