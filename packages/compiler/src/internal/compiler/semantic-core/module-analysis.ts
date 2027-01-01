/** Bundler-neutral module semantics consumed by compiler and Vite graph adapters. */

import ts from 'typescript';
import { isValidTagName } from '@openelement/protocol/island';
import { hasIslandPolicyStatement, islandPolicyObjectLiteral } from './island-policy-statement.ts';
import { isJsxModuleId } from './jsx-module-id.ts';
import { unwrapExpression } from './scope-resolution-contract.ts';
import {
  analyzeSourceFileLiveness,
  collectSideEffectCssImports,
  type ComponentLivenessFact,
} from './component-liveness.ts';
import type { CompilerDiagnostic } from './diagnostics/index.ts';
import {
  createModuleIntrinsicBindings,
  resolveCanonicalBaseClass,
  type ModuleIntrinsicBindings,
} from './module-intrinsic-bindings.ts';

// The intrinsic-binding surface moved to `module-intrinsic-bindings.ts`; the
// entry re-exports it so `module-analysis.ts` keeps the exact exported surface
// every internal consumer imports.
export {
  CANONICAL_BASE_CLASS_INTRINSICS,
  createModuleIntrinsicBindings,
  resolveCanonicalBaseClass,
  type IntrinsicName,
  type IntrinsicResolution,
  type ModuleIntrinsicBindings,
  type SemanticCoreOptions,
} from './module-intrinsic-bindings.ts';

/**
 * The bundler-neutral facts one module source yields: its relative imports, the
 * intrinsic bindings it admits ({@link ModuleSemanticFacts.compiledElementDecorator},
 * {@link ModuleSemanticFacts.exportedTagName}, custom-element tags it defines or
 * references) and the interaction-event names its handlers bind. The Vite graph
 * adapter branches on these without re-parsing the AST.
 */
export interface ModuleSemanticFacts {
  relativeImports: string[];
  /** Every runtime-capable static import/export specifier, when `collectSpecifiers` is set. */
  moduleSpecifiers?: string[];
  compiledElementDecorator: boolean;
  /** Unsupported or ambiguous `@element` decorator provenance (refusal evidence). */
  unsupportedElementDecorator?: string;
  exportedTagName?: string;
  /** True when default-exporting an injected page-definition factory call. */
  pageDefinition: boolean;
  /** First identifier argument of a default-exported page-definition call naming a local server component. */
  pageComponentName?: string;
  /** Exported JSX-returning function names (sorted). */
  serverFunctionComponents: string[];
  usesExportedTagName: boolean;
  enhancedForm: boolean;
  defaultCompiledTag?: string;
  definedCustomElementTags: string[];
  referencedCustomElementTags: string[];
  compilerInteractionEvents: string[];
  /** True when the module carries the island/component policy sidecar statement. */
  hasGeneratedElementSidecar: boolean;
  /**
   * ADR-0207 §2: the per-component liveness classification of every exported
   * component function in this module (default or named). Empty for modules
   * with no exported JSX component. The classification is the same one the
   * compiler admission and the Router scan read.
   */
  componentLiveness: readonly ComponentLivenessFact[];
  /** Fail-closed liveness diagnostics (unprovable spread / dynamic tag). */
  livenessDiagnostics: readonly CompilerDiagnostic[];
  /** Non-fatal liveness/authoring warnings (including sidecar deprecation). */
  livenessWarnings: readonly CompilerDiagnostic[];
  /** Relative side-effect CSS imports (`import './hero.css'`). */
  sideEffectStyleImports: readonly string[];
}

// The descriptor contracts are protocol-owned since #1557 (both the compiler
// and the router build consume them without depending on each other); the
// compiler facade re-exports the same identities below.
export type {
  ModuleVocabularyDescriptor,
  StaticSidecarDescriptor,
} from '@openelement/protocol/module-descriptors';

import type { ModuleVocabularyDescriptor } from '@openelement/protocol/module-descriptors';

