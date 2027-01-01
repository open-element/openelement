/**
 * ADR-0207 §2 — automatic, explainable and fail-closed liveness inference.
 *
 * One semantic classifier reads an authored module and classifies every
 * exported component function (default or named) as live or static:
 *
 * - live triggers: reactive primitives, lifecycle/DOM intrinsics, JSX event
 *   handlers, `ref`/ref attributes, composition of a live component, and a
 *   native `<template shadowrootmode="open|closed">` root;
 * - static: none of the above — erased to a server component with no host
 *   custom-element tag and 0 B client JS;
 * - fail-closed: an unprovable dynamic JSX spread on an intrinsic element (or
 *   a dynamic component tag) is a located error (`code`, `loc`, `reason`,
 *   `fix`) instead of a silent static guess.
 *
 * The same pass also reads the native DSD root contract and the module's
 * side-effect CSS imports, and reports the Beta 4 deprecation warning for the
 * legacy `export const openElement` sidecar.
 */

import ts from 'typescript';
import type { RootMode } from '@openelement/protocol/part-program';
import { isComponentTag } from './attribute-classification.ts';
import { diagnosticAt, type CompilerDiagnostic } from './diagnostics/index.ts';
import { islandPolicyObjectLiteral } from './island-policy-statement.ts';
import { unwrapExpression } from './scope-resolution-contract.ts';
import {
  analyzeComponentPropsContract,
  reservedHydratePropDiagnostic,
  type ComponentPropsContractFact,
} from './component-jsx.ts';
import { deriveDeterministicTag } from './component-tag.ts';

/** Stable codes owned by the liveness classifier. */
export const COMPONENT_LIVENESS_DIAGNOSTIC = {
  /** Liveness cannot be proven statically (unknown spread / dynamic tag). */
  UNPROVABLE: 'OEC9050',
  /** The legacy `openElement` sidecar is deprecated in Beta 4. */
  SIDECAR_DEPRECATED: 'OEC9051',
  /** A root `<template shadowrootmode>` declaration cannot be read statically. */
  DSD_ROOT_INVALID: 'OEC9052',
  /** A live component declares a user prop named `hydrate`. */
  RESERVED_HYDRATE_PROP: 'OEC9053',
  /** A call-site `hydrate` value is not one of load/idle/visible/only. */
  HYDRATE_INVALID: 'OEC9054',
  /** A prop crossing the server → live island boundary is not serializable. */
  NON_SERIALIZABLE_PROP: 'OEC9055',
  /** Two files derive the same deterministic short tag. */
  TAG_COLLISION: 'OEC9056',
  /** A live component import could not be resolved to metadata. */
  COMPONENT_IMPORT_UNRESOLVED: 'OEC9057',
  /** A hand-written lowercase island tag is deprecated in Beta 4. */
  LEGACY_TAG_DEPRECATED: 'OEC9058',
} as const;

export type ComponentLiveness = 'live' | 'static';
export type LivenessRootMode = RootMode;

export interface ComponentLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface NativeDsdRootFacts {
  readonly mode: 'open' | 'closed';
  readonly delegatesFocus: boolean;
  readonly clonable: boolean;
  readonly serializable: boolean;
  readonly node: ts.JsxElement | ts.JsxSelfClosingElement;
  readonly rootLoc: ComponentLocation;
}

export interface ComponentLivenessFact {
  /** The module file the component was classified in. */
  readonly file: string;
  /** The function's local name (`default` for an anonymous default export). */
  readonly name: string;
  /** The module export the component is reached by (`default` or its name). */
  readonly exportName: string;
  readonly liveness: ComponentLiveness;
  readonly reason: string;
  readonly triggerLoc: ComponentLocation;
  readonly rootMode: LivenessRootMode;
  readonly defaultHydrate: 'load' | 'idle' | 'visible' | 'only' | 'media' | 'none';
  readonly formAssociated: boolean;
  readonly sidecar: boolean;
  /** ADR-0207 §5: deterministic short tag for this in-app live component. */
  readonly generatedTag?: string;
  /** ADR-0207 §5: props contract facts for the build ledger / oe explain. */
  readonly propsContract?: ComponentPropsContractFact;
  readonly dsd?: {
    readonly delegatesFocus: boolean;
    readonly clonable: boolean;
    readonly serializable: boolean;
  };
}

export interface ModuleLivenessOptions {
  /** File name used in locations; defaults to `sourceFile.fileName`. */
  readonly file?: string;
  /** Already-parsed source file (the scan pass owns the parse memo). */
  readonly sourceFile?: ts.SourceFile;
  /**
   * Host-resolved liveness for an imported component. `undefined` means the
   * host has no metadata; the composition is then conservatively not a live
   * trigger (the second-level module-boundary analysis lives in the host).
   */
  readonly isImportedComponentLive?: (
    specifier: string,
    importedName: string,
    fromFile?: string,
  ) => boolean | undefined;
}

export interface ModuleLivenessAnalysis {
  readonly components: readonly ComponentLivenessFact[];
  readonly diagnostics: readonly CompilerDiagnostic[];
  readonly warnings: readonly CompilerDiagnostic[];
}

