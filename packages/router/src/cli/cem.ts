/**
 * `oe cem [--out <path>] [--json]` — emit a standard Custom Elements Manifest
 * (CEM) for the project's live components (ADR-0207 §9, P6).
 *
 * The manifest reuses the canonical compiler liveness classifier, sidecar
 * reader and generated-element lane for tag/root/property facts, and walks the
 * parsed component AST (the same TypeScript parser the compiler uses) for
 * events, slots and CSS parts. Only live custom elements are emitted; static
 * server components (0 B JS, no custom-element registration) are omitted.
 */

import process from 'node:process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import ts from '@openelement/compiler/internal/typescript';
import { scanIslands } from '../vite/internal/ssg/island-scanner.ts';
import {
  dedupeCliDiagnostics,
  formatDiagnosticLine,
  hasErrorDiagnostic,
  partitionDiagnostics,
  type CliDiagnostic,
} from './diagnostics.ts';
import {
  analyzeComponentModule,
  createImportLivenessResolver,
  loadBuildLedgerContext,
  loadProjectContext,
  relativePosix,
  type ComponentModuleAnalysis,
  type ComponentReport,
  type ProjectContext,
} from './project-analysis.ts';

/** Standard CEM schema version emitted by `oe cem`. */
export const CEM_SCHEMA_VERSION = '1.0.0' as const;

export interface CemAttribute {
  readonly name: string;
  readonly fieldName?: string;
  readonly type?: { readonly text: string };
  readonly default?: string;
  readonly reflects?: boolean;
}

export interface CemProperty {
  readonly kind: 'field';
  readonly name: string;
  readonly type?: { readonly text: string };
  readonly privacy: 'public' | 'private' | 'protected';
  readonly default?: string;
  readonly attribute?: string | null;
  readonly reflects?: boolean;
}

export interface CemEvent {
  readonly name: string;
  readonly type: { readonly text: string };
}

export interface CemSlot {
  readonly name: string;
  readonly description?: string;
}

export interface CemCssPart {
  readonly name: string;
}

export interface CemDeclaration {
  readonly kind: 'custom-element';
  readonly customElement: true;
  readonly name: string;
  readonly tagName: string;
  readonly status: 'public' | 'internal';
  readonly privacy: 'public' | 'private';
  readonly visibility: 'public' | 'internal';
  readonly description?: string;
  readonly attributes: readonly CemAttribute[];
  readonly members: readonly CemProperty[];
  readonly properties: readonly CemProperty[];
  readonly events: readonly CemEvent[];
  readonly slots: readonly CemSlot[];
  readonly cssParts: readonly CemCssPart[];
  readonly openElement: {
    readonly liveness: 'live';
    readonly rootMode: string;
    readonly defaultHydrate: string;
    readonly formAssociated: boolean;
    readonly styles: readonly string[];
    readonly driver: {
      readonly tier: string;
      readonly factory: string | null;
      readonly reason: string | null;
    };
    readonly visibility: 'public' | 'internal';
    readonly status: 'public' | 'internal';
    readonly sidecar: boolean;
    readonly reason: string;
    readonly triggerLoc: {
      readonly file: string;
      readonly line: number;
      readonly column: number;
    };
  };
}

export interface CemModule {
  readonly kind: 'javascript-module';
  readonly path: string;
  readonly declarations: readonly CemDeclaration[];
  readonly exports: readonly CemModuleExport[];
}

export type CemModuleExport =
  | {
      readonly kind: 'js';
      readonly name: string;
      readonly declaration: { readonly name: string; readonly module: string };
    }
  | {
      readonly kind: 'custom-element-definition';
      readonly name: string;
      readonly declaration: { readonly name: string; readonly module: string };
    };

export interface CemManifest {
  readonly schemaVersion: typeof CEM_SCHEMA_VERSION;
  readonly packageName?: string;
  readonly version?: string;
  readonly modules: readonly CemModule[];
}

export interface CemBuildResult {
  readonly manifest: CemManifest;
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
}

// ─── Source AST metadata extraction ────────────────────────────────

interface PropertyFact {
  readonly name: string;
  readonly attribute: string | null;
  readonly type: string;
  readonly reflect: boolean;
  readonly defaultValue?: string;
}

function unwrapSourceExpression(expression: ts.Expression): ts.Expression {
  let current = expression;
  for (;;) {
    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    return current;
  }
}