/** Host-supplied vocabulary extensions for the module scan. */
export interface ModuleSemanticsOptions {
  /**
   * Vocabulary descriptors the host admits beyond the core's own element
   * bindings. The default scan knows no other package: a route module's
   * page-definition export or registration factory is recognized only when
   * the host injects its descriptor.
   */
  readonly vocabulary?: readonly ModuleVocabularyDescriptor[];
  /** Collect {@link ModuleSemanticFacts.moduleSpecifiers} (opt-in). */
  readonly collectSpecifiers?: boolean;
}

/**
 * The core's own vocabulary: empty. The element package exposes no
 * defineElement() factory — compiled registration is the @element decorator
 * on an OpenElement subclass, which the scan recognizes directly. Router's
 * page-definition and registration vocabulary rides host-injected
 * descriptors, and any retired or unrecognized factory name fails closed
 * like any other unrecognized import.
 */
const CORE_VOCABULARY: readonly ModuleVocabularyDescriptor[] = [];

/**
 * The compiler's custom-element tag predicate. Exported for the generated-element
 * lane's sidecar `tag` read (`semantic-ir/generated-element/site.ts`) and reused
 * by the server lowering for host admission. It delegates to the protocol's
 * canonical `isValidTagName` (the same predicate the Router sidecar reader and
 * the runtime authoring face use), so reserved names, `xml*` prefixes and the
 * platform's `.`/`_` allowance can never drift between compiler and runtime.
 */
export function isCustomElementTag(value: string): boolean {
  return isValidTagName(value);
}

/**
 * The intrinsic HTML element tag predicate (a lowercase single-word name). The
 * server lowering's element and list passes both screen authored tags through
 * it, so the grammar is spelled once here instead of once per pass.
 */
export function isIntrinsicElementTag(value: string): boolean {
  return /^[a-z][a-z0-9]*$/.test(value);
}

/**
 * Whether the module's island sidecar declares the client-only delivery phase:
 * explicit `ssr: false` or `hydrate: 'only'` (the same resolution
 * `readIslandMetadata` applies to `openElement`). A client-only module has no
 * SSR pass, so its setup and render expressions run only in the browser and
 * may read the Tier 2 browser/DOM globals.
 *
 * This is a semantic fact of the module, not the authoritative sidecar
 * validation: malformed or duplicate `ssr` values are refused by the
 * generated-element site admission before this helper's answer matters.
 */
export function isClientOnlyModule(sourceFile: ts.SourceFile): boolean {
  const policy = islandPolicyObjectLiteral(sourceFile);
  if (policy === null) return false;
  let ssr: boolean | undefined;
  let hydrateOnly = false;
  for (const property of policy.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const name = property.name;
    const key = ts.isIdentifier(name)
      ? name.text
      : ts.isStringLiteral(name) && name.text.length > 0
        ? name.text
        : null;
    if (key === 'ssr') {
      const initializer = unwrapExpression(property.initializer);
      if (initializer.kind === ts.SyntaxKind.FalseKeyword) ssr = false;
      else if (initializer.kind === ts.SyntaxKind.TrueKeyword) ssr = true;
    } else if (key === 'hydrate') {
      const initializer = unwrapExpression(property.initializer);
      if (ts.isStringLiteral(initializer) && initializer.text === 'only') hydrateOnly = true;
    }
  }
  return ssr === false || hydrateOnly;
}

// In HTML's "in body" insertion mode these start tags implicitly end a
// paragraph. Limit diagnostics to known JSX ancestry, stopping at scope
// boundaries and component calls whose rendered structure is unknown.
const closesParagraph = new Set(
  `address article aside blockquote center dd details dialog dir div dl dt fieldset figcaption figure footer form
   h1 h2 h3 h4 h5 h6 header hgroup hr li listing main menu nav ol p plaintext pre search section summary table ul xmp`.split(
    /\s+/,
  ),
);

