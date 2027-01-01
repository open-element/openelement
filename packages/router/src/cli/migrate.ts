/**
 * `oe migrate beta4 [--dry-run] [--json] [paths...]` — the Beta 3 → Beta 4
 * codemod (ADR-0207). Rewrites code through the TypeScript AST only:
 *
 * - migrates `export const openElement = { ... }` sidecars into ESM CSS
 *   imports, native `<template shadowrootmode>` roots and call-site hydration;
 * - rewrites hand-written `<my-counter foo="1">` tags for local live components
 *   into imported JSX call sites;
 * - strips redundant `globalThis.` prefixes on the B4-02a tiered global
 *   allowlist where the compiler admits them;
 * - reports every change, emits TODO comments + report entries when semantics
 *   cannot be encoded, and supports `--dry-run` unified diffs and `--json`.
 */

import process from 'node:process';
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from '@openelement/compiler/internal/typescript';
import {
  analyzeSourceFileLiveness,
  deriveDeterministicTag,
  findIslandPolicyStatement,
  migratableGlobalThisAccesses,
  unwrapExpression,
} from '@openelement/compiler';
import { readIslandConfig } from '../vite/internal/ssg/island-sidecar-config.ts';
import { probeRelativeSourceFile, walkSourceFiles } from '../vite/internal/source-file-probe.ts';
import {
  isInsideDirectory,
  loadProjectContext,
  relativePosix,
  type ProjectContext,
} from './project-analysis.ts';
import {
  CLI_HELP_OPTION,
  CLI_JSON_OPTION,
  failCliUsage,
  parseCommandArgs,
  printCliHelp,
  reportCliUsageError,
} from './command-args.ts';

/** Stable schema tag for `oe migrate beta4 --json`. */
export const MIGRATE_SCHEMA_VERSION = 'openelement.migrate/1' as const;

export interface MigrateChange {
  readonly kind: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
}

export interface MigrateTodo {
  readonly code: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly reason: string;
  readonly fix: string;
  readonly message: string;
}

export interface MigrateFileReport {
  readonly file: string;
  readonly changes: readonly MigrateChange[];
  readonly todos: readonly MigrateTodo[];
}

export interface MigrateReport {
  readonly schemaVersion: typeof MIGRATE_SCHEMA_VERSION;
  readonly files: readonly MigrateFileReport[];
}

export interface MigrateOptions {
  readonly root?: string;
  readonly paths?: readonly string[];
  readonly dryRun?: boolean;
}

export interface MigrateResult {
  readonly report: MigrateReport;
  readonly diffs: readonly { readonly file: string; readonly diff: string }[];
}

interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

function applyEdits(source: string, edits: readonly TextEdit[]): string {
  const sorted = edits.toSorted((left, right) => right.start - left.start || right.end - left.end);
  let output = source;
  for (const edit of sorted) {
    output = output.slice(0, edit.start) + edit.value + output.slice(edit.end);
  }
  return output;
}

function scriptKind(file: string): ts.ScriptKind {
  return /\.(?:tsx|jsx)$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

function parse(file: string, source: string): ts.SourceFile {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
}

function locationOf(sourceFile: ts.SourceFile, node: ts.Node): { line: number; column: number } {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: position.line + 1, column: position.character + 1 };
}

const MIGRATABLE_EXTENSION = /\.(?:tsx|ts|jsx|js|mjs|mts)$/i;
const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'dist-package',
  'dist-public',
  '.git',
  '.openElement',
  '.tmp',
  'coverage',
]);

function isMigratableSourceFile(name: string): boolean {
  return MIGRATABLE_EXTENSION.test(name) && !/\.d\.[cm]?ts$/.test(name);
}

function collectFiles(path: string, output: Set<string>): void {
  let stats;
  try {
    stats = lstatSync(path);
  } catch {
    return;
  }
  if (stats.isSymbolicLink()) return;
  if (stats.isFile()) {
    if (isMigratableSourceFile(path)) output.add(resolve(path));
    return;
  }
  if (!stats.isDirectory()) return;
  for (const file of walkSourceFiles(path, {
    ignoredDirectories: IGNORED_DIRECTORIES,
    include: isMigratableSourceFile,
    skipSymlinks: true,
  })) {
    output.add(resolve(file));
  }
}

function toPosix(value: string): string {
  return value.split(sep).join('/');
}

function relativeImport(fromFile: string, targetFile: string): string {
  let rel = toPosix(relative(dirname(fromFile), targetFile));
  rel = rel.replace(/\.(?:[cm]?[jt]sx?)$/i, '').replace(/\/index$/, '');
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

function resolveRelativeImport(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  return probeRelativeSourceFile(base) ?? null;
}

/** Dominant top-level import quote spelling, so inserted imports match the file. */
function preferredQuote(sourceFile: ts.SourceFile): "'" | '"' {
  let single = 0;
  let double = 0;
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const text = statement.moduleSpecifier.getText(sourceFile);
    if (text.startsWith('"')) double += 1;
    else if (text.startsWith("'")) single += 1;
  }
  return double > single ? '"' : "'";
}

