/**
 * The declaration half of a component package.
 *
 * A publishable component package ships TYPES beside its compiled modules
 * (`dist/<module>.d.ts`); the producer derives them with the TypeScript
 * compiler API that is already the compiler package's pinned dependency, never
 * from a hand-maintained `declarations/` directory. The program:
 *
 * - honours the author `tsconfig.json` when present (paths, strictness, jsx
 *   import source) and is otherwise synthesized from the author contract
 *   (ES2022 / ESNext / bundler / `react-jsx` with the element jsx runtime);
 * - emits declaration-only output, in memory, under `rootDir = <root>/src`;
 * - injects one virtual ambient `declare module '*.css';` so authored sheet
 *   imports typecheck (the sheet is not a type module);
 * - strips the authored `.css` side-effect imports from the emitted
 *   declarations (they are not resolvable type modules; the sheet ships through
 *   the manifest channel) and rewrites relative `.ts`/`.tsx` specifiers to
 *   `.js` (the packed-declaration convention: TS resolves `./x.js` to
 *   `./x.d.ts`), both AST-located, never a blind text regex;
 * - maps the emitted tree under `dist/`, mirroring `src/`, and checks every
 *   relative declaration import resolves to a declaration that ships.
 *
 * Failure is one coded producer diagnostic: a publishable package must
 * typecheck (`…_DECLARATION_FAILED`) and its declaration closure must be
 * complete (`…_DECLARATION_CLOSURE`).
 */

import { dirname, join, posix, relative, resolve } from 'node:path';
import ts from 'typescript';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';

/** One authored module the producer discovered from the source `exports` map. */
export interface DeclarationModule {
  /** Package-relative authored path, e.g. `src/leaf.tsx`. */
  readonly sourceFile: string;
}

/** One shipped declaration, package-relative under the staged root. */
export interface EmittedDeclaration {
  /** Staged path, e.g. `dist/leaf.d.ts`. */
  readonly distPath: string;
  readonly text: string;
}

/** The virtual ambient file the declaration program always carries. */
const CSS_SHIM_FILE = '__oe_package_css_shim.d.ts';
const CSS_SHIM_TEXT = "declare module '*.css';\n";

/** The declaration program's synthetic defaults (the "author supplies typed TSX only" path). */
const SYNTHESIZED_OPTIONS_JSON = {
  target: 'ES2022',
  module: 'ESNext',
  moduleResolution: 'Bundler',
  jsx: 'react-jsx',
  jsxImportSource: '@openelement/element',
  lib: ['ES2023', 'DOM'],
  strict: true,
  skipLibCheck: true,
  types: [],
  isolatedModules: false,
} as const;

/** `a/b` on every platform: published identity strings are POSIX. */
function toPosix(path: string): string {
  return path.split('\\').join('/');
}

function declarationFail(message: string, file?: string, cause?: unknown): never {
  buildFail(
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.DECLARATION_FAILED,
    message,
    file === undefined ? { cause } : { file, cause },
  );
}

/** Format a TypeScript diagnostic the way an author reads `tsc` output. */
function formatDiagnostic(diagnostic: ts.Diagnostic, root: string): string {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  if (diagnostic.file === undefined || diagnostic.start === undefined) {
    return `TS${diagnostic.code}: ${message}`;
  }
  const position = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
  const file = toPosix(relative(root, diagnostic.file.fileName));
  return `${file}:${position.line + 1}:${position.character + 1} TS${diagnostic.code}: ${message}`;
}

function failOnDiagnostics(
  diagnostics: readonly ts.Diagnostic[],
  root: string,
  context: string,
): void {
  const errors = diagnostics.filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  if (errors.length === 0) return;
  const shown = errors.slice(0, 8).map((diagnostic) => formatDiagnostic(diagnostic, root));
  const more = errors.length > shown.length ? `\n  … and ${errors.length - shown.length} more` : '';
  declarationFail(
    `${context} reported ${errors.length} TypeScript error(s):\n  ${shown.join('\n  ')}${more}\n` +
      'A publishable component package must typecheck; fix the authored types (or the ' +
      'tsconfig the build honors) and rebuild.',
  );
}

/** Load the author tsconfig, or the synthesized defaults when none is given. */
function loadCompilerOptions(input: {
  readonly root: string;
  readonly tsconfig: string | undefined;
}): { options: ts.CompilerOptions; configFileNames: readonly string[]; configPath?: string } {
  if (input.tsconfig === undefined) {
    const converted = ts.convertCompilerOptionsFromJson(SYNTHESIZED_OPTIONS_JSON, input.root);
    failOnDiagnostics(converted.errors, input.root, 'the synthesized declaration options');
    return { options: converted.options, configFileNames: [] };
  }
  const configPath = resolve(input.root, input.tsconfig);
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error !== undefined) {
    declarationFail(
      `cannot read the author tsconfig ${input.tsconfig}: ` +
        formatDiagnostic(read.error, input.root),
      input.tsconfig,
      read.error,
    );
  }
  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    dirname(configPath),
    {},
    configPath,
  );
  // The producer EXTENDS the author config's inputs with the discovered
  // component modules, so "no inputs were found" (TS18002/TS18003) is not an
  // author error in this build: a config that only carries compilerOptions is a
  // supported shape. Every other config error still fails closed.
  const configErrors = parsed.errors.filter(
    (diagnostic) => diagnostic.code !== 18002 && diagnostic.code !== 18003,
  );
  failOnDiagnostics(configErrors, input.root, `the author tsconfig ${input.tsconfig}`);
  return {
    options: parsed.options,
    configFileNames: parsed.fileNames,
    configPath,
  };
}