export function paragraphNestingError(name: ts.JsxTagNameExpression): string | undefined {
  if (!ts.isIdentifier(name) || !closesParagraph.has(name.text)) return;
  const opening = name.parent;
  const element = ts.isJsxOpeningElement(opening) ? opening.parent : opening;
  for (let node: ts.Node | undefined = element.parent; node; node = node.parent) {
    if (
      ts.isJsxFragment(node) ||
      ts.isJsxExpression(node) ||
      ts.isConditionalExpression(node) ||
      ts.isParenthesizedExpression(node)
    )
      continue;
    if (!ts.isJsxElement(node)) break;
    const parent = node.openingElement.tagName;
    if (!ts.isIdentifier(parent) || !isIntrinsicElementTag(parent.text)) break;
    if (parent.text === 'p')
      return `<${name.text}> implicitly closes <p> during HTML parsing. Move it outside the paragraph.`;
    if (
      [
        'button',
        'template',
        'svg',
        'math',
        'object',
        'applet',
        'marquee',
        'td',
        'th',
        'caption',
        'table',
        'select',
      ].includes(parent.text)
    )
      break;
  }
}

/**
 * The local name of a function declaration / single-declarator variable
 * statement that {@link isExportedServerComponentDeclaration} admitted.
 */
export function serverComponentName(statement: ts.Statement): string {
  if (ts.isFunctionDeclaration(statement)) return statement.name?.text ?? '';
  const declaration = (statement as ts.VariableStatement).declarationList.declarations[0];
  return ts.isIdentifier(declaration.name) ? declaration.name.text : '';
}

export function isDefaultServerFunction(statement: ts.Statement): boolean {
  return (
    ts.isFunctionDeclaration(statement) &&
    (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword,
    )
  );
}

function returnsJsx(expression: ts.Expression | undefined): boolean {
  if (expression === undefined) return false;
  if (ts.isParenthesizedExpression(expression)) return returnsJsx(expression.expression);
  if (ts.isConditionalExpression(expression)) {
    return returnsJsx(expression.whenTrue) || returnsJsx(expression.whenFalse);
  }
  return ts.isJsxElement(expression) || ts.isJsxSelfClosingElement(expression);
}

function hasServerJsxReturn(statement: ts.Statement): boolean {
  if (ts.isReturnStatement(statement)) return returnsJsx(statement.expression);
  if (ts.isBlock(statement)) return statement.statements.some(hasServerJsxReturn);
  if (ts.isIfStatement(statement)) {
    return (
      hasServerJsxReturn(statement.thenStatement) ||
      (statement.elseStatement !== undefined && hasServerJsxReturn(statement.elseStatement))
    );
  }
  return false;
}

/**
 * The structural server function component shapes the fact scan reports:
 * a named function exported directly or as default with a JSX return, or an
 * `export const` arrow that returns JSX from an expression or block. The compile entry
 * (`compileServerComponentModule`) re-derives the same shapes with
 * fail-closed diagnostics; this scan only answers "is there something to
 * compile here" for the module graph walker.
 */
export function isExportedServerComponentDeclaration(statement: ts.Statement): boolean {
  const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
  const exported = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
  if (!exported) return false;
  if (ts.isFunctionDeclaration(statement)) {
    if (
      statement.name === undefined ||
      (isDefaultServerFunction(statement) &&
        islandPolicyObjectLiteral(statement.getSourceFile()) !== null) ||
      statement.body === undefined ||
      !ts.isBlock(statement.body)
    ) {
      return false;
    }
    return hasServerJsxReturn(statement.body);
  }
  if (ts.isVariableStatement(statement)) {
    const declarations = statement.declarationList.declarations;
    if (declarations.length !== 1 || !ts.isIdentifier(declarations[0].name)) return false;
    const initializer = declarations[0].initializer;
    return (
      initializer !== undefined &&
      ts.isArrowFunction(initializer) &&
      (ts.isBlock(initializer.body)
        ? hasServerJsxReturn(initializer.body)
        : returnsJsx(initializer.body))
    );
  }
  return false;
}

function stringArgument(call: ts.CallExpression, index = 0): string | undefined {
  const argument = call.arguments[index];
  return argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))
    ? argument.text
    : undefined;
}

/**
 * Whether a `.define(...)` callee object is the platform CustomElementRegistry:
 * a bare module-unbound `customElements` global, or the registry reached
 * through an unambiguous unbound global qualifier
 * (`window.`/`globalThis.`/`self.`). Raw text matching misfires both ways — a
 * module-scope `customElements` binding (import or local) is a shadow, not the
 * registry, while a qualified global spelling is the registry and must count.
 */