function quoteString(value: string, quote: "'" | '"'): string {
  if (quote === '"') return JSON.stringify(value);
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

function lastImportEnd(sourceFile: ts.SourceFile): number {
  let end = 0;
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) end = Math.max(end, statement.end);
  }
  return end;
}

function removeStatementText(source: string, statement: ts.VariableStatement): TextEdit {
  let start = statement.getStart();
  // Include the line's indentation.
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  if (/^[ \t]*$/.test(source.slice(lineStart, start))) start = lineStart;
  let end = statement.end;
  while (end < source.length && (source[end] === ' ' || source[end] === '\t')) end += 1;
  if (source[end] === '\r') end += 1;
  if (source[end] === '\n') end += 1;
  // Drop one following blank line left by removing the sidecar block.
  let probe = end;
  while (probe < source.length && (source[probe] === ' ' || source[probe] === '\t')) probe += 1;
  if (source[probe] === '\r') probe += 1;
  if (source[probe] === '\n') end = probe + 1;
  return { start, end, value: '' };
}

function camelCaseAttribute(name: string): string {
  if (!name.includes('-') || name.startsWith('data-') || name.startsWith('aria-')) return name;
  return name.replace(/-([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
}

function jsxAttributeValue(initializer: ts.JsxAttributeValue | undefined): string | null {
  if (initializer === undefined) return null;
  if (ts.isStringLiteral(initializer)) {
    const value = initializer.text;
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return `{${value}}`;
    if (value === 'true' || value === 'false' || value === 'null') return `{${value}}`;
    return null;
  }
  return null;
}

function rootJsxNodes(fn: ts.FunctionLikeDeclaration): ts.Node[] {
  const nodes: ts.Node[] = [];
  const addExpression = (expression: ts.Expression): void => {
    const value = unwrapExpression(expression);
    if (ts.isConditionalExpression(value)) {
      addExpression(value.whenTrue);
      addExpression(value.whenFalse);
      return;
    }
    if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value)) {
      nodes.push(value);
    }
  };
  if (fn.body === undefined) return nodes;
  if (!ts.isBlock(fn.body)) {
    addExpression(fn.body);
    return nodes;
  }
  const visit = (node: ts.Node): void => {
    if (
      node !== fn.body &&
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node))
    ) {
      return;
    }
    if (ts.isReturnStatement(node) && node.expression !== undefined) addExpression(node.expression);
    ts.forEachChild(node, visit);
  };
  visit(fn.body);
  return nodes;
}

function componentFunctionNodes(
  sourceFile: ts.SourceFile,
  names: readonly string[],
): ts.FunctionLikeDeclaration[] {
  const wanted = new Set(names);
  const functions: ts.FunctionLikeDeclaration[] = [];
  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.body !== undefined &&
      statement.name !== undefined &&
      wanted.has(statement.name.text)
    ) {
      functions.push(statement);
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
      if (!wanted.has(declaration.name.text)) continue;
      const init = unwrapExpression(declaration.initializer);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) functions.push(init);
    }
  }
  return functions;
}

function isNativeDsdRoot(node: ts.Node): boolean {
  if (!ts.isJsxSelfClosingElement(node) && !ts.isJsxElement(node)) return false;
  const opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement = ts.isJsxElement(node)
    ? node.openingElement
    : node;
  if (!ts.isIdentifier(opening.tagName) || opening.tagName.text !== 'template') return false;
  return opening.attributes.properties.some(
    (attribute) =>
      ts.isJsxAttribute(attribute) && attribute.name.getText().toLowerCase() === 'shadowrootmode',
  );
}

function wrapDsdRoot(
  source: string,
  sourceFile: ts.SourceFile,
  node: ts.Node,
  mode: 'open' | 'closed',
  delegatesFocus: boolean,
): TextEdit {
  const start = node.getStart(sourceFile);
  const end = node.getEnd();
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const prefix = source.slice(lineStart, start).replace(/[^\t ]/g, '');
  const original = source.slice(start, end);
  const opening = `<template shadowrootmode="${mode}"${delegatesFocus ? ' shadowrootdelegatesfocus' : ''}>`;
  const body = original
    .split('\n')
    .map((line, index) => (index === 0 ? `${prefix}  ${line}` : `  ${line}`))
    .join('\n');
  return {
    start,
    end,
    value: `${opening}\n${body}\n${prefix}</template>`,
  };
}

