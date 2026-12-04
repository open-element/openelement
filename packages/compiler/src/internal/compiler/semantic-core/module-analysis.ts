/** Bundler-neutral module semantics consumed by compiler and Vite graph adapters. */

import ts from 'typescript';
import { hasIslandPolicyStatement, islandPolicyObjectLiteral } from './island-policy-statement.ts';
import { isJsxModuleId } from './jsx-module-id.ts';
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
  /**
   * Every runtime-capable static import/export specifier, relative or not —
   * present only when the caller asks for it (`collectSpecifiers`), because a
   * host that walks a module graph through its own resolver (S-C1.4's
   * server-rendered style-edge pass) needs the aliased and package specifiers
   * too, while every other consumer's facts stay exactly as they were.
   */
  moduleSpecifiers?: string[];
  compiledElementDecorator: boolean;
  /**
   * Set when a class decorator spells the `element` intrinsic through
   * unsupported or ambiguous provenance (type-only import, namespace access,
   * default import, conflicting duplicate bindings, or a relative-module
   * re-export). Never set for clearly foreign bindings (third-party packages,
   * local declarations, bare/global spellings) — those modules are simply not
   * OpenElement modules. No lane compiles such a module any more, so the fact
   * survives as REFUSAL EVIDENCE: both admission bridges answer null for it
   * instead of compiling a class grammar that no longer has an entry point.
   */
  unsupportedElementDecorator?: string;
  exportedTagName?: string;
  /**
   * True when the module default-exports a page-definition factory call from
   * the host's injected vocabulary, or is an .mdx route. The default scan
   * (no injected vocabulary) never recognizes another package's factories.
   */
  definePage: boolean;
  /**
   * The server function page fact (alpha15 server lane): the first argument
   * of a default-exported `definePage(…)` call when that argument is an
   * identifier resolving to a server function component THIS module
   * declares. A function component never carries a Part Program, so the
   * route cannot be a compiled class page; the host build renders it through
   * the component function. Spread-conditional: absent for class pages and
   * non-page modules. The scan is order-independent (the module's server
   * function components are collected before the page call is judged), so a
   * default export written above its component declaration admits
   * identically. An inline arrow or an unexported local — the shapes whose
   * JSX would otherwise escape to runtime — never records the fact.
   */
  pageComponentName?: string;
  /**
   * The exported functions whose body returns JSX — the
   * server-only TSX function components this module declares (alpha15 server
   * lane). Discovery is structural and deterministic: `export function`
   * declarations with a JSX return reached through blocks
   * and guards, or `export const` arrows with a JSX expression body. The
   * fact is the cheap graph-walker face; admission and lowering stay the
   * compile entry's job (`compileServerComponentModule`), which fails closed
   * on everything this scan only reports. Sorted alphabetically.
   */
  serverFunctionComponents: string[];
  usesExportedTagName: boolean;
  enhancedForm: boolean;
  defaultCompiledTag?: string;
  definedCustomElementTags: string[];
  referencedCustomElementTags: string[];
  compilerInteractionEvents: string[];
  /**
   * The module declares a GENERATED element: it carries the island policy
   * sidecar statement (`export const openElement = defineIslandConfig({...})` /
   * `defineComponentConfig({...})`) that the generated-element lane reads.
   *
   * This is the generated lane's counterpart to `definedCustomElementTags`:
   * a generated component never applies the `@element` decorator (its element
   * class is emitted by the compiler), so a consumer that asks "is this module
   * a component module?" must consult BOTH facts. The TAG is deliberately NOT
   * derived here — it stays the manifest's identity (the sidecar does not
   * spell it), and this boolean only answers the module-shape question.
   *
   * The statement shape is read through the compiler's own sidecar locator
   * (`hasIslandPolicyStatement`), so this fact and the generated-element lane
   * cannot disagree about which statement is the policy.
   */
  hasGeneratedElementSidecar: boolean;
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
 * lane's sidecar `tag` read (`semantic-ir/generated-element/site.ts`): the lane
 * must not carry a second hyphenated-name regex, so the one this module already
 * applies to JSX references is the one the sidecar fact is screened by.
 */
export function isCustomElementTag(value: string): boolean {
  return /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(value);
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
        islandPolicyObjectLiteral(statement.getSourceFile(), true) !== null) ||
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
  return analyzeSourceModule(source, fileName, options);
}

/** Vite's graph consumes all its source facts together. */
export function analyzeModuleForGraph(
  source: string,
  fileName: string,
  vocabulary: readonly ModuleVocabularyDescriptor[],
) {
  const dynamicImportSpecifiers: string[] = [];
  return {
    ...analyzeSourceModule(
      source,
      fileName,
      { vocabulary, collectSpecifiers: true },
      dynamicImportSpecifiers,
    ),
    dynamicImportSpecifiers,
  };
}

function analyzeSourceModule(
  source: string,
  fileName: string,
  options: ModuleSemanticsOptions,
  dynamicImportSpecifiers?: string[],
): ModuleSemanticFacts {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    isJsxModuleId(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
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
  let definePage = fileName.endsWith('.mdx');
  let pageComponentName: string | undefined;
  let usesExportedTagName = false;
  let enhancedForm = false;
  let defaultCompiledTag: string | undefined;
  const defined = new Set<string>();
  const referenced = new Set<string>();
  const interactionEvents = new Set<string>();
  const serverComponents = new Set<string>();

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
        definePage = true;
        // The server function page (alpha15): only the `definePage`
        // page-definition binding admits a component function — the first
        // argument's meaning is binding-specific, and only definePage's is a
        // component reference. The first argument must be a plain identifier
        // that resolves to a server function component THIS module declares —
        // an inline arrow or an unexported local would ship runtime JSX, and
        // the server lane has no interpreter (the R1 admission rule mirrored).
        if (
          matchedPageBinding.kind === 'page-definition' &&
          matchedPageBinding.exportName === 'definePage'
        ) {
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
          const tag = stringArgument(node);
          if (tag && isCustomElementTag(tag)) defined.add(tag);
          if (tag !== undefined && tag === exportedTagName) usesExportedTagName = true;
          if (
            node.arguments[0] &&
            ts.isIdentifier(node.arguments[0]) &&
            node.arguments[0].text === 'tagName'
          )
            usesExportedTagName = true;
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
        const tag = stringArgument(node);
        if (tag && isCustomElementTag(tag)) defined.add(tag);
        if (tag !== undefined && tag === exportedTagName) usesExportedTagName = true;
        if (
          node.arguments[0] &&
          ts.isIdentifier(node.arguments[0]) &&
          node.arguments[0].text === 'tagName'
        )
          usesExportedTagName = true;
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
    definePage,
    ...(pageComponentName === undefined ? {} : { pageComponentName }),
    serverFunctionComponents: [...serverComponents].sort(),
    usesExportedTagName,
    enhancedForm,
    ...(defaultCompiledTag === undefined ? {} : { defaultCompiledTag }),
    definedCustomElementTags: [...defined].sort(),
    referencedCustomElementTags: [...referenced].sort(),
    compilerInteractionEvents: [...interactionEvents].sort(),
    hasGeneratedElementSidecar: hasIslandPolicyStatement(sourceFile),
  };
}