function isCustomElementsRegistry(
  object: ts.Expression,
  imports: ModuleIntrinsicBindings,
): boolean {
  if (ts.isIdentifier(object)) {
    return object.text === 'customElements' && !imports.hasModuleScopeBinding(object.text);
  }
  if (
    ts.isPropertyAccessExpression(object) &&
    object.name.text === 'customElements' &&
    ts.isIdentifier(object.expression) &&
    !imports.hasModuleScopeBinding(object.expression.text)
  ) {
    return (
      object.expression.text === 'window' ||
      object.expression.text === 'globalThis' ||
      object.expression.text === 'self'
    );
  }
  return false;
}

/**
 * Parse one module source and report the semantic facts the compiler boundary
 * and the Vite graph adapters branch on. Pure: it never resolves imports from
 * disk and never throws on foreign or invalid syntax — an unparsable module
 * simply yields no recognized facts. The scan's factory vocabulary is
 * host-injected: the default knows only the element package's own
 * registration factories, and page-definition/registration facts for other
 * packages require the caller's {@link ModuleSemanticsOptions.vocabulary}
 * descriptors.
 */
export function analyzeModuleSemantics(
  source: string,
  fileName: string,
  options: ModuleSemanticsOptions = {},
): ModuleSemanticFacts {
  return analyzeSourceModule(parseAnalysisSourceFile(source, fileName), options);
}

/**
 * Fast top-level check for retired `@element` class decorators (canonical or
 * unsupported provenance) over an already-parsed `ts.SourceFile`, avoiding a
 * second parse and full-AST traversal in the function-component lanes.
 */
export function hasClassElementDecorator(sourceFile: ts.SourceFile): boolean {
  if (!sourceFile.statements.some(ts.isClassDeclaration)) return false;
  const imports = createModuleIntrinsicBindings(sourceFile);
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const decorator of ts.getDecorators(statement) ?? []) {
      if (!ts.isCallExpression(decorator.expression)) continue;
      const resolution = imports.resolveIntrinsic(decorator.expression.expression, 'element');
      if (resolution.canonical || resolution.unsupported !== undefined) return true;
    }
  }
  return false;
}

/** Vite's graph consumes all its source facts together. */
export function analyzeModuleForGraph(
  source: string,
  fileName: string,
  vocabulary: readonly ModuleVocabularyDescriptor[],
): ModuleSemanticFacts & { dynamicImportSpecifiers: string[] } {
  const dynamicImportSpecifiers: string[] = [];
  return {
    ...analyzeSourceModule(
      parseAnalysisSourceFile(source, fileName),
      { vocabulary, collectSpecifiers: true },
      dynamicImportSpecifiers,
    ),
    dynamicImportSpecifiers,
  };
}