interface ComponentSidecarMigration {
  readonly file: string;
  readonly tag: string;
  readonly deterministicTag: string;
  readonly hydrate: 'load' | 'idle' | 'visible' | 'only';
  readonly hydrateUnsupported: boolean;
  readonly sidecarPresent: boolean;
}

function migrateSidecarFile(
  file: string,
  relativeFile: string,
  source: string,
  recordChange: (change: Omit<MigrateChange, 'file'>) => void,
  recordTodo: (todo: Omit<MigrateTodo, 'file'>) => void,
): { text: string; migration: ComponentSidecarMigration | null; todoComments: string[] } {
  if (!source.includes('openElement')) return { text: source, migration: null, todoComments: [] };
  const sourceFile = parse(file, source);
  const sidecar = findIslandPolicyStatement(sourceFile);
  if (sidecar === null) return { text: source, migration: null, todoComments: [] };
  let config;
  try {
    config = readIslandConfig(source, sourceFile);
  } catch (error) {
    const reason = `the openElement sidecar is not statically readable: ${error instanceof Error ? error.message : String(error)}`;
    recordTodo({
      code: 'OE_MIGRATE_SIDECAR_INVALID',
      line: 1,
      column: 1,
      reason,
      fix: 'Fix the sidecar object literal or migrate the component manually.',
      message: `TODO(openelement beta4): ${reason}`,
    });
    return { text: source, migration: null, todoComments: [reason] };
  }
  if (config === null) return { text: source, migration: null, todoComments: [] };
  const location = locationOf(sourceFile, sidecar.statement);
  const quote = preferredQuote(sourceFile);
  const edits: TextEdit[] = [removeStatementText(source, sidecar.statement)];
  const changes: Omit<MigrateChange, 'file'>[] = [];
  const todoComments: string[] = [];
  const addTodo = (
    code: string,
    reason: string,
    fix: string,
    node: ts.Node = sidecar.object,
  ): void => {
    const loc = locationOf(sourceFile, node);
    recordTodo({
      code,
      line: loc.line,
      column: loc.column,
      reason,
      fix,
      message: `TODO(openelement beta4): ${reason}. ${fix}`,
    });
    todoComments.push(`${reason}. ${fix}`);
  };
  // `styles: ['./x.css']` → top-level side-effect CSS imports.
  const existingImports = new Set(
    sourceFile.statements.flatMap((statement) =>
      ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)
        ? [statement.moduleSpecifier.text]
        : [],
    ),
  );
  const importLines: string[] = [];
  for (const style of config.styles ?? []) {
    if (existingImports.has(style)) continue;
    existingImports.add(style);
    importLines.push(`import ${quoteString(style, quote)};`);
    changes.push({
      kind: 'add-style-import',
      line: location.line,
      column: location.column,
      message: `add side-effect stylesheet import ${quoteString(style, quote)}`,
    });
  }
  if (importLines.length > 0) {
    const insertAt = lastImportEnd(sourceFile);
    if (insertAt === 0) {
      edits.push({ start: 0, end: 0, value: `${importLines.join('\n')}\n` });
    } else {
      edits.push({ start: insertAt, end: insertAt, value: `\n${importLines.join('\n')}` });
    }
  }
  const deterministicTag = deriveDeterministicTag(relativeFile);
  const explicitTag = typeof config.tag === 'string' ? config.tag : undefined;
  if (explicitTag !== undefined && explicitTag !== deterministicTag) {
    addTodo(
      'OE_MIGRATE_SIDECAR_TAG',
      `openElement.tag "${explicitTag}" is not derived automatically (deterministic tag is "${deterministicTag}")`,
      `rename the module or wrap the component in defineElement(Component, { tag: ${quoteString(explicitTag, quote)} }); manual migration required`,
    );
  }
  if (config.properties !== undefined) {
    addTodo(
      'OE_MIGRATE_SIDECAR_PROPERTIES',
      'openElement.properties has attribute/reflection metadata that zero-config components do not derive automatically',
      'move the component to Layer-2 defineElement(Component, { props: { ... } }) or verify the inferred prop mapping',
    );
  }
  if (config.formAssociated === true) {
    addTodo(
      'OE_MIGRATE_SIDECAR_FORM',
      'openElement.formAssociated: true is deprecated in Beta 4',
      'call useFormInternals() inside the component and remove formAssociated',
    );
  }
  if (
    config.scopedElements !== undefined ||
    config.tags !== undefined ||
    config.tagNames !== undefined ||
    config.exportNames !== undefined
  ) {
    addTodo(
      'OE_MIGRATE_SIDECAR_DELIVERY',
      'openElement delivery metadata (scopedElements/tags/tagNames/exportNames) has no zero-config equivalent',
      'migrate the delivery metadata manually or keep the sidecar for this component',
    );
  }
  let hydrate: 'load' | 'idle' | 'visible' | 'only' = 'load';
  let hydrateUnsupported = false;
  if (config.hydrate !== undefined) {
    if (config.hydrate === 'idle' || config.hydrate === 'visible' || config.hydrate === 'only') {
      hydrate = config.hydrate;
    } else if (config.hydrate === 'load') {
      hydrate = 'load';
    } else {
      hydrateUnsupported = true;
      addTodo(
        'OE_MIGRATE_HYDRATE_UNSUPPORTED',
        `openElement.hydrate "${config.hydrate}" has no call-site hydrate value (supported: load, idle, visible, only)`,
        'choose a supported call-site strategy or keep custom scheduling manually',
      );
    }
  } else if (config.ssr === false) {
    hydrate = 'only';
  }
  // `root: 'shadow' | 'closed'` → native DSD root template.
  if (config.root === 'shadow' || config.root === 'closed') {
    const mode = config.root === 'closed' ? 'closed' : 'open';
    const liveness = analyzeSourceFileLiveness(sourceFile, { file });
    const names = liveness.components.map((component) => component.name);
    const functions = componentFunctionNodes(sourceFile, names);
    for (const fn of functions) {
      for (const root of rootJsxNodes(fn)) {
        if (isNativeDsdRoot(root)) continue;
        const edit = wrapDsdRoot(source, sourceFile, root, mode, config.delegatesFocus === true);
        edits.push(edit);
        const loc = locationOf(sourceFile, root);
        changes.push({
          kind: 'wrap-dsd-root',
          line: loc.line,
          column: loc.column,
          message: `wrap the component root in <template shadowrootmode="${mode}">`,
        });
      }
    }
  }
  changes.push({
    kind: 'remove-sidecar',
    line: location.line,
    column: location.column,
    message: 'remove export const openElement sidecar',
  });
  for (const change of changes) recordChange(change);
  const text = applyEdits(source, edits);
  const tag = explicitTag ?? deterministicTag;
  return {
    text,
    migration: {
      file,
      tag,
      deterministicTag,
      hydrate,
      hydrateUnsupported,
      sidecarPresent: true,
    },
    todoComments,
  };
}