/** The virtual CSS shim path for one root (under `src/` so rootDir stays satisfied). */
function cssShimPath(root: string): string {
  return join(root, 'src', CSS_SHIM_FILE);
}

/**
 * True when a host/TypeScript-provided file name denotes the virtual CSS shim.
 *
 * Windows is the reason this is not a string equality: TS normalizes the root
 * file names it echoes back (forward slashes, drive-letter casing), so
 * `join(root, 'src', SHIM)` never equals the name TS asks about there and the
 * shim reads as a missing file (TS6053) — the Windows ABI harness failed
 * exactly this way. POSIX keeps exact comparison; win32 compares the resolved
 * forms case-insensitively.
 */
export function isVirtualCssShimPath(
  fileName: string,
  shimPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (fileName === shimPath) return true;
  if (platform !== 'win32') return false;
  const normalize = (value: string): string => resolve(value).split('\\').join('/').toLowerCase();
  return normalize(fileName) === normalize(shimPath);
}

/** A compiler host that serves the virtual CSS shim and keeps emitted bytes in memory. */
function createEmitHost(
  options: ts.CompilerOptions,
  shimPath: string,
  outputs: Map<string, string>,
): ts.CompilerHost {
  const host = ts.createCompilerHost(options);
  const originalFileExists = host.fileExists.bind(host);
  const originalReadFile = host.readFile.bind(host);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (fileName) =>
    isVirtualCssShimPath(fileName, shimPath) || originalFileExists(fileName);
  host.readFile = (fileName) =>
    isVirtualCssShimPath(fileName, shimPath) ? CSS_SHIM_TEXT : originalReadFile(fileName);
  host.getSourceFile = (
    fileName: string,
    languageVersionOrOptions: ts.ScriptTarget | ts.CreateSourceFileOptions,
    onError?: (message: string) => void,
    shouldCreateNewSourceFile?: boolean,
  ): ts.SourceFile | undefined => {
    if (isVirtualCssShimPath(fileName, shimPath)) {
      return ts.createSourceFile(fileName, CSS_SHIM_TEXT, languageVersionOrOptions, true);
    }
    return originalGetSourceFile(
      fileName,
      languageVersionOrOptions,
      onError,
      shouldCreateNewSourceFile,
    );
  };
  host.writeFile = (fileName, text) => {
    outputs.set(fileName, text);
  };
  return host;
}

/** Replace non-overlapping text ranges; `ranges` need not be sorted. */
function spliceRanges(
  text: string,
  ranges: readonly { readonly start: number; readonly end: number; readonly text: string }[],
): string {
  const sorted = ranges.toSorted((left, right) => left.start - right.start);
  let out = '';
  let cursor = 0;
  for (const range of sorted) {
    if (range.start < cursor) continue;
    out += text.slice(cursor, range.start);
    out += range.text;
    cursor = range.end;
  }
  return out + text.slice(cursor);
}

/** The declaration text without authored `.css` side-effect imports. */
export function stripCssSideEffectImports(text: string): string {
  const source = ts.createSourceFile('declaration.d.ts', text, ts.ScriptTarget.Latest, true);
  const ranges: Array<{ start: number; end: number; text: string }> = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (statement.importClause !== undefined) continue;
    const specifier = statement.moduleSpecifier;
    if (!ts.isStringLiteral(specifier) || !specifier.text.endsWith('.css')) continue;
    let end = statement.getEnd();
    if (text[end] === '\r') end += 1;
    if (text[end] === '\n') end += 1;
    ranges.push({ start: statement.getStart(source), end, text: '' });
  }
  return ranges.length === 0 ? text : spliceRanges(text, ranges);
}

