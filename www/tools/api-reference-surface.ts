/**
 * The API-reference surface enumerator: it turns each public package entry
 * into the documented export records the reference renders, by reading the
 * TypeScript program the entry participates in.
 *
 * Split out of `generate-api-reference.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim. The record
 * shapes (`OptionRecord`/`ExportRecord`/..., including this module's own
 * `ApiReferenceBuild`) are the generator's data model; `enumerateExports`
 * resolves each public symbol to its real declaration, JSDoc, signature and
 * option table.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { PackageInfo } from '../../tools/lib/package-graph.ts';
import { relativePathWithin } from '../../tools/lib/relative-path-within.ts';

export const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

export interface OptionRecord {
  name: string;
  type: string;
  required: boolean;
  default: string;
  description: string;
}

export interface ExportRecord {
  name: string;
  kind: string;
  summary: string;
  signature: string;
  options: OptionRecord[];
  source: { path: string; line: number };
  stability: string;
  anchor: string;
}

interface SubpathRecord {
  subpath: string;
  label: string;
  exports: ExportRecord[];
}

export interface PackageRecord {
  id: string;
  name: string;
  importPath: string;
  supportedSubpaths: string[];
  internalSubpaths: string[];
  subpaths: SubpathRecord[];
}

export interface ElementRecord {
  tag: string;
  className: string;
  description: string;
  layer: string;
  hydrate: string;
  status: string;
  module: string;
  attributes: unknown[];
  events: unknown[];
  slots: unknown[];
  cssParts: unknown[];
  anchor: string;
}

export interface ApiReferenceBuild {
  packages: PackageRecord[];
  elements: ElementRecord[];
  configOptions: OptionRecord[];
  failures: string[];
}

function clean(value: string): string {
  return value.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
}

export function subpathLabel(subpath: string): string {
  return subpath === '.' ? 'root' : subpath;
}

export function anchorFor(pkgId: string, subpath: string, name: string): string {
  return `api-${clean(pkgId)}-${clean(subpathLabel(subpath))}-${clean(name)}`;
}

function exportKind(flags: ts.SymbolFlags): string {
  if (flags & ts.SymbolFlags.Class) return 'class';
  if (flags & ts.SymbolFlags.Interface) return 'interface';
  if (flags & ts.SymbolFlags.TypeAlias) return 'type';
  if (flags & ts.SymbolFlags.Enum) return 'enum';
  if (flags & ts.SymbolFlags.Function) return 'function';
  if (flags & ts.SymbolFlags.Variable) return 'const';
  if (flags & ts.SymbolFlags.Namespace) return 'namespace';
  return 'export';
}

export function resolveAlias(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  let current = symbol;
  const seen = new Set<ts.Symbol>();
  while ((current.flags & ts.SymbolFlags.Alias) !== 0 && !seen.has(current)) {
    seen.add(current);
    current = checker.getAliasedSymbol(current);
  }
  return current;
}

function repoRelativePath(file: string, repoRoot: string): string {
  return relativePathWithin(repoRoot, file) || file;
}

/**
 * Exact `paths` mapping pinning every declared `@openelement/*` export subpath
 * to its workspace source entry (the same rule
 * tools/repo/check-public-interface-snapshot.ts applies), so the checker never
 * falls through to ambient node_modules copies of workspace packages.
 */