interface LocalComponentInfo {
  readonly file: string;
  readonly tag: string;
  readonly exportName: string;
  readonly componentName: string;
  readonly hydrate: 'load' | 'idle' | 'visible' | 'only';
  readonly hydrateUnsupported: boolean;
  readonly migrated: boolean;
}

function jsxIdentifier(name: string): string {
  const cleaned = name
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  const candidate = cleaned || 'Component';
  return /^[A-Za-z_$]/.test(candidate) ? candidate : `Component${candidate}`;
}

function scanLocalLiveComponents(
  context: ProjectContext,
  sourceByFile: ReadonlyMap<string, string>,
): Map<string, LocalComponentInfo> {
  const tags = new Map<string, LocalComponentInfo>();
  const directories = [...new Set([context.componentsDirAbs, context.islandsDirAbs])];
  const files = new Set<string>();
  for (const directory of directories) collectFiles(directory, files);
  for (const file of files) {
    let source = sourceByFile.get(file);
    if (source === undefined) {
      try {
        source = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
    }
    let config;
    const sourceFile = parse(file, source);
    try {
      config = readIslandConfig(source, sourceFile);
    } catch {
      config = null;
    }
    const liveness = analyzeSourceFileLiveness(sourceFile, { file });
    const live = liveness.components.filter(
      (component) => component.liveness === 'live' || component.sidecar,
    );
    if (live.length === 0) continue;
    const fact = live.find((component) => component.exportName === 'default') ?? live[0]!;
    const deterministicTag = deriveDeterministicTag(relativePosix(context.root, file));
    const tag = typeof config?.tag === 'string' ? config.tag : deterministicTag;
    const exportName = fact.exportName;
    const componentName =
      fact.name !== 'default' && /^[A-Za-z_$]/.test(fact.name) ? fact.name : jsxIdentifier(tag);
    const configHydrate = config?.hydrate;
    const hydrate =
      configHydrate === 'idle' || configHydrate === 'visible' || configHydrate === 'only'
        ? configHydrate
        : 'load';
    const info: LocalComponentInfo = {
      file,
      tag,
      exportName,
      componentName,
      hydrate,
      hydrateUnsupported:
        configHydrate !== undefined &&
        configHydrate !== 'load' &&
        configHydrate !== 'idle' &&
        configHydrate !== 'visible' &&
        configHydrate !== 'only',
      migrated: false,
    };
    tags.set(tag, info);
    if (tag !== deterministicTag) tags.set(deterministicTag, { ...info, tag: deterministicTag });
  }
  return tags;
}

function topLevelNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name !== undefined) names.add(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings !== undefined) {
        if (ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
        else for (const element of bindings.elements) names.add(element.name.text);
      }
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
      }
      continue;
    }
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      names.add(statement.name.text);
    }
  }
  return names;
}

