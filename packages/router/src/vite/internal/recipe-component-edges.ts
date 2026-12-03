import { readFile } from 'node:fs/promises';
import type { GeneratedComponentModuleAnalysis } from '@openelement/compiler';
import ts from 'typescript';
import { COMPILED_ENTRY_MARKER } from './package-component-module.ts';

/** A static named export through an ESM barrel, in the walk's real source graph. */
interface Reexport {
  readonly file: string;
  readonly specifier: string;
  readonly imported: string;
  readonly exported: string;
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
  const reexportsByFile = new Map<string, readonly Reexport[]>();
  const reexports = async (file: string): Promise<readonly Reexport[]> => {
    const known = reexportsByFile.get(file);
    if (known !== undefined) return known;
    let statements: Reexport[] = [];
    if ((resolved.get(file)?.size ?? 0) > 0) {
      try {
        const source = ts.createSourceFile(
          file,
          await readFile(file, 'utf8'),
          ts.ScriptTarget.Latest,
          true,
        );
        statements = namedReexports(source).map(({ specifier, imported, exported }) => ({
          file,
          specifier,
          imported,
          exported,
        }));
      } catch {
        // The graph walk has already reported unreadable source files.
      }
    }
    reexportsByFile.set(file, statements);
    return statements;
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
      const step = (await reexports(file)).find((candidate) => candidate.exported === name);
      if (step === undefined) break;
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

function namedReexports(source: ts.SourceFile): Array<{
  specifier: string;
  imported: string;
  exported: string;
  node: ts.ExportSpecifier;
}> {
  const entries = [];
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause)
    )
      continue;
    for (const node of statement.exportClause.elements) {
      if (node.isTypeOnly || !ts.isIdentifier(node.name)) continue;
      entries.push({
        specifier: statement.moduleSpecifier.text,
        imported: (node.propertyName ?? node.name).text,
        exported: node.name.text,
        node,
      });
    }
  }
  return entries;
}

/** Replace only compiler-owned JSX bindings in situ; keep the normal ESM dependency order. */
export function rewriteRecipeReexports(
  code: string,
  id: string,
  forwards: ReadonlyMap<string, RecipeForwardedExport> | undefined,
): { code: string; map: null } | null {
  if (forwards === undefined) return null;
  const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true);
  let emitted = code;
  for (const { specifier, imported, exported, node } of namedReexports(source).reverse()) {
    const row = forwards.get(exported);
    if (row === undefined || row.specifier !== specifier || row.imported !== imported) continue;
    emitted =
      emitted.slice(0, node.getStart(source)) +
      `${row.sourceEntry} as ${row.exportedEntry}` +
      emitted.slice(node.end);
  }
  return emitted === code ? null : { code: emitted, map: null };
}

/** Append compiler-only exports without shifting the authored mappings of the compiled prefix. */
export function appendRecipeReexports(
  code: string,
  forwards: ReadonlyMap<string, RecipeForwardedExport> | undefined,
): string {
  if (forwards === undefined) return code;
  const lines = [...forwards.values()].map(
    (row) =>
      `export { ${row.sourceEntry} as ${row.exportedEntry} } from ${JSON.stringify(row.specifier)};`,
  );
  return `${code}\n${lines.join('\n')}\n`;
}