export function workspacePaths(packages: PackageInfo[]): Record<string, string[]> {
  const paths: Record<string, string[]> = {};
  for (const pkg of packages) {
    const exports = typeof pkg.exports === 'string' ? { '.': pkg.exports } : pkg.exports;
    for (const [subpath, source] of Object.entries(exports ?? {})) {
      const specifier = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.replace(/^\.\//, '')}`;
      paths[specifier] = [resolve(pkg.dir, String(source).replace(/^\.\//, ''))];
    }
  }
  return paths;
}

export function programOptions(paths: Record<string, string[]>): ts.CompilerOptions {
  return {
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ESNext,
    baseUrl: repoRoot,
    paths,
  };
}

// Presentation ceiling for a rendered type: the reference page shows the call
// shape, not the full structural expansion of a 400-character union.
const TYPE_LIMIT = 220;
const MEMBER_LIMIT = 160;

function trim(text: string, limit: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed.length > limit ? `${collapsed.slice(0, limit - 1)}…` : collapsed;
}

/** Resolve a symbol's declaration, its file path (repo-relative later) and its line. */
function declarationOf(target: ts.Symbol, fallback: ts.SourceFile) {
  const declaration = target.valueDeclaration ?? target.declarations?.[0] ?? fallback;
  const file = declaration.getSourceFile();
  const line = file.getLineAndCharacterOfPosition(declaration.getStart()).line + 1;
  return { declaration, file: file.fileName, line };
}

/** The `@default` JSDoc tag of a declaration, or ''. */
function defaultOf(declaration: ts.Declaration): string {
  for (const tag of ts.getJSDocTags(declaration)) {
    if (tag.tagName.text !== 'default') continue;
    const comment = typeof tag.comment === 'string' ? tag.comment : '';
    if (comment.trim() !== '') return trim(comment, 80);
  }
  return '';
}

/**
 * The doc text of a declaration: the comment body, or — for a comment whose
 * body is a tag rather than prose (a JSDoc starting with `@dangerous`) — the
 * tag comments, so a tagged member still renders the sentence documenting it.
 */
function docText(checker: ts.TypeChecker, symbol: ts.Symbol, declaration: ts.Declaration): string {
  const body = ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();
  if (body !== '') return trim(body, 400);
  const tagComments = ts
    .getJSDocTags(declaration)
    .map((tag) => (typeof tag.comment === 'string' ? `@${tag.tagName.text} ${tag.comment}` : ''))
    .filter((comment) => comment !== '');
  return tagComments.length > 0 ? trim(tagComments.join(' '), 400) : '';
}

/**
 * The declared call shape of an export: a function signature, a class header
 * (`class X extends Y`) or the declared type name. `typeToString` of a
 * declared type is right for interfaces and aliases; a class's static-side
 * type would print as construct signatures, so classes report their heritage
 * instead.
 */
function signatureOf(
  checker: ts.TypeChecker,
  target: ts.Symbol,
  declaration: ts.Declaration,
  kind: string,
): string {
  const flags =
    ts.TypeFormatFlags.NoTruncation |
    ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope |
    ts.TypeFormatFlags.WriteTypeArgumentsOfSignature;
  if (kind === 'class') {
    const heritage = ts.isClassLike(declaration)
      ? declaration.heritageClauses?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)
      : undefined;
    const base = heritage?.types.map((type) => type.getText()).join(', ');
    return trim(
      base ? `class ${target.getName()} extends ${base}` : `class ${target.getName()}`,
      TYPE_LIMIT,
    );
  }
  const type = checker.getTypeOfSymbolAtLocation(target, declaration);
  const call = checker.getSignaturesOfType(type, ts.SignatureKind.Call)[0];
  if (call) {
    return trim(checker.signatureToString(call, declaration, flags), TYPE_LIMIT);
  }
  if (target.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) {
    return trim(
      checker.typeToString(checker.getDeclaredTypeOfSymbol(target), declaration, flags),
      TYPE_LIMIT,
    );
  }
  return trim(checker.typeToString(type, declaration, flags), TYPE_LIMIT);
}

/** True for an object type (interfaces, aliases to object literals). */
function isObjectType(type: ts.Type): boolean {
  return (type as ts.ObjectType).objectFlags !== undefined;
}

/** Union members, or `[]` for a non-union type. */
function unionMembers(type: ts.Type): readonly ts.Type[] {
  return type.isUnion() ? type.types : [];
}

/**
 * The object half of an optional member type: `{ a?: string } | undefined`
 * reduces to the object, so an optional option group still descends into its
 * members. A union of two real shapes is not an option bag and stays a type
 * text.
 */
function unwrapOptional(type: ts.Type): ts.Type {
  if (!type.isUnion()) return type;
  const members = type.types.filter((member) => !(member.flags & ts.TypeFlags.Undefined));
  return members.length === 1 ? members[0] : type;
}

/**
 * True when a type is an object literal option bag whose members belong in a
 * table. Primitives, literal types, arrays/tuples, unions, index-signature
 * dictionaries and callable types are reported as a type text instead — a
 * string's own prototype members are never options.
 */
function isOptionBag(type: ts.Type): boolean {
  if (!isObjectType(type)) return false;
  if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) return false;
  if (type.getStringIndexType() || type.getNumberIndexType()) return false;
  const flags = type.getFlags();
  if (
    flags &
    (ts.TypeFlags.Array | ts.TypeFlags.Tuple | ts.TypeFlags.Union | ts.TypeFlags.Intersection)
  ) {
    return false;
  }
  const count = type.getProperties().length;
  return count > 0 && count <= 24;
}

interface OptionTableContext {
  checker: ts.TypeChecker;
  visited: Set<number>;
  depth: number;
}

/**
 * Flatten an option-bag type into table rows. Nested option bags (the
 * `inject`/`html`/`build`/`i18n` groups) descend one level with dotted names so
 * the table renders the real shape instead of an opaque type name; everything
 * else reports its type text.
 */
export function optionRows(
  type: ts.Type,
  context: OptionTableContext,
  prefix: string,
  out: OptionRecord[],
): void {
  if (context.depth > 2) return;
  for (const member of type.getProperties()) {
    const declaration = member.valueDeclaration ?? member.declarations?.[0];
    if (!declaration) continue;
    const name = member.getName();
    const memberType = context.checker.getTypeOfSymbolAtLocation(member, declaration);
    // Optional members resolve to `T | undefined`; the `?` in the row already
    // says that, so the rendered type stays the declared `T`.
    const declaredType = unwrapOptional(memberType);
    const typeText = trim(
      context.checker.typeToString(
        memberType,
        declaration,
        ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
      ),
      MEMBER_LIMIT,
    ).replace(/ \| undefined$/, '');
    const path = prefix === '' ? name : `${prefix}.${name}`;
    const required =
      !('questionToken' in declaration) ||
      (declaration as { questionToken?: ts.QuestionToken }).questionToken === undefined;
    const nested =
      isOptionBag(declaredType) &&
      !context.visited.has(declaredType.id) &&
      // A member whose type is a named interface is a group only when its
      // members are all optional (an option bag, not a data record).
      (declaredType.symbol === undefined ||
        declaredType.getProperties().every((property) => {
          const propertyDeclaration = property.valueDeclaration ?? property.declarations?.[0];
          return (
            propertyDeclaration !== undefined &&
            'questionToken' in propertyDeclaration &&
            (propertyDeclaration as { questionToken?: ts.QuestionToken }).questionToken !==
              undefined
          );
        }));
    if (nested) {
      const before = out.length;
      context.visited.add(declaredType.id);
      context.depth += 1;
      optionRows(declaredType, context, path, out);
      context.depth -= 1;
      if (out.length > before) continue;
    }
    out.push({
      name: path,
      type: typeText,
      required,
      default: defaultOf(declaration),
      description: docText(context.checker, member, declaration),
    });
  }
}

/** The option table of the first parameter of a callable export. */
function optionsOfSignature(
  checker: ts.TypeChecker,
  type: ts.Type,
  declaration: ts.Declaration,
): OptionRecord[] {
  const call = checker.getSignaturesOfType(type, ts.SignatureKind.Call)[0];
  const parameter = call?.getParameters()[0];
  if (!parameter) return [];
  const parameterDeclaration =
    parameter.valueDeclaration ?? parameter.declarations?.[0] ?? declaration;
  const parameterType = checker.getTypeOfSymbolAtLocation(parameter, parameterDeclaration);
  // Optional-parameter unions (`config?: OpenPipelineConfig` resolves to
  // `OpenPipelineConfig | undefined`) keep the object member; a union of two
  // real shapes has no single table and renders as a signature only.
  const bags = [parameterType, ...unionMembers(parameterType)].filter(isOptionBag);
  const bag = bags.length === 1 ? bags[0] : undefined;
  if (!bag) return [];
  const rows: OptionRecord[] = [];
  optionRows(bag, { checker, visited: new Set([bag.id]), depth: 1 }, '', rows);
  return rows;
}

/** The member table of a declared options interface/alias. */
function optionsOfDeclaration(checker: ts.TypeChecker, target: ts.Symbol): OptionRecord[] {
  const bag = checker.getDeclaredTypeOfSymbol(target);
  if (!isOptionBag(bag)) return [];
  const rows: OptionRecord[] = [];
  optionRows(bag, { checker, visited: new Set([bag.id]), depth: 1 }, '', rows);
  return rows;
}

/**
 * A declared entry that exports nothing is a command entry, not a library
 * surface: packages/create declares its single entry with a bare-string
 * exports (`./src/cli.ts`), so there is no subpath map to enumerate. Record
 * the entry itself — name, source and the module's own leading JSDoc — instead
 * of leaving the package with an empty export set.
 */
export function entryRecord(entryFile: string, repoRoot: string): ExportRecord {
  const resolvedEntry = resolve(entryFile);
  const text = readFileSync(resolvedEntry, 'utf8');
  const leading = ts
    .getLeadingCommentRanges(text, 0)
    ?.find((range) => range.kind === ts.SyntaxKind.MultiLineCommentTrivia);
  const summary = leading
    ? (text
        .slice(leading.pos, leading.end)
        .split('\n')
        .map((line) =>
          line
            .trim()
            .replace(/^\/?\*+\/?/, '')
            .trim(),
        )
        .find((line) => line !== '') ?? '')
    : '';
  const name = resolvedEntry.slice(resolvedEntry.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
  return {
    name,
    kind: 'entry',
    summary,
    signature: '',
    options: [],
    source: { path: repoRelativePath(resolvedEntry, repoRoot), line: 1 },
    stability: 'public',
    anchor: '',
  };
}

export function enumerateExports(
  entryFile: string,
  repoRoot: string,
  paths: Record<string, string[]>,
): ExportRecord[] {
  const resolvedEntry = resolve(entryFile);
  const program = ts.createProgram([resolvedEntry], programOptions(paths));
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(resolvedEntry);
  if (!source) throw new Error(`TypeScript did not load public entry ${entryFile}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) throw new Error(`TypeScript did not resolve module ${entryFile}`);

  return checker
    .getExportsOfModule(moduleSymbol)
    .map((exportSymbol) => {
      let step = 'resolveAlias';
      try {
        const target = resolveAlias(checker, exportSymbol);
        step = 'declarationOf';
        const { declaration, file, line } = declarationOf(target, source);
        step = 'exportKind';
        const kind = exportKind(target.flags);
        step = 'optionsOfSignature';
        const type = checker.getTypeOfSymbolAtLocation(target, declaration);
        return {
          name: exportSymbol.getName(),
          kind,
          summary: ts
            .displayPartsToString(target.getDocumentationComment(checker))
            .replace(/\s+/g, ' ')
            .trim(),
          signature: signatureOf(checker, target, declaration, kind),
          // Options come from a callable's first parameter or from the members of
          // a declared options interface/alias — the two shapes a consumer reads a
          // table for.
          options:
            kind === 'function' || kind === 'entry'
              ? optionsOfSignature(checker, type, declaration)
              : kind === 'interface' || kind === 'type'
                ? optionsOfDeclaration(checker, target)
                : [],
          source: { path: repoRelativePath(file, repoRoot), line },
          stability: 'public',
          anchor: '',
        };
      } catch (error) {
        const err = error as Error;
        throw new Error(
          `export ${exportSymbol.getName()} failed at ${step}: ${err.message.split('\n')[0]}\n${(
            err.stack ?? ''
          )
            .split('\n')
            .slice(1, 8)
            .join('\n')}`,
        );
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