/** One module specifier occurrence in a declaration (import, export or `import()` type). */
function declarationSpecifiers(sourceOrText: string | ts.SourceFile): ts.StringLiteral[] {
  const source =
    typeof sourceOrText === 'string'
      ? ts.createSourceFile('declaration.d.ts', sourceOrText, ts.ScriptTarget.Latest, true)
      : sourceOrText;
  const specifiers: ts.StringLiteral[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      if (ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal)) {
        specifiers.push(argument.literal);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

/**
 * Rewrite relative `.ts`/`.tsx`/`.mts` specifiers to their `.js`
 * spelling in emitted declaration text (`./x.ts` → `./x.js`), AST-located.
 */
export function rewriteRelativeDeclarationSpecifiers(text: string): string {
  const source = ts.createSourceFile('declaration.d.ts', text, ts.ScriptTarget.Latest, true);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  for (const specifier of declarationSpecifiers(source)) {
    const value = specifier.text;
    if (!value.startsWith('./') && !value.startsWith('../')) continue;
    const rewritten = value.replace(/\.(ts|tsx|mts)$/, '.js');
    if (rewritten === value) continue;
    edits.push({
      start: specifier.getStart(source) + 1,
      end: specifier.getEnd() - 1,
      text: rewritten,
    });
  }
  return edits.length === 0 ? text : spliceRanges(text, edits);
}

/** The declaration file a relative `.js`/extensionless specifier resolves to under `dist/`. */
function declarationTarget(fromDistPath: string, specifier: string): string | null {
  const joined = posix.join(posix.dirname(fromDistPath), specifier);
  if (!joined.startsWith('dist/')) return null;
  if (joined.endsWith('.js')) return `${joined.slice(0, -'.js'.length)}.d.ts`;
  if (joined.endsWith('.d.ts')) return joined;
  if (posix.extname(joined) === '') return `${joined}.d.ts`;
  return null;
}

/** Fail closed when a shipped declaration imports a declaration that does not ship. */
export function validateDeclarationClosure(files: readonly EmittedDeclaration[]): void {
  const shipped = new Set(files.map((file) => file.distPath));
  for (const file of files) {
    for (const specifier of declarationSpecifiers(file.text)) {
      const value = specifier.text;
      if (!value.startsWith('./') && !value.startsWith('../')) continue;
      const target = declarationTarget(file.distPath, value);
      if (target === null || !shipped.has(target)) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.DECLARATION_CLOSURE,
          `the shipped declaration ${file.distPath} imports ${JSON.stringify(value)}, but ` +
            `${target === null ? 'that specifier is not a relative declaration module' : `${target} does not ship`}. ` +
            'Move the type helper under src/ (its declaration is emitted beside the component ' +
            'module) or import the type from a declared package.',
          { file: file.distPath },
        );
      }
    }
  }
}

/**
 * Emit the package's declarations into `dist/`, mirroring `src/`.
 *
 * `emitOutDir` is a scratch directory the emit options name; nothing is written
 * there because the host captures bytes in memory (it may not exist on disk).
 */
export function emitPackageDeclarations(input: {
  readonly root: string;
  readonly modules: readonly DeclarationModule[];
  readonly tsconfig: string | undefined;
  readonly emitOutDir: string;
}): readonly EmittedDeclaration[] {
  const root = resolve(input.root);
  const sourceRoot = join(root, 'src');
  const loaded = loadCompilerOptions({ root, tsconfig: input.tsconfig });
  const shimPath = cssShimPath(root);
  const emitOutDir = resolve(input.emitOutDir);
  const options: ts.CompilerOptions = {
    ...loaded.options,
    noEmit: false,
    declaration: true,
    emitDeclarationOnly: true,
    noEmitOnError: false,
    outDir: emitOutDir,
    rootDir: sourceRoot,
    allowImportingTsExtensions: true,
    sourceMap: false,
    declarationMap: false,
    inlineSourceMap: false,
    inlineSources: false,
    incremental: false,
    composite: false,
    tsBuildInfoFile: undefined,
  };
  const rootNames = [
    ...new Set([
      ...loaded.configFileNames,
      ...input.modules.map((module) => join(root, module.sourceFile)),
      shimPath,
    ]),
  ];
  const outputs = new Map<string, string>();
  const host = createEmitHost(options, shimPath, outputs);
  const program = ts.createProgram({ rootNames, options, host });
  failOnDiagnostics(ts.getPreEmitDiagnostics(program), root, 'the declaration program');
  const emit = program.emit();
  failOnDiagnostics(emit.diagnostics, root, 'the declaration emit');
  if (emit.emitSkipped) {
    declarationFail(
      'the declaration emit was skipped, so the package would ship no types. Fix the ' +
        'TypeScript diagnostics above and rebuild.',
    );
  }
  const declarations: EmittedDeclaration[] = [];
  for (const [fileName, text] of outputs) {
    if (!fileName.endsWith('.d.ts')) {
      declarationFail(
        `the declaration emit produced the non-declaration output ${fileName}; the producer ` +
          'emits declarations only (the runtime modules are the compiler lane output).',
      );
    }
    const relFromOutDir = toPosix(relative(emitOutDir, fileName));
    if (relFromOutDir.startsWith('../') || posix.isAbsolute(relFromOutDir)) {
      declarationFail(
        `the declaration emit wrote ${fileName} outside the declaration output directory; ` +
          'keep the authored type surface under src/.',
      );
    }
    declarations.push({
      distPath: posix.join('dist', relFromOutDir),
      text: rewriteRelativeDeclarationSpecifiers(stripCssSideEffectImports(text)),
    });
  }
  declarations.sort((left, right) =>
    left.distPath < right.distPath ? -1 : left.distPath > right.distPath ? 1 : 0,
  );
  validateDeclarationClosure(declarations);
  return declarations;
}