function parseAnalysisSourceFile(source: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    isJsxModuleId(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function analyzeSourceModule(
  sourceFile: ts.SourceFile,
  options: ModuleSemanticsOptions,
  dynamicImportSpecifiers?: string[],
): ModuleSemanticFacts {
  const imports = createModuleIntrinsicBindings(sourceFile);
  const vocabulary = [...CORE_VOCABULARY, ...(options.vocabulary ?? [])];
  const pageDefinitionBindings = vocabulary.filter(
    (descriptor) => descriptor.kind === 'page-definition',
  );
  const registrationBindings = vocabulary.filter(
    (descriptor) => descriptor.kind === 'element-registration',
  );
  const relativeImports = new Set<string>();
  const moduleSpecifiers = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      !(ts.isImportDeclaration(statement)
        ? statement.importClause?.isTypeOnly
        : statement.isTypeOnly)
    ) {
      moduleSpecifiers.add(statement.moduleSpecifier.text);
      if (statement.moduleSpecifier.text.startsWith('.'))
        relativeImports.add(statement.moduleSpecifier.text);
    }
  }

  let exportedTagName: string | undefined;
  let compiledElementDecorator = false;
  let unsupportedElementDecorator: string | undefined;
  let pageDefinition = false;
  let pageComponentName: string | undefined;
  let usesExportedTagName = false;
  let enhancedForm = false;
  let defaultCompiledTag: string | undefined;
  const defined = new Set<string>();
  const referenced = new Set<string>();
  const interactionEvents = new Set<string>();
  const serverComponents = new Set<string>();
  const liveness = analyzeSourceFileLiveness(sourceFile, { file: sourceFile.fileName });
  const sideEffectStyleImports = collectSideEffectCssImports(sourceFile);

  // The server-function-component set is collected BEFORE the page-call
  // judgement so the pageComponentName fact is order-independent: a default
  // export written above its component declaration admits identically (the
  // pre-pass is the same isExportedServerComponentDeclaration predicate the
  // main loop reports from — one shape authority).
  for (const statement of sourceFile.statements) {
    if (isExportedServerComponentDeclaration(statement)) {
      serverComponents.add(serverComponentName(statement));
    }
  }

  for (const statement of sourceFile.statements) {
    if (
      ts.isVariableStatement(statement) &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === 'tagName' &&
          declaration.initializer &&
          (ts.isStringLiteral(declaration.initializer) ||
            ts.isNoSubstitutionTemplateLiteral(declaration.initializer))
        )
          exportedTagName = declaration.initializer.text;
      }
    }
    if (
      ts.isExportAssignment(statement) &&
      ts.isCallExpression(statement.expression) &&
      ts.isIdentifier(statement.expression.expression)
    ) {
      // A default-exported page-definition factory call marks the module as a
      // page — but only for a binding the host's injected vocabulary admits.
      // The core stays package-blind: the host injects the vocabulary, so no
      // package specifier is hard-coded here.
      const pageFactory = statement.expression.expression.text;
      const matchedPageBinding = pageDefinitionBindings.find((descriptor) =>
        imports.isRuntimeNamedImport(
          pageFactory,
          descriptor.moduleSpecifier,
          descriptor.exportName,
        ),
      );
      if (matchedPageBinding) {
        pageDefinition = true;
        // The server function page (alpha15): the page-definition binding
        // admits a component function — its first argument is a component
        // reference. The first argument must be a plain identifier that
        // resolves to a server function component THIS module declares — an
        // inline arrow or an unexported local would ship runtime JSX, and the
        // server lane has no interpreter (the R1 admission rule mirrored).
        if (matchedPageBinding.kind === 'page-definition') {
          const firstArgument = statement.expression.arguments[0];
          if (
            firstArgument !== undefined &&
            ts.isIdentifier(firstArgument) &&
            serverComponents.has(firstArgument.text)
          ) {
            pageComponentName = firstArgument.text;
          }
        }
      }
    }

    if (!ts.isClassDeclaration(statement)) continue;
    const isDefault = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword,
    );
    const heritage = statement.heritageClauses?.find(
      (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
    )?.types[0]?.expression;
    // Provenance-only (#1209): a bare base-class spelling never counts; the
    // heritage identifier must bind a canonical named import (aliases
    // followed). The admitted set is OpenElement or ErrorBoundary — the
    // README's error-boundary authoring form (I2, KR-11).
    const extendsCanonicalBase = resolveCanonicalBaseClass(imports, heritage)?.canonical === true;
    for (const decorator of ts.getDecorators(statement) ?? []) {
      if (!ts.isCallExpression(decorator.expression)) {
        continue;
      }
      const resolution = imports.resolveIntrinsic(decorator.expression.expression, 'element');
      if (!resolution.canonical) {
        // Unsupported/ambiguous provenance is still recorded: with the class
        // lane gone, the fact's only consumer is the opposite decision — a
        // module spelling the marker must not fall through to a function lane
        // that would compile half of a class grammar. Clearly foreign bindings
        // stay silent pass-throughs.
        if (resolution.unsupported && unsupportedElementDecorator === undefined) {
          unsupportedElementDecorator = resolution.unsupported;
        }
        continue;
      }
      compiledElementDecorator = true;
      const tag = stringArgument(decorator.expression);
      if (!tag || !isCustomElementTag(tag)) continue;
      defined.add(tag);
      if (isDefault && extendsCanonicalBase) defaultCompiledTag = tag;
    }
  }

  function recordRegistration(node: ts.CallExpression): void {
    const tag = stringArgument(node);
    if (tag && isCustomElementTag(tag)) defined.add(tag);
    const first = node.arguments[0];
    if (
      (tag !== undefined && tag === exportedTagName) ||
      (first && ts.isIdentifier(first) && first.text === 'tagName')
    ) {
      usesExportedTagName = true;
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      if (
        expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length === 1 &&
        ts.isStringLiteralLike(node.arguments[0]!)
      ) {
        const specifier = node.arguments[0]!;
        dynamicImportSpecifiers?.push(specifier.text);
        if (ts.isStringLiteral(specifier) && specifier.text.startsWith('.')) {
          relativeImports.add(specifier.text);
        }
      }
      if (ts.isIdentifier(expression)) {
        // Provenance-only (#1209): a registration factory counts only when the
        // host's injected vocabulary admits the binding — a runtime named
        // import from a descriptor's canonical specifier (aliases followed);
        // a bare same-name spelling records nothing.
        if (
          registrationBindings.some((descriptor) =>
            imports.isRuntimeNamedImport(
              expression.text,
              descriptor.moduleSpecifier,
              descriptor.exportName,
            ),
          )
        ) {
          recordRegistration(node);
        }
        const isElementJsxFactory =
          imports.isRuntimeNamedImport(
            expression.text,
            '@openelement/element/jsx-runtime',
            'jsx',
          ) ||
          imports.isRuntimeNamedImport(
            expression.text,
            '@openelement/element/jsx-runtime',
            'jsxs',
          ) ||
          imports.isRuntimeNamedImport(
            expression.text,
            '@openelement/element/jsx-runtime',
            'jsxDEV',
          );
        if (isElementJsxFactory) {
          const tag = stringArgument(node);
          if (tag && isCustomElementTag(tag)) referenced.add(tag);
        }
      } else if (
        ts.isPropertyAccessExpression(expression) &&
        expression.name.text === 'define' &&
        isCustomElementsRegistry(expression.expression, imports)
      ) {
        recordRegistration(node);
      }
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sourceFile);
      if (isCustomElementTag(tag)) {
        referenced.add(tag);
        if (tag === exportedTagName) usesExportedTagName = true;
      }
      for (const attribute of node.attributes.properties) {
        if (ts.isJsxSpreadAttribute(attribute)) continue;
        const name = attribute.name.getText(sourceFile);
        if (name === 'data-open-enhance') enhancedForm = true;
        if (/^on[A-Z]/.test(name)) interactionEvents.add(name.slice(2).toLowerCase());
      }
    }
    // Template-literal markup (e.g. a third-party lit html`` template) carries
    // the same attribute inside template literals instead of JSX; the scan is
    // syntax-based, so the detection covers both forms. The attribute-shape
    // lookahead ([\s=>/]) keeps prose mentions from pulling the layer in,
    // matching the JSX rule.
    if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const parts = ts.isNoSubstitutionTemplateLiteral(node)
        ? [node.text]
        : [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
      if (parts.some((text) => /data-open-enhance(?=[\s=>/])/.test(text))) enhancedForm = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  return {
    relativeImports: [...relativeImports],
    ...(options.collectSpecifiers === true ? { moduleSpecifiers: [...moduleSpecifiers] } : {}),
    compiledElementDecorator,
    ...(unsupportedElementDecorator === undefined ? {} : { unsupportedElementDecorator }),
    ...(exportedTagName === undefined ? {} : { exportedTagName }),
    pageDefinition,
    ...(pageComponentName === undefined ? {} : { pageComponentName }),
    serverFunctionComponents: [...serverComponents].sort(),
    usesExportedTagName,
    enhancedForm,
    ...(defaultCompiledTag === undefined ? {} : { defaultCompiledTag }),
    definedCustomElementTags: [...defined].sort(),
    referencedCustomElementTags: [...referenced].sort(),
    compilerInteractionEvents: [...interactionEvents].sort(),
    hasGeneratedElementSidecar: hasIslandPolicyStatement(sourceFile),
    componentLiveness: liveness.components,
    livenessDiagnostics: liveness.diagnostics,
    livenessWarnings: liveness.warnings,
    sideEffectStyleImports,
  };
}
