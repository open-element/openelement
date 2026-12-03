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
): Promise<RecipeComponentEdge[]> {
  const sources = new Map<string, ts.SourceFile | null>();
  const readSource = async (file: string): Promise<ts.SourceFile | null> => {
    const known = sources.get(file);
    if (known !== undefined) return known;
    let source: ts.SourceFile | null = null;
    if ((resolved.get(file)?.size ?? 0) > 0) {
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
    }
    sources.set(file, source);
    return source;
  };

  const originFor = async (file: string, name: string): Promise<RecipeOrigin | null> => {
    const path: Reexport[] = [];
    const visited = new Set<string>();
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
      const explicit = namedReexports(source).find((candidate) => candidate.exported === name);
      let step: Reexport;
      if (explicit !== undefined) {
        const { specifier, imported, local } = explicit;
        step = {
          file,
          specifier,
          imported,
          exported: name,
          ...(local === undefined ? {} : { local }),
        };
      } else {
        // ESM never forwards default through a star. A local export takes
        // precedence; multiple stars require an ambiguity-aware resolution.
        if (name === 'default' || hasExplicitExport(source, name)) break;
        const stars = starReexports(source);
        if (stars.length !== 1) break;
        step = { file, specifier: stars[0]!.specifier, imported: name, exported: name, star: true };
      }
      const targetFile = resolved.get(file)?.get(step.specifier);
      if (targetFile === undefined) break;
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
      const target = await originFor(importedFile, ref.imported);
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

interface NamedValueImport {
  readonly specifier: string;
  readonly imported: string;
  readonly node: ts.ImportSpecifier;
}

/** A local export can forward only a value binding from a named ESM import. */
function namedValueImports(source: ts.SourceFile): Map<string, NamedValueImport | null> {
  const imports = new Map<string, NamedValueImport | null>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const clause = statement.importClause;
    if (
      clause === undefined ||
      clause.isTypeOnly ||
      clause.namedBindings === undefined ||
      !ts.isNamedImports(clause.namedBindings)
    )
      continue;
    for (const node of clause.namedBindings.elements) {
      if (node.isTypeOnly) continue;
      imports.set(
        node.name.text,
        imports.has(node.name.text)
          ? null
          : {
              specifier: statement.moduleSpecifier.text,
              imported: (node.propertyName ?? node.name).text,
              node,
            },
      );
    }
  }
  return imports;
}

function namedReexports(source: ts.SourceFile): Array<{
  specifier: string;
  imported: string;
  exported: string;
  local?: string;
  node: ts.ExportSpecifier;
}> {
  const entries = [];
  const imports = namedValueImports(source);
  for (const statement of source.statements) {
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
        const imported = imports.get(name.text);
        if (imported === null || imported === undefined) continue;
        entries.push({
          specifier: imported.specifier,
          imported: imported.imported,
          exported: node.name.text,
          local: name.text,
          node,
        });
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
    if (
      !ts.canHaveModifiers(statement) ||
      !ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue;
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
        ts.isEnumDeclaration(statement)) &&
      statement.name?.text === name
    )
      return true;
  }
  return false;
}

function forwardStatement(row: RecipeForwardedExport): string {
  return `export { ${row.sourceEntry} as ${row.exportedEntry} } from ${JSON.stringify(row.specifier)};`;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function renameLocalImports(source: ts.SourceFile, rows: Iterable<RecipeForwardedExport>): Edit[] {
  const imports = namedValueImports(source);
  const edits: Edit[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const local = row.local;
    if (local === undefined || seen.has(local)) continue;
    const found = imports.get(local);
    if (found?.specifier !== row.specifier || found.imported !== row.imported) continue;
    seen.add(local);
    const start = found.node.getStart(source);
    const originalLines = source.text.slice(start, found.node.end).match(/\r?\n/g) ?? [];
    edits.push({
      start,
      end: found.node.end,
      text: `${row.sourceEntry} as ${local}${originalLines.join('')}`,
    });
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
  for (const { specifier, imported, exported, local, node } of namedReexports(source)) {
    const row = forwards.get(exported);
    if (
      row === undefined ||
      row.star ||
      row.specifier !== specifier ||
      row.imported !== imported ||
      row.local !== local
    )
      continue;
    if (local !== undefined) localRows.push(row);
    const start = node.getStart(source);
    const originalLines = code.slice(start, node.end).match(/\r?\n/g) ?? [];
    edits.push({
      start,
      end: node.end,
      text: `${local ?? row.sourceEntry} as ${row.exportedEntry}${originalLines.join('')}`,
    });
  }
  for (const { specifier, end } of starReexports(source)) {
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