function rewriteHandWrittenTags(input: {
  readonly file: string;
  readonly source: string;
  readonly components: ReadonlyMap<string, LocalComponentInfo>;
  readonly recordChange: (change: Omit<MigrateChange, 'file'>) => void;
  readonly recordHydrate: (componentFile: string) => void;
}): string {
  const { file, source, components, recordChange, recordHydrate } = input;
  if (components.size === 0 || !source.includes('<')) return source;
  const sourceFile = parse(file, source);
  const quote = preferredQuote(sourceFile);
  const edits: TextEdit[] = [];
  const existingImports: Array<{
    readonly specifier: string;
    readonly resolved: string | null;
    readonly defaultName: string | null;
    readonly named: ReadonlyMap<string, string>;
  }> = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    const named = new Map<string, string>();
    let defaultName: string | null = null;
    if (clause?.name !== undefined) defaultName = clause.name.text;
    if (clause?.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        named.set((element.propertyName ?? element.name).text, element.name.text);
      }
    }
    existingImports.push({
      specifier,
      resolved: resolveRelativeImport(file, specifier),
      defaultName,
      named,
    });
  }
  const takenNames = topLevelNames(sourceFile);
  const newImports: string[] = [];
  const addedComponents = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = node;
      const tagIdentifier = opening.tagName;
      if (!ts.isIdentifier(tagIdentifier)) {
        ts.forEachChild(node, visit);
        return;
      }
      const tagText = tagIdentifier.text;
      if (!tagText.includes('-') || !components.has(tagText)) {
        ts.forEachChild(node, visit);
        return;
      }
      const component = components.get(tagText)!;
      if (resolve(component.file) === resolve(file)) {
        ts.forEachChild(node, visit);
        return;
      }
      let localName: string | null = null;
      const existing = existingImports.find(
        (entry) => entry.resolved !== null && resolve(entry.resolved) === resolve(component.file),
      );
      if (existing !== undefined) {
        localName =
          component.exportName === 'default'
            ? existing.defaultName
            : (existing.named.get(component.exportName) ?? null);
      }
      if (localName === null) {
        let candidate = component.componentName;
        while (takenNames.has(candidate)) candidate = `${candidate}Tag`;
        takenNames.add(candidate);
        localName = candidate;
        if (!addedComponents.has(component.file)) {
          addedComponents.add(component.file);
          const specifier = relativeImport(file, component.file);
          const clause =
            component.exportName === 'default'
              ? localName
              : component.exportName === localName
                ? `{ ${localName} }`
                : `{ ${component.exportName} as ${localName} }`;
          newImports.push(`import ${clause} from ${quoteString(specifier, quote)};`);
          const loc = locationOf(sourceFile, opening);
          recordChange({
            kind: 'add-jsx-import',
            line: loc.line,
            column: loc.column,
            message: `import ${localName} from ${quoteString(specifier, quote)}`,
          });
        }
      }
      const loc = locationOf(sourceFile, opening);
      const tagStart = tagIdentifier.getStart(sourceFile);
      edits.push({ start: tagStart, end: tagIdentifier.getEnd(), value: localName });
      // `node` is the opening or self-closing element here; a paired element
      // is its parent.
      if (ts.isJsxOpeningElement(node) && ts.isJsxElement(node.parent)) {
        edits.push({
          start: node.parent.closingElement.tagName.getStart(sourceFile),
          end: node.parent.closingElement.tagName.getEnd(),
          value: localName,
        });
      }
      recordChange({
        kind: 'rewrite-tag',
        line: loc.line,
        column: loc.column,
        message: `rewrite <${tagText}> to <${localName}>`,
      });
      let hasHydrate = false;
      for (const property of opening.attributes.properties) {
        if (!ts.isJsxAttribute(property)) continue;
        const attrName = ts.isIdentifier(property.name)
          ? property.name.text
          : property.name.getText(sourceFile).replace(/^['"]|['"]$/g, '');
        if (attrName === 'hydrate') {
          hasHydrate = true;
          continue;
        }
        const camel = camelCaseAttribute(attrName);
        if (camel !== attrName) {
          edits.push({
            start: property.name.getStart(sourceFile),
            end: property.name.getEnd(),
            value: camel,
          });
        }
        const converted = jsxAttributeValue(property.initializer);
        if (converted !== null && property.initializer !== undefined) {
          edits.push({
            start: property.initializer.getStart(sourceFile),
            end: property.initializer.getEnd(),
            value: converted,
          });
        }
      }
      if (component.hydrate !== 'load' && !component.hydrateUnsupported) {
        if (hasHydrate) {
          recordHydrate(component.file);
        } else {
          const end = opening.getEnd();
          const token = ts.isJsxSelfClosingElement(opening) ? '/>' : '>';
          const insertAt = end - token.length;
          const before = source.slice(0, insertAt);
          const needsSpace = before.length > 0 && !/\s/.test(before[before.length - 1]!);
          const trailingSpace = ts.isJsxSelfClosingElement(opening) ? ' ' : '';
          edits.push({
            start: insertAt,
            end: insertAt,
            value: `${needsSpace ? ' ' : ''}hydrate="${component.hydrate}"${trailingSpace}`,
          });
          recordHydrate(component.file);
          recordChange({
            kind: 'add-hydrate',
            line: loc.line,
            column: loc.column,
            message: `record hydrate="${component.hydrate}" on <${localName}>`,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  if (newImports.length > 0) {
    const insertAt = lastImportEnd(sourceFile);
    const text = newImports.join('\n');
    if (insertAt === 0) {
      edits.push({ start: 0, end: 0, value: `${text}\n${source.startsWith('\n') ? '' : '\n'}` });
    } else edits.push({ start: insertAt, end: insertAt, value: `\n${text}` });
  }
  return edits.length === 0 ? source : applyEdits(source, edits);
}

function stripGlobalThis(
  file: string,
  source: string,
  clientOnly: boolean,
  recordChange: (change: Omit<MigrateChange, 'file'>) => void,
  sourceFile?: ts.SourceFile,
): string {
  const parsed = sourceFile ?? parse(file, source);
  const accesses = migratableGlobalThisAccesses(parsed, { clientOnly });
  if (accesses.length === 0) return source;
  const edits = accesses.map((access) => {
    const position = parsed.getLineAndCharacterOfPosition(access.start);
    recordChange({
      kind: 'strip-globalThis',
      line: position.line + 1,
      column: position.character + 1,
      message: `strip globalThis. prefix from ${access.name} (tier ${access.tier})`,
    });
    return { start: access.start, end: access.end, value: access.name };
  });
  return applyEdits(source, edits);
}

function diffLines(before: string, after: string): string[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const middleA = a.slice(prefix, a.length - suffix);
  const middleB = b.slice(prefix, b.length - suffix);
  const n = middleA.length;
  const m = middleB.length;
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i]![j] =
        middleA[i] === middleB[j]
          ? lcs[i + 1]![j + 1]! + 1
          : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const ops: Array<{ kind: ' ' | '-' | '+'; line: string }> = [];
  for (let index = 0; index < prefix; index += 1) {
    ops.push({ kind: ' ', line: a[index]! });
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (middleA[i] === middleB[j]) {
      ops.push({ kind: ' ', line: middleA[i]! });
      i += 1;
      j += 1;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      ops.push({ kind: '-', line: middleA[i]! });
      i += 1;
    } else {
      ops.push({ kind: '+', line: middleB[j]! });
      j += 1;
    }
  }
  while (i < n) ops.push({ kind: '-', line: middleA[i++]! });
  while (j < m) ops.push({ kind: '+', line: middleB[j++]! });
  for (let index = a.length - suffix; index < a.length; index += 1) {
    ops.push({ kind: ' ', line: a[index]! });
  }
  return ops.map((op) => `${op.kind}${op.line}`);
}

function unifiedDiff(file: string, before: string, after: string): string {
  if (before === after) return '';
  const ops = diffLines(before, after);
  const changedIndexes: number[] = [];
  for (let index = 0; index < ops.length; index += 1) {
    if (!ops[index]!.startsWith(' ')) changedIndexes.push(index);
  }
  if (changedIndexes.length === 0) return '';
  const context = 3;
  const ranges: Array<[number, number]> = [];
  let start = Math.max(0, changedIndexes[0]! - context);
  let end = Math.min(ops.length, changedIndexes[0]! + context + 1);
  for (const index of changedIndexes.slice(1)) {
    if (index - context <= end) end = Math.min(ops.length, index + context + 1);
    else {
      ranges.push([start, end]);
      start = Math.max(0, index - context);
      end = Math.min(ops.length, index + context + 1);
    }
  }
  ranges.push([start, end]);
  const lines: string[] = [`--- a/${file}`, `+++ b/${file}`];
  let oldLine = 1;
  let newLine = 1;
  let opIndex = 0;
  for (const [rangeStart, rangeEnd] of ranges) {
    while (opIndex < rangeStart) {
      const op = ops[opIndex++]!;
      if (op[0] !== '+') oldLine += 1;
      if (op[0] !== '-') newLine += 1;
    }
    let oldCount = 0;
    let newCount = 0;
    const body: string[] = [];
    for (; opIndex < rangeEnd; opIndex += 1) {
      const op = ops[opIndex]!;
      if (op[0] !== '+') oldCount += 1;
      if (op[0] !== '-') newCount += 1;
      body.push(op);
    }
    lines.push(`@@ -${oldLine},${oldCount} +${newLine},${newCount} @@`);
    lines.push(...body);
    oldLine += oldCount;
    newLine += newCount;
  }
  return lines.join('\n') + '\n';
}

/** Run the Beta 4 codemod over the selected project paths. */
export function migrateProject(options: MigrateOptions = {}): MigrateResult {
  const rootInput = resolve(options.root ?? process.cwd());
  const realRoot = realpathSync(rootInput);
  const root = realRoot;
  const context = loadProjectContext(root);
  const selected = new Set<string>();
  const requested = options.paths !== undefined && options.paths.length > 0 ? options.paths : ['.'];
  for (const path of requested) {
    const absolute = resolve(root, path);
    if (!existsSync(absolute)) {
      throw new Error(`migrate path not found: ${path}`);
    }
    let realRequested: string;
    try {
      realRequested = realpathSync(absolute);
    } catch {
      throw new Error(`migrate path not found: ${path}`);
    }
    if (!isInsideDirectory(realRoot, realRequested)) {
      throw new Error(`migrate path escapes project root: ${path}`);
    }
    collectFiles(absolute, selected);
  }
  const files = Array.from(selected).toSorted((left, right) =>
    relativePosix(root, left) < relativePosix(root, right) ? -1 : 1,
  );
  const originals = new Map<string, string>();
  for (const file of files) originals.set(file, readFileSync(file, 'utf8'));

  const changesByFile = new Map<string, MigrateChange[]>();
  const todosByFile = new Map<string, MigrateTodo[]>();
  const pendingComments = new Map<string, string[]>();
  const recordChange = (file: string, change: Omit<MigrateChange, 'file'>): void => {
    const list = changesByFile.get(file) ?? [];
    list.push({ file: relativePosix(root, file), ...change });
    changesByFile.set(file, list);
  };
  const recordTodo = (file: string, todo: Omit<MigrateTodo, 'file'>): void => {
    const list = todosByFile.get(file) ?? [];
    list.push({ file: relativePosix(root, file), ...todo });
    todosByFile.set(file, list);
  };

  // Local live components (from original sources, before any rewrite).
  const localComponents = scanLocalLiveComponents(context, originals);
  const textByFile = new Map<string, string>();
  const sidecarMigrations = new Map<string, ComponentSidecarMigration>();

  // Stage A — strip redundant globalThis prefixes; sidecar client-only fact is
  // read before the sidecar is removed.
  for (const file of files) {
    const original = originals.get(file)!;
    let sourceFile: ts.SourceFile | undefined;
    let clientOnly = false;
    if (original.includes('openElement')) {
      sourceFile = parse(file, original);
      try {
        const config = readIslandConfig(original, sourceFile);
        clientOnly = config?.ssr === false || config?.hydrate === 'only';
      } catch {
        clientOnly = false;
      }
    }
    const stripped = original.includes('globalThis')
      ? stripGlobalThis(
          file,
          original,
          clientOnly,
          (change) => recordChange(file, change),
          sourceFile ?? parse(file, original),
        )
      : original;
    textByFile.set(file, stripped);
  }

  // Stage B — sidecar migration.
  for (const file of files) {
    const source = textByFile.get(file)!;
    const result = migrateSidecarFile(
      file,
      relativePosix(root, file),
      source,
      (change) => recordChange(file, change),
      (todo) => recordTodo(file, todo),
    );
    textByFile.set(file, result.text);
    if (result.todoComments.length > 0) {
      pendingComments.set(file, result.todoComments);
    }
    if (result.migration !== null) sidecarMigrations.set(file, result.migration);
  }

  // Merge migrated components into the local live component map.
  const componentMap = new Map(localComponents);
  for (const migration of sidecarMigrations.values()) {
    const existing =
      componentMap.get(migration.tag) ?? componentMap.get(migration.deterministicTag);
    const exportName = existing?.exportName ?? 'default';
    const componentName = existing?.componentName ?? jsxIdentifier(migration.tag);
    const info: LocalComponentInfo = {
      file: migration.file,
      tag: migration.tag,
      exportName,
      componentName,
      hydrate: migration.hydrate,
      hydrateUnsupported: migration.hydrateUnsupported,
      migrated: true,
    };
    componentMap.set(migration.tag, info);
    if (migration.deterministicTag !== migration.tag) {
      componentMap.set(migration.deterministicTag, { ...info, tag: migration.deterministicTag });
    }
  }

  // Stage C — rewrite hand-written component tags in every selected source.
  const recordedHydrates = new Set<string>();
  for (const file of files) {
    const source = textByFile.get(file)!;
    const rewritten = rewriteHandWrittenTags({
      file,
      source,
      components: componentMap,
      recordChange: (change) => recordChange(file, change),
      recordHydrate: (componentFile) => recordedHydrates.add(componentFile),
    });
    textByFile.set(file, rewritten);
  }

  // A migrated sidecar's non-default hydrate that no call site encoded must
  // leave an explicit TODO rather than silently dropping the semantic.
  for (const migration of sidecarMigrations.values()) {
    if (migration.hydrate === 'load' || migration.hydrateUnsupported) continue;
    if (recordedHydrates.has(migration.file)) continue;
    const reason = `openElement.hydrate "${migration.hydrate}" could not be attached to a <${migration.tag}> call site`;
    const fix = `add hydrate="${migration.hydrate}" to every <${jsxIdentifier(migration.tag)} /> usage`;
    recordTodo(migration.file, {
      code: 'OE_MIGRATE_HYDRATE_CALLSITE',
      line: 1,
      column: 1,
      reason,
      fix,
      message: `TODO(openelement beta4): ${reason}. ${fix}`,
    });
    const comments = pendingComments.get(migration.file) ?? [];
    comments.push(`${reason}. ${fix}`);
    pendingComments.set(migration.file, comments);
  }
  for (const [file, comments] of pendingComments) {
    if (comments.length === 0) continue;
    const source = textByFile.get(file)!;
    const header = comments.map((comment) => `// TODO(openelement beta4): ${comment}`).join('\n');
    textByFile.set(file, `${header}\n${source}`);
  }

  const reportFiles: MigrateFileReport[] = [];
  const diffs: Array<{ file: string; diff: string }> = [];
  for (const file of files) {
    const before = originals.get(file)!;
    const after = textByFile.get(file)!;
    const relativeFile = relativePosix(root, file);
    const changes = changesByFile.get(file) ?? [];
    const todos = todosByFile.get(file) ?? [];
    if (before === after && changes.length === 0 && todos.length === 0) continue;
    if (changes.length > 0 || todos.length > 0) {
      reportFiles.push({ file: relativeFile, changes, todos });
    }
    if (before !== after) {
      diffs.push({ file: relativeFile, diff: unifiedDiff(relativeFile, before, after) });
      if (options.dryRun !== true) writeFileSync(file, after, 'utf8');
    }
  }
  return {
    report: { schemaVersion: MIGRATE_SCHEMA_VERSION, files: reportFiles },
    diffs,
  };
}

const MIGRATE_USAGE = [
  'Usage: openelement migrate beta4 [--dry-run] [--json] [paths...]',
  '',
  'Migrate a Beta 3 app to the Beta 4 authoring contract: remove openElement',
  'sidecars, add CSS imports, wrap shadow roots in <template shadowrootmode>,',
  'rewrite hand-written component tags to JSX imports, and strip redundant',
  'globalThis. prefixes.',
  '',
  'Options:',
  '  --dry-run              print a unified diff without writing files',
  '  --json                 print the stable openelement.migrate/1 JSON report',
  '  --help, -h             print this usage',
].join('\n');

/** CLI entry for `oe migrate beta4`. */
export function runMigrateCli(argv: readonly string[]): void {
  let parsed;
  try {
    parsed = parseCommandArgs(
      argv,
      {
        'dry-run': { type: 'boolean' },
        json: CLI_JSON_OPTION,
        help: CLI_HELP_OPTION,
      },
      true,
    );
  } catch (error) {
    reportCliUsageError(error, MIGRATE_USAGE);
    return;
  }
  if (parsed.values.help === true) {
    printCliHelp(MIGRATE_USAGE);
    return;
  }
  const positionals = parsed.positionals;
  if (positionals[0] !== 'beta4') {
    failCliUsage('migrate expects the target "beta4".', MIGRATE_USAGE);
    return;
  }
  let result: MigrateResult;
  try {
    result = migrateProject({
      root: process.cwd(),
      paths: positionals.slice(1),
      dryRun: parsed.values['dry-run'] === true,
    });
  } catch (error) {
    console.error(
      `[openelement] migrate: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
    return;
  }
  if (parsed.values.json === true) {
    console.log(JSON.stringify(result.report, null, 2));
    process.exitCode = 0;
    return;
  }
  if (parsed.values['dry-run'] === true) {
    for (const diff of result.diffs) process.stdout.write(diff.diff);
    process.exitCode = 0;
    return;
  }
  if (result.report.files.length === 0) {
    console.log('No changes.');
  } else {
    for (const file of result.report.files) {
      console.log(
        `Migrated ${file.file} (${file.changes.length} change(s), ${file.todos.length} TODO(s))`,
      );
    }
  }
  process.exitCode = 0;
}