const REACTIVE_PRIMITIVES: ReadonlySet<string> = new Set([
  'signal',
  'computed',
  'effect',
  'batch',
  'untrack',
]);

const LIFECYCLE_INTRINSICS: ReadonlySet<string> = new Set([
  'onConnect',
  'onDispose',
  'onError',
  'onPropertyChange',
  'ref',
  'useHost',
  'useFormInternals',
  'emit',
  'provideContext',
  'useContext',
]);

interface ImportBinding {
  readonly specifier: string;
  readonly imported: string;
  readonly form: 'named' | 'default' | 'namespace';
  readonly typeOnly: boolean;
}

interface ExportedComponent {
  readonly name: string;
  readonly exportName: string;
  readonly node: ts.FunctionLikeDeclaration;
}

interface ComponentInfo {
  readonly name: string;
  readonly node: ts.FunctionLikeDeclaration;
  readonly exports: string[];
  readonly propsParameter: string | null;
  readonly dsd: NativeDsdRootFacts | null;
  readonly triggers: Array<{
    readonly kind: 'reactive' | 'lifecycle' | 'event' | 'ref' | 'composition' | 'dsd';
    readonly reason: string;
    readonly node: ts.Node;
    readonly edge?: string;
  }>;
  readonly diagnostics: CompilerDiagnostic[];
  formAssociated: boolean;
}

function locationOf(file: string, sourceFile: ts.SourceFile, node: ts.Node): ComponentLocation {
  const start = node.getStart(sourceFile);
  const position = sourceFile.getLineAndCharacterOfPosition(start);
  return { file, line: position.line + 1, column: position.character + 1 };
}

function locatedDiagnostic(
  sourceFile: ts.SourceFile,
  file: string,
  node: ts.Node,
  code: string,
  reason: string,
  fix: string,
  severity: 'error' | 'warning' = 'error',
): CompilerDiagnostic {
  const base = diagnosticAt(sourceFile, node, code, `${reason}; fix: ${fix}`);
  return {
    ...base,
    severity,
    reason,
    fix,
    loc: { file, line: base.line, column: base.character },
  };
}

function isJsxLikeExpression(expression: ts.Expression): boolean {
  const value = unwrapExpression(expression);
  if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value)) {
    return true;
  }
  if (ts.isConditionalExpression(value)) {
    return isJsxLikeExpression(value.whenTrue) || isJsxLikeExpression(value.whenFalse);
  }
  if (ts.isParenthesizedExpression(value)) return isJsxLikeExpression(value.expression);
  return false;
}

function returnsJsxInStatements(statements: readonly ts.Statement[]): boolean {
  for (const statement of statements) {
    if (ts.isReturnStatement(statement)) {
      if (statement.expression !== undefined && isJsxLikeExpression(statement.expression)) {
        return true;
      }
      continue;
    }
    if (ts.isBlock(statement) && returnsJsxInStatements(statement.statements)) return true;
    if (
      ts.isIfStatement(statement) &&
      (returnsJsxInStatements([statement.thenStatement]) ||
        (statement.elseStatement !== undefined &&
          returnsJsxInStatements([statement.elseStatement])))
    ) {
      return true;
    }
  }
  return false;
}

function functionReturnsJsx(node: ts.FunctionLikeDeclaration): boolean {
  const body = node.body;
  if (body === undefined) return false;
  if (ts.isBlock(body)) return returnsJsxInStatements(body.statements);
  return isJsxLikeExpression(body);
}

function componentNameOf(node: ts.FunctionLikeDeclaration, fallback: string): string {
  if (ts.isFunctionDeclaration(node) && node.name !== undefined) return node.name.text;
  if (ts.isFunctionExpression(node) && node.name !== undefined) return node.name.text;
  return fallback;
}

function collectImports(sourceFile: ts.SourceFile): Map<string, ImportBinding> {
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

function localComponents(sourceFile: ts.SourceFile): Map<string, ts.FunctionLikeDeclaration> {
  const components = new Map<string, ts.FunctionLikeDeclaration>();
  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      statement.body !== undefined &&
      functionReturnsJsx(statement)
    ) {
      components.set(statement.name.text, statement);
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue;
      const initializer = declaration.initializer;
      if (
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) &&
        functionReturnsJsx(initializer)
      ) {
        components.set(declaration.name.text, initializer);
      }
    }
  }
  return components;
}