function findComponentFunction(
  sourceFile: ts.SourceFile,
  report: ComponentReport,
): ts.FunctionLikeDeclaration | null {
  const matchesName = (name: string): boolean =>
    name === report.name || (report.name === 'default' && report.exportName === 'default');
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      if (statement.name !== undefined && matchesName(statement.name.text)) return statement;
      if (
        statement.name === undefined &&
        report.exportName === 'default' &&
        statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)
      ) {
        return statement;
      }
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !matchesName(declaration.name.text)) continue;
        const initializer = declaration.initializer;
        if (
          initializer !== undefined &&
          (ts.isArrowFunction(unwrapSourceExpression(initializer)) ||
            ts.isFunctionExpression(unwrapSourceExpression(initializer)))
        ) {
          return unwrapSourceExpression(initializer) as ts.ArrowFunction | ts.FunctionExpression;
        }
      }
      continue;
    }
    if (ts.isExportAssignment(statement) && report.exportName === 'default') {
      const expression = unwrapSourceExpression(statement.expression);
      if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return expression;
      if (ts.isIdentifier(expression)) {
        for (const candidate of sourceFile.statements) {
          if (ts.isFunctionDeclaration(candidate) && candidate.name?.text === expression.text) {
            return candidate;
          }
          if (ts.isVariableStatement(candidate)) {
            for (const declaration of candidate.declarationList.declarations) {
              if (
                ts.isIdentifier(declaration.name) &&
                declaration.name.text === expression.text &&
                declaration.initializer !== undefined &&
                (ts.isArrowFunction(unwrapSourceExpression(declaration.initializer)) ||
                  ts.isFunctionExpression(unwrapSourceExpression(declaration.initializer)))
              ) {
                return unwrapSourceExpression(declaration.initializer) as
                  | ts.ArrowFunction
                  | ts.FunctionExpression;
              }
            }
          }
        }
      }
    }
  }
  return null;
}

function jsxAttributeName(attribute: ts.JsxAttribute): string {
  return attribute.name.getText();
}

function staticJsxString(attribute: ts.JsxAttribute): string | undefined {
  const initializer = attribute.initializer;
  if (initializer === undefined) return undefined;
  if (ts.isStringLiteral(initializer)) return initializer.text;
  if (!ts.isJsxExpression(initializer) || initializer.expression === undefined) return undefined;
  const expression = unwrapSourceExpression(initializer.expression);
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    return expression.text;
  }
  return undefined;
}

interface ComponentAstFacts {
  readonly events: readonly { readonly name: string; readonly type: string }[];
  readonly slots: readonly { readonly name: string; readonly description?: string }[];
  readonly cssParts: readonly { readonly name: string }[];
}

function eventTypeFor(name: string): string {
  switch (name) {
    case 'click':
      return 'MouseEvent';
    case 'input':
      return 'InputEvent';
    case 'submit':
      return 'SubmitEvent';
    case 'change':
      return 'Event';
    case 'focus':
    case 'blur':
      return 'FocusEvent';
    case 'keydown':
    case 'keyup':
    case 'keypress':
      return 'KeyboardEvent';
    case 'pointerdown':
    case 'pointerup':
    case 'pointermove':
    case 'pointerover':
    case 'pointerout':
      return 'PointerEvent';
    default:
      return 'Event';
  }
}

