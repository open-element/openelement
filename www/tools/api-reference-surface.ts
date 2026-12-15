/** Resolve the public TypeScript declarations, signatures and option records used by the site. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { publicSymbolName, resolveAlias } from '../../tools/lib/typescript-ast.ts';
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
  propertyOnly: unknown[];
  attributes: unknown[];
  events: unknown[];
  slots: unknown[];
  cssParts: unknown[];
  anchor: string;
}

export interface ApiReferenceBuild {
  packages: PackageRecord[];
  elements: ElementRecord[];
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

function repoRelativePath(file: string, repoRoot: string): string {
  return relativePathWithin(repoRoot, file) || file;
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
  const calls = type.getCallSignatures();
  if (calls.length) {
    return calls
      .map((call) => trim(checker.signatureToString(call, declaration, flags), TYPE_LIMIT))
      .join('\n');
  }
  if (target.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) {
    return trim(
      checker.typeToString(checker.getDeclaredTypeOfSymbol(target), declaration, flags),
      TYPE_LIMIT,
    );
  }
  return trim(checker.typeToString(type, declaration, flags), TYPE_LIMIT);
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
function isOptionBag(type: ts.Type, checker: ts.TypeChecker): boolean {
  if (!(type.flags & ts.TypeFlags.Object) || checker.isArrayType(type) || checker.isTupleType(type))
    return false;
  if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) return false;
  if (type.getStringIndexType() || type.getNumberIndexType()) return false;
  const count = type.getProperties().length;
  return count > 0 && count <= 24;
}

interface OptionTableContext {
  expanded: Set<ts.Type>;
  checker: ts.TypeChecker;
  depth: number;
}

/**
 * Flatten an option-bag type into table rows. Nested option bags (the
 * `criticalAssets`/`head`/`build`/`i18n` groups) descend one level with dotted names so
 * the table renders the real shape instead of an opaque type name; everything
 * else reports its type text.
 */
function optionRows(
  type: ts.Type,
  context: OptionTableContext,
  prefix: string,
  out: OptionRecord[],
): void {
  for (const member of type.getProperties()) {
    const declaration = member.valueDeclaration ?? member.declarations?.[0];
    if (!declaration) continue;
    const name = publicSymbolName(member);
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
    const path = prefix === '' || name.startsWith('[') ? prefix + name : `${prefix}.${name}`;
    const required =
      !('questionToken' in declaration) ||
      (declaration as { questionToken?: ts.QuestionToken }).questionToken === undefined;
    const nested =
      isOptionBag(declaredType, context.checker) &&
      context.depth < 2 &&
      !context.expanded.has(declaredType) &&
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
      context.expanded.add(declaredType);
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
  const bag = unwrapOptional(parameterType);
  // Request, Response, URL and other platform objects are parameter types, not options.
  if (
    bag.symbol?.declarations?.every((declaration) => declaration.getSourceFile().isDeclarationFile)
  ) {
    return [];
  }
  return optionsOfType(checker, bag);
}

function optionsOfType(checker: ts.TypeChecker, bag: ts.Type): OptionRecord[] {
  if (!isOptionBag(bag, checker)) return [];
  const rows: OptionRecord[] = [];
  optionRows(bag, { checker, expanded: new Set([bag]), depth: 1 }, '', rows);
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
  load: (entry: string) => ts.Program,
): ExportRecord[] {
  const resolvedEntry = resolve(entryFile);
  const program = load(resolvedEntry);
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
                ? optionsOfType(checker, checker.getDeclaredTypeOfSymbol(target))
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