function exportedComponents(
  sourceFile: ts.SourceFile,
  local: ReadonlyMap<string, ts.FunctionLikeDeclaration>,
): ExportedComponent[] {
  const result: ExportedComponent[] = [];
  const seen = new Set<string>();
  const add = (name: string, exportName: string, node: ts.FunctionLikeDeclaration): void => {
    const key = `${exportName}:${node.pos}:${node.end}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push({ name, exportName, node });
  };
  for (const statement of sourceFile.statements) {
    const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
    const isExported = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
    if (ts.isFunctionDeclaration(statement)) {
      if (!isExported || statement.body === undefined || !functionReturnsJsx(statement)) continue;
      const name = componentNameOf(statement, 'default');
      add(name, isDefault ? 'default' : name, statement);
      continue;
    }
    if (ts.isVariableStatement(statement) && isExported) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const initializer = declaration.initializer;
        if (
          initializer !== undefined &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) &&
          functionReturnsJsx(initializer)
        ) {
          add(declaration.name.text, declaration.name.text, initializer);
        }
      }
      continue;
    }
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const expression = unwrapExpression(statement.expression);
      if (ts.isIdentifier(expression)) {
        const localNode = local.get(expression.text);
        if (localNode !== undefined) add(expression.text, 'default', localNode);
        continue;
      }
      if (
        (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) &&
        functionReturnsJsx(expression)
      ) {
        add(componentNameOf(expression, 'default'), 'default', expression);
      }
      continue;
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause !== undefined) {
      if (!ts.isNamedExports(statement.exportClause)) continue;
      if (statement.moduleSpecifier !== undefined) continue;
      for (const element of statement.exportClause.elements) {
        const localName = (element.propertyName ?? element.name).text;
        const exportName = element.name.text;
        const localNode = local.get(localName);
        if (localNode !== undefined) add(localName, exportName, localNode);
      }
    }
  }
  return result;
}

function staticAttribute(
  sourceFile: ts.SourceFile,
  attribute: ts.JsxAttribute,
):
  | { readonly kind: 'absent' }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'dynamic' } {
  const initializer = attribute.initializer;
  if (initializer === undefined) return { kind: 'boolean', value: true };
  if (ts.isStringLiteral(initializer)) return { kind: 'string', value: initializer.text };
  if (!ts.isJsxExpression(initializer) || initializer.expression === undefined) {
    return { kind: 'absent' };
  }
  const expression = unwrapExpression(initializer.expression);
  if (expression.kind === ts.SyntaxKind.TrueKeyword) return { kind: 'boolean', value: true };
  if (expression.kind === ts.SyntaxKind.FalseKeyword) return { kind: 'boolean', value: false };
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    return { kind: 'string', value: expression.text };
  }
  return { kind: 'dynamic' };
}

interface RootReturnFacts {
  readonly jsx: Array<ts.JsxElement | ts.JsxSelfClosingElement>;
  readonly unreadable: boolean;
}

function collectReturnJsx(sourceFile: ts.SourceFile, node: ts.Node, out: RootReturnFacts): void {
  if (
    node !== undefined &&
    ts.isFunctionLike(node) &&
    !ts.isFunctionDeclaration(node) &&
    !ts.isMethodDeclaration(node)
  ) {
    // Nested callbacks are not the component's root return.
    return;
  }
  if (ts.isReturnStatement(node)) {
    if (node.expression === undefined) return;
    const expression = unwrapExpression(node.expression);
    if (ts.isJsxElement(expression) || ts.isJsxSelfClosingElement(expression)) {
      out.jsx.push(expression);
    } else if (ts.isConditionalExpression(expression)) {
      for (const branch of [expression.whenTrue, expression.whenFalse]) {
        const unwrapped = unwrapExpression(branch);
        if (ts.isJsxElement(unwrapped) || ts.isJsxSelfClosingElement(unwrapped)) {
          out.jsx.push(unwrapped);
        }
      }
    }
    return;
  }
  if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    return;
  }
  ts.forEachChild(node, (child) => collectReturnJsx(sourceFile, child, out));
}

function rootJsxElements(
  node: ts.FunctionLikeDeclaration,
  sourceFile: ts.SourceFile,
): Array<ts.JsxElement | ts.JsxSelfClosingElement> {
  const body = node.body;
  if (body === undefined) return [];
  if (!ts.isBlock(body)) {
    const expression = unwrapExpression(body);
    if (ts.isJsxElement(expression) || ts.isJsxSelfClosingElement(expression)) {
      return [expression];
    }
    if (ts.isConditionalExpression(expression)) {
      const result: Array<ts.JsxElement | ts.JsxSelfClosingElement> = [];
      for (const branch of [expression.whenTrue, expression.whenFalse]) {
        const unwrapped = unwrapExpression(branch);
        if (ts.isJsxElement(unwrapped) || ts.isJsxSelfClosingElement(unwrapped)) {
          result.push(unwrapped);
        }
      }
      return result;
    }
    return [];
  }
  const facts: RootReturnFacts = { jsx: [], unreadable: false };
  for (const statement of body.statements) {
    collectReturnJsx(sourceFile, statement, facts);
  }
  return facts.jsx;
}

function templateAttribute(
  opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  name: string,
): ts.JsxAttribute | null {
  let found: ts.JsxAttribute | null = null;
  for (const property of opening.attributes.properties) {
    if (!ts.isJsxAttribute(property)) continue;
    if (property.name.getText().toLowerCase() === name) found = property;
  }
  return found;
}

/**
 * Read the native DSD root contract of one component. Only a ROOT
 * `<template shadowrootmode="open|closed">` triggers Shadow DOM; an ordinary
 * `<template>` (or one nested inside another element) stays an HTML template.
 */
export function detectNativeDsdRoot(
  sourceFile: ts.SourceFile,
  node: ts.FunctionLikeDeclaration,
  file: string = sourceFile.fileName,
):
  | { readonly kind: 'none' }
  | { readonly kind: 'root'; readonly root: NativeDsdRootFacts }
  | { readonly kind: 'refused'; readonly diagnostics: readonly CompilerDiagnostic[] } {
  const roots = rootJsxElements(node, sourceFile);
  if (roots.length === 0) return { kind: 'none' };
  const templates = roots.filter((root) => {
    const opening = ts.isJsxElement(root) ? root.openingElement : root;
    return ts.isIdentifier(opening.tagName) && opening.tagName.text === 'template';
  });
  if (templates.length === 0) return { kind: 'none' };
  const diagnostics: CompilerDiagnostic[] = [];
  let root: NativeDsdRootFacts | null = null;
  for (const template of templates) {
    const opening = ts.isJsxElement(template) ? template.openingElement : template;
    const modeAttr = templateAttribute(opening, 'shadowrootmode');
    if (modeAttr === null) continue;
    const mode = staticAttribute(sourceFile, modeAttr);
    if (mode.kind !== 'string' || (mode.value !== 'open' && mode.value !== 'closed')) {
      diagnostics.push(
        locatedDiagnostic(
          sourceFile,
          file,
          modeAttr,
          COMPONENT_LIVENESS_DIAGNOSTIC.DSD_ROOT_INVALID,
          `the root <template> shadowrootmode must be the static literal "open" or "closed", got ${
            mode.kind === 'string' ? `"${mode.value}"` : 'a dynamic value'
          }`,
          'write <template shadowrootmode="open"> or <template shadowrootmode="closed"> as the component root',
        ),
      );
      continue;
    }
    const booleanOption = (name: string, attr: ts.JsxAttribute | null): boolean | null => {
      if (attr === null) return false;
      const value = staticAttribute(sourceFile, attr);
      const parsed = parseDsdBoolean(value);
      if (parsed === null) {
        diagnostics.push(
          locatedDiagnostic(
            sourceFile,
            file,
            attr,
            COMPONENT_LIVENESS_DIAGNOSTIC.DSD_ROOT_INVALID,
            `the root <template> ${name} attribute must be a static boolean`,
            `write ${name} or ${name}={true}`,
          ),
        );
        return null;
      }
      return parsed;
    };
    const delegatesFocus = booleanOption(
      'shadowrootdelegatesfocus',
      templateAttribute(opening, 'shadowrootdelegatesfocus'),
    );
    const clonable = booleanOption(
      'shadowrootclonable',
      templateAttribute(opening, 'shadowrootclonable'),
    );
    const serializable = booleanOption(
      'shadowrootserializable',
      templateAttribute(opening, 'shadowrootserializable'),
    );
    if (delegatesFocus === null || clonable === null || serializable === null) continue;
    if (root === null) {
      root = {
        mode: mode.value,
        delegatesFocus,
        clonable,
        serializable,
        node: template,
        rootLoc: locationOf(file, sourceFile, opening.tagName),
      };
    }
  }
  if (diagnostics.length > 0) return { kind: 'refused', diagnostics };
  return root === null ? { kind: 'none' } : { kind: 'root', root };
}

function parseDsdBoolean(
  value:
    | { readonly kind: 'absent' }
    | { readonly kind: 'boolean'; readonly value: boolean }
    | { readonly kind: 'string'; readonly value: string }
    | { readonly kind: 'dynamic' },
): boolean | null {
  if (value.kind === 'boolean') return value.value;
  if (value.kind === 'string') {
    if (value.value === 'true' || value.value === '') return true;
    if (value.value === 'false') return false;
    return true;
  }
  if (value.kind === 'absent') return false;
  return null;
}

/** Static side-effect CSS imports (`import './hero.css'`) in authored order. */
export function collectSideEffectCssImports(sourceFile: ts.SourceFile): string[] {
  const specifiers: string[] = [];
  const seen = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (statement.importClause !== undefined) continue;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
    if (!specifier.toLowerCase().endsWith('.css')) continue;
    if (seen.has(specifier)) continue;
    seen.add(specifier);
    specifiers.push(specifier);
  }
  return specifiers;
}

function sidecarFacts(sourceFile: ts.SourceFile): {
  readonly present: boolean;
  readonly root: 'light' | 'shadow' | 'closed' | undefined;
  readonly hydrate: string | undefined;
  readonly formAssociated: boolean;
  readonly node: ts.Node | undefined;
} {
  const object = islandPolicyObjectLiteral(sourceFile);
  if (object === null) {
    return {
      present: false,
      root: undefined,
      hydrate: undefined,
      formAssociated: false,
      node: undefined,
    };
  }
  let root: 'light' | 'shadow' | 'closed' | undefined;
  let hydrate: string | undefined;
  let formAssociated = false;
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const name = ts.isIdentifier(property.name)
      ? property.name.text
      : ts.isStringLiteral(property.name)
        ? property.name.text
        : null;
    if (name === 'root') {
      const value = unwrapExpression(property.initializer);
      if (
        ts.isStringLiteral(value) &&
        (value.text === 'light' || value.text === 'shadow' || value.text === 'closed')
      ) {
        root = value.text;
      }
    } else if (name === 'hydrate') {
      const value = unwrapExpression(property.initializer);
      if (ts.isStringLiteral(value)) hydrate = value.text;
    } else if (name === 'formAssociated') {
      const value = unwrapExpression(property.initializer);
      formAssociated = value.kind === ts.SyntaxKind.TrueKeyword;
    }
  }
  let node: ts.Node | undefined;
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === 'openElement') {
        node = declaration.name;
      }
    }
  }
  return { present: true, root, hydrate, formAssociated, node };
}

function sidecarDeprecation(sourceFile: ts.SourceFile, file: string): CompilerDiagnostic | null {
  const facts = sidecarFacts(sourceFile);
  if (!facts.present) return null;
  const node = facts.node ?? islandPolicyObjectLiteral(sourceFile)!;
  return locatedDiagnostic(
    sourceFile,
    file,
    node,
    COMPONENT_LIVENESS_DIAGNOSTIC.SIDECAR_DEPRECATED,
    'export const openElement is deprecated in Beta 4 (ADR-0207); sidecar-free components ' +
      'declare styles with `import "./x.css"`, Shadow DOM with <template shadowrootmode="open">, ' +
      'and hydration at the call site',
    'remove the openElement sidecar and run the Beta 4 codemod (ADR-0207 migration)',
    'warning',
  );
}

interface ComponentAnalysisContext {
  readonly sourceFile: ts.SourceFile;
  readonly file: string;
  readonly imports: ReadonlyMap<string, ImportBinding>;
  readonly localComponents: ReadonlyMap<string, ts.FunctionLikeDeclaration>;
  readonly isImportedComponentLive:
    | ((specifier: string, importedName: string, fromFile?: string) => boolean | undefined)
    | undefined;
}

function isIntrinsicTag(tagName: ts.JsxTagNameExpression): boolean {
  if (!ts.isIdentifier(tagName)) return false;
  return !isComponentTag(tagName.text);
}

function analyzeComponent(
  context: ComponentAnalysisContext,
  node: ts.FunctionLikeDeclaration,
  name: string,
): ComponentInfo {
  const { sourceFile, file } = context;
  const triggers: ComponentInfo['triggers'] = [];
  const diagnostics: CompilerDiagnostic[] = [];
  let formAssociated = false;
  const propsParameter =
    node.parameters[0] !== undefined && ts.isIdentifier(node.parameters[0].name)
      ? node.parameters[0].name.text
      : null;
  // Identifiers that can never be statically resolved as a component tag:
  // parameters, local variables, and non-component module declarations.
  const nonComponentBindings = new Set<string>();
  for (const parameter of node.parameters) {
    if (ts.isIdentifier(parameter.name)) nonComponentBindings.add(parameter.name.text);
    else if (
      ts.isObjectBindingPattern(parameter.name) ||
      ts.isArrayBindingPattern(parameter.name)
    ) {
      for (const element of parameter.name.elements) {
        if (ts.isBindingElement(element) && ts.isIdentifier(element.name)) {
          nonComponentBindings.add(element.name.text);
        }
      }
    }
  }
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        if (context.localComponents.has(declaration.name.text)) continue;
        nonComponentBindings.add(declaration.name.text);
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name !== undefined &&
      !context.localComponents.has(statement.name.text)
    ) {
      nonComponentBindings.add(statement.name.text);
    }
  }
  const localObjects = new Map<string, ts.Expression>();
  const collectLocalObjects = (scope: ts.Node): void => {
    if (!ts.isBlock(scope)) return;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) nonComponentBindings.add(declaration.name.text);
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer !== undefined &&
          ts.isObjectLiteralExpression(unwrapExpression(declaration.initializer))
        ) {
          localObjects.set(declaration.name.text, declaration.initializer);
        }
      }
    }
  };
  if (node.body !== undefined) collectLocalObjects(node.body);
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.initializer !== undefined &&
        ts.isObjectLiteralExpression(unwrapExpression(declaration.initializer)) &&
        !localObjects.has(declaration.name.text)
      ) {
        localObjects.set(declaration.name.text, declaration.initializer);
      }
    }
  }
  const checkObjectSpread = (object: ts.ObjectLiteralExpression, spreadNode: ts.Node): void => {
    for (const property of object.properties) {
      if (ts.isSpreadAssignment(property)) {
        const inner = unwrapExpression(property.expression);
        if (!ts.isIdentifier(inner) || !localObjects.has(inner.text)) {
          diagnostics.push(
            unprovableSpreadDiagnostic(
              sourceFile,
              file,
              property,
              `the spread inside the object literal "${inner.getText(sourceFile)}" is dynamic, ` +
                'so hidden event handlers or refs cannot be ruled out',
            ),
          );
          continue;
        }
        checkObjectSpread(
          unwrapExpression(localObjects.get(inner.text)!) as ts.ObjectLiteralExpression,
          spreadNode,
        );
        continue;
      }
      if (!ts.isPropertyAssignment(property) && !ts.isMethodDeclaration(property)) continue;
      const key =
        ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
          ? property.name.text
          : null;
      if (key === null) continue;
      if (/^on[A-Z]/.test(key)) {
        triggers.push({
          kind: 'event',
          reason: `spreads JSX event handler '${key}'`,
          node: property,
        });
      } else if (key === 'ref') {
        triggers.push({ kind: 'ref', reason: "spreads a JSX 'ref' attribute", node: property });
      }
    }
  };
  const visit = (current: ts.Node): void => {
    if (ts.isCallExpression(current)) {
      const callee = unwrapExpression(current.expression);
      if (ts.isIdentifier(callee)) {
        const binding = context.imports.get(callee.text);
        if (
          binding !== undefined &&
          binding.form === 'named' &&
          !binding.typeOnly &&
          binding.specifier === '@openelement/element'
        ) {
          const imported = binding.imported;
          if (imported === 'useFormInternals') formAssociated = true;
          if (REACTIVE_PRIMITIVES.has(imported)) {
            triggers.push({
              kind: 'reactive',
              reason: `calls reactive primitive '${imported}()'`,
              node: callee,
            });
          } else if (LIFECYCLE_INTRINSICS.has(imported)) {
            triggers.push({
              kind: 'lifecycle',
              reason: `calls lifecycle/DOM intrinsic '${imported}()'`,
              node: callee,
            });
          }
        }
      } else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
        const binding = context.imports.get(callee.expression.text);
        if (
          binding !== undefined &&
          binding.form === 'namespace' &&
          !binding.typeOnly &&
          binding.specifier === '@openelement/element'
        ) {
          const imported = callee.name.text;
          if (imported === 'useFormInternals') formAssociated = true;
          if (REACTIVE_PRIMITIVES.has(imported) || LIFECYCLE_INTRINSICS.has(imported)) {
            triggers.push({
              kind: REACTIVE_PRIMITIVES.has(imported) ? 'reactive' : 'lifecycle',
              reason: REACTIVE_PRIMITIVES.has(imported)
                ? `calls reactive primitive '${imported}()'`
                : `calls lifecycle/DOM intrinsic '${imported}()'`,
              node: callee,
            });
          }
        }
      }
    }
    if (ts.isJsxOpeningElement(current) || ts.isJsxSelfClosingElement(current)) {
      const opening = current;
      const tagName = opening.tagName;
      const intrinsic = isIntrinsicTag(tagName);
      for (const property of opening.attributes.properties) {
        if (ts.isJsxAttribute(property)) {
          const attrName = property.name.getText();
          if (/^on[A-Z]/.test(attrName)) {
            triggers.push({
              kind: 'event',
              reason: `binds JSX event handler '${attrName}'`,
              node: property.name,
            });
          } else if (attrName === 'ref') {
            triggers.push({
              kind: 'ref',
              reason: "binds a JSX 'ref' attribute",
              node: property.name,
            });
          }
          continue;
        }
        if (!ts.isJsxSpreadAttribute(property)) continue;
        const expression = unwrapExpression(property.expression);
        if (!intrinsic) continue;
        if (ts.isIdentifier(expression)) {
          if (propsParameter !== null && expression.text === propsParameter) continue;
          const initializer = localObjects.get(expression.text);
          if (initializer !== undefined) {
            checkObjectSpread(
              unwrapExpression(initializer) as ts.ObjectLiteralExpression,
              property,
            );
            continue;
          }
        }
        diagnostics.push(
          unprovableSpreadDiagnostic(
            sourceFile,
            file,
            property,
            `the JSX spread '{...${property.expression.getText(sourceFile)}}' on <${
              ts.isIdentifier(tagName) ? tagName.text : tagName.getText(sourceFile)
            }> has an unknown key set, so hidden event handlers or refs cannot be ruled out`,
          ),
        );
      }
      if (ts.isIdentifier(tagName)) {
        const tag = tagName.text;
        if (!intrinsic) {
          const localNode = context.localComponents.get(tag);
          if (localNode !== undefined) {
            const localName = componentNameOf(localNode, tag);
            triggers.push({
              kind: 'composition',
              reason: `composes component '${localName}'`,
              node: tagName,
              edge: localName,
            });
          } else {
            const binding = context.imports.get(tag);
            if (binding !== undefined && !binding.typeOnly && binding.form !== 'namespace') {
              const live = context.isImportedComponentLive?.(
                binding.specifier,
                binding.imported,
                file,
              );
              if (live === true) {
                triggers.push({
                  kind: 'composition',
                  reason: `composes live imported component '${tag}' from '${binding.specifier}'`,
                  node: tagName,
                });
              }
            } else if (binding === undefined && nonComponentBindings.has(tag)) {
              diagnostics.push(
                locatedDiagnostic(
                  sourceFile,
                  file,
                  tagName,
                  COMPONENT_LIVENESS_DIAGNOSTIC.UNPROVABLE,
                  `the JSX tag <${tag}> refers to a dynamic binding, so its liveness cannot be ` +
                    'proven statically',
                  'import the component by its static binding or declare it as a top-level component function',
                ),
              );
            } else if (binding === undefined && isComponentTag(tag)) {
              diagnostics.push(
                locatedDiagnostic(
                  sourceFile,
                  file,
                  tagName,
                  COMPONENT_LIVENESS_DIAGNOSTIC.UNPROVABLE,
                  `the JSX tag <${tag}> does not resolve to a statically imported or local component`,
                  'import the component by its static binding or declare it as a top-level component function',
                ),
              );
            }
          }
        }
      } else if (ts.isPropertyAccessExpression(tagName)) {
        const expression = tagName.expression;
        const binding = ts.isIdentifier(expression)
          ? context.imports.get(expression.text)
          : undefined;
        if (binding !== undefined && binding.form === 'namespace' && !binding.typeOnly) {
          const imported = tagName.name.text;
          const live = context.isImportedComponentLive?.(binding.specifier, imported, file);
          if (live === true) {
            triggers.push({
              kind: 'composition',
              reason: `composes live imported component '${imported}' from '${binding.specifier}'`,
              node: tagName,
            });
          }
        } else {
          diagnostics.push(
            locatedDiagnostic(
              sourceFile,
              file,
              tagName,
              COMPONENT_LIVENESS_DIAGNOSTIC.UNPROVABLE,
              `the JSX tag <${tagName.getText(sourceFile)}> is a dynamic component expression whose ` +
                'liveness cannot be proven statically',
              'import the component by its static binding and render it as <Component />',
            ),
          );
        }
      }
    }
    ts.forEachChild(current, visit);
  };
  if (node.body !== undefined) visit(node.body);
  const dsdResult = detectNativeDsdRoot(sourceFile, node, file);
  let dsd: NativeDsdRootFacts | null = null;
  if (dsdResult.kind === 'refused') diagnostics.push(...dsdResult.diagnostics);
  else if (dsdResult.kind === 'root') {
    dsd = dsdResult.root;
    triggers.push({
      kind: 'dsd',
      reason: `returns native DSD <template shadowrootmode="${dsd.mode}"> root`,
      node: dsd.node,
    });
  }
  return {
    name,
    node,
    exports: [],
    propsParameter,
    dsd,
    triggers,
    diagnostics,
    formAssociated,
  };
}

function unprovableSpreadDiagnostic(
  sourceFile: ts.SourceFile,
  file: string,
  node: ts.Node,
  reason: string,
): CompilerDiagnostic {
  return locatedDiagnostic(
    sourceFile,
    file,
    node,
    COMPONENT_LIVENESS_DIAGNOSTIC.UNPROVABLE,
    reason,
    'write every attribute explicitly, spread the typed props parameter, or spread a ' +
      'component-local object literal with static keys',
  );
}

function earliestTrigger(
  sourceFile: ts.SourceFile,
  info: ComponentInfo,
): ComponentInfo['triggers'][number] | null {
  if (info.triggers.length === 0) return null;
  return [...info.triggers].sort(
    (left, right) => left.node.getStart(sourceFile) - right.node.getStart(sourceFile),
  )[0]!;
}

/**
 * Analyze one module's liveness. Pure: the classifier never resolves imports
 * from disk; the host may supply imported-component liveness facts.
 */
export function analyzeModuleLiveness(
  source: string,
  fileName: string,
  options: ModuleLivenessOptions = {},
): ModuleLivenessAnalysis {
  const sourceFile =
    options.sourceFile ??
    ts.createSourceFile(
      fileName,
      source,
      ts.ScriptTarget.Latest,
      true,
      /\.(?:tsx|jsx)$/i.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
  return analyzeSourceFileLiveness(sourceFile, options);
}

/** Analyze an already-parsed module source file. */
export function analyzeSourceFileLiveness(
  sourceFile: ts.SourceFile,
  options: ModuleLivenessOptions = {},
): ModuleLivenessAnalysis {
  const file = options.file ?? sourceFile.fileName;
  const local = localComponents(sourceFile);
  const exports = exportedComponents(sourceFile, local);
  const facts = sidecarFacts(sourceFile);
  if (exports.length === 0 && !facts.present) {
    return { components: [], diagnostics: [], warnings: [] };
  }
  const context: ComponentAnalysisContext = {
    sourceFile,
    file,
    imports: collectImports(sourceFile),
    localComponents: local,
    isImportedComponentLive: options.isImportedComponentLive,
  };
  const infos = new Map<string, ComponentInfo>();
  const allNodes = new Map<string, ts.FunctionLikeDeclaration>(local);
  for (const exported of exports) {
    if (!allNodes.has(exported.name)) allNodes.set(exported.name, exported.node);
  }
  for (const [name, node] of allNodes) {
    infos.set(name, analyzeComponent(context, node, name));
  }
  for (const exported of exports) {
    const info = infos.get(exported.name);
    if (
      info !== undefined &&
      !(info as { exports?: string[] }).exports?.includes(exported.exportName)
    ) {
      (info as { exports: string[] }).exports.push(exported.exportName);
    }
  }
  // Transitive local composition: a component that renders a live local
  // component is itself live. Fixed point over module-local edges.
  const live = new Set<string>();
  for (const [name, info] of infos) {
    if (
      info.triggers.some((trigger) => trigger.kind !== 'composition' || trigger.edge === undefined)
    ) {
      live.add(name);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, info] of infos) {
      if (live.has(name)) continue;
      const liveEdge = info.triggers.find(
        (trigger) =>
          trigger.kind === 'composition' && trigger.edge !== undefined && live.has(trigger.edge),
      );
      if (liveEdge !== undefined) {
        live.add(name);
        changed = true;
      }
    }
  }
  const rootModeFor = (info: ComponentInfo): LivenessRootMode => {
    if (info.dsd !== null) {
      return info.dsd.mode === 'closed' ? 'shadow-closed' : 'shadow-open';
    }
    if (facts.root === 'shadow') return 'shadow-open';
    if (facts.root === 'closed') return 'shadow-closed';
    return 'light';
  };
  const defaultHydrate =
    facts.hydrate === 'idle' ||
    facts.hydrate === 'visible' ||
    facts.hydrate === 'only' ||
    facts.hydrate === 'media' ||
    facts.hydrate === 'none'
      ? facts.hydrate
      : 'load';
  const components: ComponentLivenessFact[] = [];
  const diagnostics: CompilerDiagnostic[] = [];
  const warnings: CompilerDiagnostic[] = [];
  const hydrateDiagnosticNodes = new Set<string>();
  for (const exported of exports) {
    const info = infos.get(exported.name);
    if (info === undefined) continue;
    diagnostics.push(...info.diagnostics);
    const isLive = live.has(exported.name);
    const trigger = earliestTrigger(sourceFile, info);
    const fallbackLoc = locationOf(file, sourceFile, exported.node);
    const triggerLoc = trigger !== null ? locationOf(file, sourceFile, trigger.node) : fallbackLoc;
    if (isLive || facts.present) {
      const hydrateDiagnostic = reservedHydratePropDiagnostic(sourceFile, file, exported.node);
      if (hydrateDiagnostic !== null) {
        const key = `${hydrateDiagnostic.start}:${hydrateDiagnostic.end}`;
        if (!hydrateDiagnosticNodes.has(key)) {
          hydrateDiagnosticNodes.add(key);
          diagnostics.push(hydrateDiagnostic);
        }
      }
    }
    const propsContract =
      isLive || facts.present ? analyzeComponentPropsContract(sourceFile, exported.node) : null;
    components.push({
      file,
      name: exported.name,
      exportName: exported.exportName,
      liveness: isLive ? 'live' : 'static',
      reason:
        isLive && trigger !== null
          ? trigger.reason
          : 'no reactive primitives, lifecycle/DOM intrinsics, JSX event handlers, ref attributes, ' +
            'live child components or native DSD root found',
      triggerLoc,
      rootMode: rootModeFor(info),
      defaultHydrate,
      formAssociated: info.formAssociated || facts.formAssociated,
      sidecar: facts.present,
      ...(isLive && !facts.present ? { generatedTag: deriveDeterministicTag(file) } : {}),
      ...(propsContract === null ? {} : { propsContract }),
      ...(info.dsd === null
        ? {}
        : {
            dsd: {
              delegatesFocus: info.dsd.delegatesFocus,
              clonable: info.dsd.clonable,
              serializable: info.dsd.serializable,
            },
          }),
    });
  }
  const deprecation = sidecarDeprecation(sourceFile, file);
  if (deprecation !== null) warnings.push(deprecation);
  return { components, diagnostics, warnings };
}

/** True when the module carries the legacy `openElement` sidecar. */
export function moduleHasNativeDsdRoot(sourceFile: ts.SourceFile): boolean {
  const local = localComponents(sourceFile);
  for (const node of local.values()) {
    const result = detectNativeDsdRoot(sourceFile, node);
    if (result.kind === 'root') return true;
  }
  return false;
}

// Convenience re-exports for callers that import the liveness module as the
// single semantic-core surface (ADR-0207 B4-03).
export {
  analyzeComponentJsxCallSites,
  analyzeComponentPropsContract,
  checkSerializablePropExpression,
  COMPONENT_JSX_DIAGNOSTIC,
  ISLAND_HYDRATE_ATTRIBUTE,
  ISLAND_HYDRATE_STRATEGIES,
  isIslandHydrateStrategy,
  type ComponentCallSiteFact,
  type IslandHydrateStrategy,
} from './component-jsx.ts';
export {
  COMPONENT_TAG_DIAGNOSTIC,
  deriveComponentTag,
  deriveDeterministicTag,
  findTagCollisions,
  legacyPathTagName,
  tagCollisionDiagnostic,
  type TagClaim,
  type TagCollision,
} from './component-tag.ts';