function collectComponentAstFacts(
  sourceFile: ts.SourceFile,
  component: ts.FunctionLikeDeclaration,
): ComponentAstFacts {
  const eventNames = new Map<string, string>();
  const addEvent = (name: string): void => {
    if (name.length === 0 || eventNames.has(name)) return;
    eventNames.set(name, eventTypeFor(name));
  };
  const slotNames: string[] = [];
  const seenSlots = new Set<string>();
  const addSlot = (name: string): void => {
    if (seenSlots.has(name)) return;
    seenSlots.add(name);
    slotNames.push(name);
  };
  const cssParts: string[] = [];
  const seenParts = new Set<string>();
  const addPart = (name: string): void => {
    if (name.length === 0 || seenParts.has(name)) return;
    seenParts.add(name);
    cssParts.push(name);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (ts.isIdentifier(node.tagName) && node.tagName.text === 'slot') {
        let slotName: string | undefined;
        let dynamic = false;
        for (const property of node.attributes.properties) {
          if (!ts.isJsxAttribute(property) || jsxAttributeName(property) !== 'name') continue;
          slotName = staticJsxString(property);
          if (slotName === undefined) dynamic = true;
        }
        if (!dynamic) addSlot(slotName ?? '');
      }
      for (const property of node.attributes.properties) {
        if (!ts.isJsxAttribute(property)) continue;
        const attrName = jsxAttributeName(property);
        if (/^on[A-Z]/.test(attrName)) {
          const raw = attrName.slice(2);
          const eventName = raw.toLowerCase();
          addEvent(eventName);
        }
        if (attrName === 'part') {
          const value = staticJsxString(property);
          if (value !== undefined) {
            for (const name of value.trim().split(/\s+/)) addPart(name);
          }
        }
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrapSourceExpression(node.expression);
      if (ts.isIdentifier(callee) && callee.text === 'emit') {
        const first = node.arguments[0];
        if (first !== undefined) {
          const name = unwrapSourceExpression(first);
          if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
            addEvent(name.text);
          }
        }
      }
    }
    if (ts.isNewExpression(node)) {
      const callee = unwrapSourceExpression(node.expression);
      if (ts.isIdentifier(callee) && callee.text === 'CustomEvent') {
        const first = node.arguments?.[0];
        if (first !== undefined) {
          const name = unwrapSourceExpression(first);
          if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
            addEvent(name.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  if (component.body !== undefined) visit(component.body);
  const orderedSlots = slotNames.includes('')
    ? ['', ...slotNames.filter((name) => name !== '')]
    : slotNames;
  return {
    events: [...eventNames.entries()].map(([name, type]) => ({ name, type })),
    slots: orderedSlots.map((name) => ({
      name,
      ...(name === '' ? { description: 'Default slot' } : {}),
    })),
    cssParts: cssParts.map((name) => ({ name })),
  };
}

// ─── Property extraction (canonical descriptor first, AST fallback) ─

function parseEmittedDefault(raw: string): string | undefined {
  const trimmed = raw.trim().replace(/,$/, '');
  if (trimmed.length === 0) return undefined;
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    try {
      return JSON.parse(
        trimmed.startsWith("'") ? JSON.stringify(trimmed.slice(1, -1)) : trimmed,
      ) as string;
    } catch {
      return trimmed.replace(/^['"]|['"]$/g, '');
    }
  }
  if (trimmed === 'true' || trimmed === 'false' || trimmed === 'null') return trimmed;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return trimmed;
  return undefined;
}

function extractDescriptorProperties(compiledCode: string | null): PropertyFact[] | null {
  if (compiledCode === null) return null;
  const start = compiledCode.lastIndexOf('properties: [');
  if (start === -1) return null;
  const afterStart = compiledCode.slice(start + 'properties: ['.length);
  const end = afterStart.indexOf(']');
  if (end === -1) return null;
  const block = afterStart.slice(0, end);
  if (block.trim().length === 0) return [];
  const rowPattern =
    /^\{\s*name:\s*("(?:\\.|[^"\\])*")\s*,\s*attribute:\s*(null|"(?:\\.|[^"\\])*")\s*,\s*type:\s*"([^"]+)"\s*,\s*reflect:\s*(true|false)\s*,\s*default:\s*(.*?)\s*\},?$/;
  const facts: PropertyFact[] = [];
  for (const rawLine of block.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('{') || !line.includes('name:')) continue;
    const match = rowPattern.exec(line.replace(/,\s*$/, ''));
    if (match === null) continue;
    const name = JSON.parse(match[1]!) as string;
    const attribute = match[2] === 'null' ? null : (JSON.parse(match[2]!) as string);
    const type = match[3]!;
    const reflect = match[4] === 'true';
    const defaultValue = parseEmittedDefault(match[5]!);
    facts.push({
      name,
      attribute,
      type,
      reflect,
      ...(defaultValue === undefined ? {} : { defaultValue }),
    });
  }
  return facts;
}

function typeTextOfMember(member: ts.TypeElement, sourceFile: ts.SourceFile): string {
  const typeNode = ts.isPropertySignature(member) ? member.type : undefined;
  if (typeNode !== undefined) return typeNode.getText(sourceFile).trim();
  if (ts.isMethodSignature(member)) {
    return `(${member.parameters.map((parameter) => parameter.getText(sourceFile)).join(', ')}) => ${member.type?.getText(sourceFile) ?? 'unknown'}`;
  }
  return 'unknown';
}

function resolveLocalTypeOperand(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
): ts.TypeLiteralNode | ts.InterfaceDeclaration | null {
  if (ts.isTypeLiteralNode(typeNode)) return typeNode;
  if (!ts.isTypeReferenceNode(typeNode)) return null;
  const name = ts.isIdentifier(typeNode.typeName) ? typeNode.typeName.text : null;
  if (name === null) return null;
  for (const statement of sourceFile.statements) {
    if (ts.isTypeAliasDeclaration(statement) && statement.name.text === name) {
      const type = statement.type;
      if (ts.isTypeLiteralNode(type)) return type;
      return resolveLocalTypeOperand(type, sourceFile);
    }
    if (ts.isInterfaceDeclaration(statement) && statement.name.text === name) return statement;
  }
  return null;
}

function bindingDefaultMap(
  parameter: ts.ParameterDeclaration,
  sourceFile: ts.SourceFile,
): Map<string, string> {
  const result = new Map<string, string>();
  if (!ts.isObjectBindingPattern(parameter.name)) return result;
  for (const element of parameter.name.elements) {
    if (!ts.isIdentifier(element.name)) continue;
    if (element.initializer !== undefined) {
      result.set(element.name.text, element.initializer.getText(sourceFile).trim());
    }
  }
  return result;
}

function extractAstProperties(
  sourceFile: ts.SourceFile,
  component: ts.FunctionLikeDeclaration | null,
  sidecarProperties: Readonly<Record<string, unknown>> | undefined,
): PropertyFact[] {
  if (component === null) return [];
  const parameter = component.parameters[0];
  const astMembers = new Map<string, { type: string; optional: boolean; defaultValue?: string }>();
  if (parameter !== undefined) {
    const defaults = bindingDefaultMap(parameter, sourceFile);
    const typeNode = parameter.type;
    if (typeNode !== undefined) {
      const target = resolveLocalTypeOperand(typeNode, sourceFile);
      if (target !== null) {
        const members = ts.isTypeLiteralNode(target) ? target.members : target.members;
        for (const member of members) {
          if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member)) continue;
          if (!ts.isIdentifier(member.name) && !ts.isStringLiteral(member.name)) continue;
          const name = member.name.text;
          astMembers.set(name, {
            type: typeTextOfMember(member, sourceFile),
            optional: member.questionToken !== undefined,
            ...(defaults.has(name) ? { defaultValue: defaults.get(name) } : {}),
          });
        }
      }
    } else if (ts.isObjectBindingPattern(parameter.name)) {
      for (const element of parameter.name.elements) {
        if (!ts.isIdentifier(element.name)) continue;
        const name = element.name.text;
        astMembers.set(name, {
          type: 'unknown',
          optional: element.initializer !== undefined,
          ...(defaults.has(name) ? { defaultValue: defaults.get(name) } : {}),
        });
      }
    }
  }
  const sidecarNames = Object.keys(sidecarProperties ?? {});
  const names = [...new Set([...Object.keys(astMembers), ...sidecarNames])];
  return names.map((name) => {
    const config = sidecarProperties?.[name] as
      | {
          attribute?: unknown;
          reflect?: unknown;
          default?: unknown;
        }
      | undefined;
    const ast = astMembers.get(name);
    const rawType = ast?.type ?? 'unknown';
    const type =
      rawType === 'string' || rawType === 'number' || rawType === 'boolean' || rawType === 'unknown'
        ? rawType
        : rawType.includes('[]') || rawType.startsWith('Array<')
          ? 'array'
          : rawType.startsWith('{') || rawType.startsWith('Record<')
            ? 'object'
            : rawType;
    const attribute =
      config?.attribute === false
        ? null
        : typeof config?.attribute === 'string'
          ? config.attribute.toLowerCase()
          : name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    let defaultValue: string | undefined = ast?.defaultValue;
    if (defaultValue === undefined && config?.default !== undefined) {
      defaultValue =
        typeof config.default === 'string' ? config.default : JSON.stringify(config.default);
    }
    return {
      name,
      attribute,
      type,
      reflect: config?.reflect === true,
      ...(defaultValue === undefined ? {} : { defaultValue }),
    };
  });
}

function extractProperties(
  analysis: ComponentModuleAnalysis,
  report: ComponentReport,
  componentNode: ts.FunctionLikeDeclaration | null,
): PropertyFact[] {
  const descriptor = extractDescriptorProperties(analysis.compiled?.code ?? null);
  if (descriptor !== null) return descriptor;
  const sidecarProperties = analysis.sidecar?.properties as
    | Readonly<Record<string, unknown>>
    | undefined;
  return extractAstProperties(analysis.sourceFile, componentNode, sidecarProperties);
}

function visibilityOf(relativeFile: string, report: ComponentReport): 'public' | 'internal' {
  const segments = relativeFile.split('/');
  if (segments.includes('internal')) return 'internal';
  if (report.exportName.startsWith('_') || report.name.startsWith('_')) return 'internal';
  return 'public';
}

function buildDeclaration(
  analysis: ComponentModuleAnalysis,
  report: ComponentReport,
): CemDeclaration {
  const componentNode = findComponentFunction(analysis.sourceFile, report);
  const astFacts =
    componentNode === null
      ? { events: [], slots: [], cssParts: [] }
      : collectComponentAstFacts(analysis.sourceFile, componentNode);
  const properties = extractProperties(analysis, report, componentNode);
  const attributes: CemAttribute[] = [];
  const members: CemProperty[] = [];
  const flatProperties: CemProperty[] = [];
  for (const property of properties) {
    const type = { text: property.type };
    const member: CemProperty = {
      kind: 'field',
      name: property.name,
      type,
      privacy: property.name.startsWith('_') ? 'private' : 'public',
      attribute: property.attribute,
      ...(property.reflect ? { reflects: true } : {}),
      ...(property.defaultValue === undefined ? {} : { default: property.defaultValue }),
    };
    members.push(member);
    flatProperties.push(member);
    if (property.attribute !== null) {
      attributes.push({
        name: property.attribute,
        fieldName: property.name,
        type,
        ...(property.reflect ? { reflects: true } : {}),
        ...(property.defaultValue === undefined ? {} : { default: property.defaultValue }),
      });
    }
  }
  const visibility = visibilityOf(analysis.relativeFile, report);
  return {
    kind: 'custom-element',
    customElement: true,
    name: report.name,
    tagName: report.tag,
    status: visibility,
    privacy: visibility === 'public' ? 'public' : 'private',
    visibility,
    attributes,
    members,
    properties: flatProperties,
    events: astFacts.events.map((event) => ({ name: event.name, type: { text: event.type } })),
    slots: astFacts.slots,
    cssParts: astFacts.cssParts,
    openElement: {
      liveness: 'live',
      rootMode: report.rootMode,
      defaultHydrate: report.defaultHydrate,
      formAssociated: report.formAssociated,
      styles: [...report.styles],
      driver: {
        tier: report.driver.tier,
        factory: report.driver.factory,
        reason: report.driver.reason,
      },
      visibility,
      status: visibility,
      sidecar: report.sidecar,
      reason: report.reason,
      triggerLoc: report.triggerLoc,
    },
  };
}

function buildModule(
  analysis: ComponentModuleAnalysis,
  liveReports: readonly ComponentReport[],
): CemModule {
  const declarations = liveReports.map((report) => buildDeclaration(analysis, report));
  const exports: CemModuleExport[] = [];
  for (const [index, declaration] of declarations.entries()) {
    const report = liveReports[index]!;
    exports.push({
      kind: 'js',
      name: report.exportName,
      declaration: { name: declaration.name, module: analysis.relativeFile },
    });
    exports.push({
      kind: 'custom-element-definition',
      name: declaration.tagName,
      declaration: { name: declaration.name, module: analysis.relativeFile },
    });
  }
  return {
    kind: 'javascript-module',
    path: analysis.relativeFile,
    declarations,
    exports,
  };
}

export interface BuildCemOptions {
  readonly root?: string;
}

async function analyzeCemModules(context: ProjectContext): Promise<{
  readonly analyses: readonly ComponentModuleAnalysis[];
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
}> {
  const resolver = createImportLivenessResolver();
  const ledger = loadBuildLedgerContext(context.root);
  const analyses: ComponentModuleAnalysis[] = [];
  const diagnostics: CliDiagnostic[] = [];
  const warnings: CliDiagnostic[] = [];
  let files: readonly string[] = [];
  try {
    files = await scanIslands(context.componentsDirAbs);
  } catch {
    files = [];
  }
  for (const relativeFile of files) {
    const absolute = resolve(context.componentsDirAbs, relativeFile);
    const analysis = analyzeComponentModule(absolute, context, { resolver, ledger });
    if (analysis === null) continue;
    analyses.push(analysis);
    diagnostics.push(...analysis.moduleDiagnostics);
    warnings.push(...analysis.moduleWarnings);
  }
  return {
    analyses: analyses.sort((left, right) => left.relativeFile.localeCompare(right.relativeFile)),
    diagnostics: dedupeCliDiagnostics(diagnostics),
    warnings: dedupeCliDiagnostics(warnings),
  };
}

/** Build the Custom Elements Manifest for the project's live components. */
export async function buildCemManifest(options: BuildCemOptions = {}): Promise<CemBuildResult> {
  const context = loadProjectContext(options.root ?? process.cwd());
  const analyzed = await analyzeCemModules(context);
  const modules: CemModule[] = [];
  for (const analysis of analyzed.analyses) {
    const liveReports = analysis.reports.filter((report) => report.liveness === 'live');
    if (liveReports.length === 0) continue;
    modules.push(buildModule(analysis, liveReports));
  }
  const manifest: CemManifest = {
    schemaVersion: CEM_SCHEMA_VERSION,
    ...(context.packageJson?.name === null || context.packageJson === null
      ? {}
      : { packageName: context.packageJson.name }),
    ...(context.packageJson?.version === null || context.packageJson === null
      ? {}
      : { version: context.packageJson.version }),
    modules,
  };
  return {
    manifest,
    diagnostics: analyzed.diagnostics,
    warnings: analyzed.warnings,
  };
}

// ─── CLI ────────────────────────────────────────────────────────────

const CEM_USAGE = [
  'Usage: openelement cem [--out <path>] [--json]',
  '',
  'Emit a standard Custom Elements Manifest (schemaVersion 2.1.0) for every',
  'live component in the project.',
  '',
  'Options:',
  '  --out <path>           write the manifest to <path> (default: custom-elements.json)',
  '  --json                 print the manifest JSON to stdout',
  '  --help, -h             print this usage',
].join('\n');

function parseCemArgs(argv: readonly string[]): {
  readonly json: boolean;
  readonly help: boolean;
  readonly out?: string;
} {
  const parsed = parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      out: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (parsed.values.out !== undefined && parsed.values.out.length === 0) {
    throw new Error('--out requires a file path');
  }
  return {
    json: parsed.values.json === true,
    help: parsed.values.help === true,
    ...(parsed.values.out === undefined ? {} : { out: parsed.values.out }),
  };
}

/** CLI entry for `oe cem`. */
export async function runCemCli(argv: readonly string[]): Promise<void> {
  let parsed: ReturnType<typeof parseCemArgs>;
  try {
    parsed = parseCemArgs(argv);
  } catch (error) {
    console.error(
      `[openelement] ${error instanceof Error ? error.message : String(error)}\n\n${CEM_USAGE}`,
    );
    process.exitCode = 2;
    return;
  }
  if (parsed.help) {
    console.log(CEM_USAGE);
    process.exitCode = 0;
    return;
  }
  const root = process.cwd();
  const result = await buildCemManifest({ root });
  const allIssues = dedupeCliDiagnostics([...result.diagnostics, ...result.warnings]);
  const partitioned = partitionDiagnostics(allIssues);
  const hasErrors = hasErrorDiagnostic(partitioned.diagnostics);

  const writeTarget =
    parsed.out !== undefined
      ? parsed.out === '-'
        ? null
        : isAbsolute(parsed.out)
          ? parsed.out
          : resolve(root, parsed.out)
      : resolve(root, 'custom-elements.json');
  if (writeTarget !== null) {
    mkdirSync(dirname(writeTarget), { recursive: true });
    writeFileSync(writeTarget, `${JSON.stringify(result.manifest, null, 2)}\n`, 'utf8');
  }
  if (parsed.json || parsed.out === '-') {
    console.log(JSON.stringify(result.manifest, null, 2));
  } else if (writeTarget !== null) {
    const componentCount = result.manifest.modules.reduce(
      (total, module) => total + module.declarations.length,
      0,
    );
    console.log(
      `Wrote ${relativePosix(root, writeTarget)} (${componentCount} live component(s), ` +
        `${result.manifest.modules.length} module(s))`,
    );
  }
  for (const issue of allIssues) console.error(formatDiagnosticLine(issue));
  process.exitCode = hasErrors ? 1 : 0;
}
