import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import ts from 'typescript';
import { isValidTagName } from '@openelement/protocol/island';
import { SSR_REGISTRY_STUB_MARKER } from '@openelement/protocol/registry-markers';
import { CompiledElementError } from './semantic-core/compiler-diagnostics.ts';
import { diagnosticAt } from './semantic-core/diagnostics/index.ts';
import {
  inlineStyleSpecifier,
  isStyleSideEffectSpecifier,
} from './semantic-ir/generated-element/standalone-styles.ts';

/** Compiler diagnostics for the public `defineElement` adapter. */
export const DEFINED_ELEMENT_DIAGNOSTIC = {
  /** A `defineElement` option is not a statically readable literal. */
  OPTIONS_INVALID: 'OEIR_DEFINED_ELEMENT_OPTIONS_INVALID',
  /** The component's props type cannot be expressed as a primitive property table. */
  PROPS_INVALID: 'OEIR_DEFINED_ELEMENT_PROPS_INVALID',
  /** The component argument is not a local named function declaration. */
  COMPONENT_INVALID: 'OEIR_DEFINED_ELEMENT_COMPONENT_INVALID',
  /** More than one `defineElement` declaration exists in the module. */
  MULTIPLE: 'OEIR_DEFINED_ELEMENT_MULTIPLE',
  /** The synthesized custom-element tag is not a valid custom-element name. */
  TAG_INVALID: 'OEIR_DEFINED_ELEMENT_TAG_INVALID',
  /**
   * Any explicit `styles` option is unsupported on standalone `defineElement`
   * (kept fail-closed for untyped JS).
   */
  STYLES_UNSUPPORTED: 'OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED',
  /**
   * `defineElement` is reached through a namespace/bridge/default import shape
   * the compiler cannot own directly. Refusing at build time keeps a module
   * that would otherwise compile as ordinary JSX from calling the runtime
   * placeholder at execution time.
   */
  IMPORT_INVALID: 'OEIR_DEFINED_ELEMENT_IMPORT_INVALID',
} as const;

export interface DefinedElementMerge {
  /** `server` compiles the base through the server-component lane; `preserve` keeps it authored. */
  readonly mode: 'server' | 'preserve';
  /** Authored module with the component function removed and the declaration replaced by a placeholder. */
  readonly baseSource: string;
  /** Unique identifier the merge replaces with the compiled element class. */
  readonly placeholder: string;
  /** True when the module keeps a non-element default export (e.g. a page function) preserved through the base. */
  readonly hadExistingDefault: boolean;
  /**
   * True when the default export resolves to the compiled element: the
   * `defineElement` declaration itself, its binding, or the component function.
   */
  readonly defaultWasDefineElement: boolean;
  /** The authored named export, for `export const X = defineElement(...)`. */
  readonly declaredName?: string;
}

export interface DefinedElementSource {
  readonly source: string;
  readonly tag: string;
  readonly root: 'light' | 'shadow' | 'closed';
  readonly named?: string;
  /** Present when the module also carries a default export or extra exports. */
  readonly merge?: DefinedElementMerge;
  /**
   * Side-effect imports authored in the module, in source order. Standalone
   * output delivers CSS through the root's adopted stylesheets and keeps
   * non-CSS side effects verbatim; a mixed module keeps them through its base.
   */
  readonly sideEffectImports?: DefinedElementSideEffectImports;
}

/** One authored non-CSS side-effect import preserved verbatim in the output. */
export interface DefinedElementSideEffectScript {
  /** The module specifier, used to detect an already-present import. */
  readonly specifier: string;
  /** The authored statement text, including `import`, attributes and `;`. */
  readonly statement: string;
}

/**
 * Authored side-effect imports split by what the standalone element pipeline
 * must do with them:
 *
 * - `styles`: CSS imports (`import './counter.css'`) become `?inline` imports
 *   wrapped in a `StyleSheet` and adopted into the element root;
 * - `scripts`: non-CSS imports (`import './polyfill.js'`) are preserved
 *   verbatim as module side effects.
 */
export interface DefinedElementSideEffectImports {
  /** Authored CSS specifiers, in source order (query/fragment preserved). */
  readonly styles: readonly string[];
  /** Authored non-CSS side-effect imports, in source order. */
  readonly scripts: readonly DefinedElementSideEffectScript[];
}

function failAt(file: ts.SourceFile, node: ts.Node, code: string, message: string): never {
  throw new CompiledElementError([diagnosticAt(file, node, code, message)]);
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) === true;
}

function propertyName(node: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
    return node.text;
  if (ts.isComputedPropertyName(node)) {
    const expression = unwrapExpression(node.expression);
    if (ts.isStringLiteralLike(expression) || ts.isNumericLiteral(expression))
      return expression.text;
  }
  return undefined;
}

/**
 * The fail-closed `styles` message shared by every shape that either declares
 * `styles` explicitly or hides the option set behind a syntax the compiler
 * cannot prove styles-free.
 */
const STYLES_UNSUPPORTED_MESSAGE =
  'defineElement styles are not supported: standalone `defineElement` has no `styles` option ' +
  '(not even an empty array; it is not part of the standalone public type). ' +
  'Declare `styles` on the Router `openElement` sidecar instead, or style with platform CSS: ' +
  "import the stylesheet explicitly in the component module (for example `import './counter.css'`), " +
  'expose `::part()`, or use CSS custom properties. ' +
  'Module CSS imports are inlined and applied to the light, shadow or closed root through adopted stylesheets.';

const DEFINE_ELEMENT_OPTION_KEYS: ReadonlySet<string> = new Set([
  'tag',
  'shadow',
  'formAssociated',
  'island',
  'props',
]);
const SHADOW_OPTION_KEYS: ReadonlySet<string> = new Set(['mode', 'delegatesFocus']);
const PROPERTY_OPTION_KEYS: ReadonlySet<string> = new Set(['attribute', 'reflect']);
const PROPERTY_NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function failStylesUnsupported(file: ts.SourceFile, node: ts.Node, reason?: string): never {
  failAt(
    file,
    node,
    DEFINED_ELEMENT_DIAGNOSTIC.STYLES_UNSUPPORTED,
    reason === undefined ? STYLES_UNSUPPORTED_MESSAGE : `${STYLES_UNSUPPORTED_MESSAGE} ${reason}`,
  );
}

/**
 * Parse the top-level `defineElement` options literal.
 *
 * The option set must be provably `styles`-free: an explicit `styles` key fails
 * with the dedicated code, and so does any shape that could smuggle a
 * `styles` value the compiler cannot see (spread, dynamic computed key,
 * `__proto__` prototype entry, `{ styles }` shorthand, `get styles()`).
 * Static computed keys (`{ ['tag']: 'x' }`, `{ ['styles']: [] }`) are read like
 * their identifier spellings. Other non-literal forms keep the generic
 * `OPTIONS_INVALID` diagnostic.
 */
function optionsLiteral(node: ts.Expression, file: ts.SourceFile): Record<string, unknown> {
  const options = unwrapExpression(node);
  if (!ts.isObjectLiteralExpression(options)) {
    failAt(
      file,
      node,
      DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
      'defineElement options must be static literals',
    );
  }
  const result: Record<string, unknown> = Object.create(null);
  for (const property of options.properties) {
    if (ts.isSpreadAssignment(property)) {
      failStylesUnsupported(
        file,
        property,
        'The options object uses a spread property, so the compiler cannot prove the unsupported `styles` option is absent; use plain static literal option properties.',
      );
    }
    if (ts.isPropertyAssignment(property)) {
      const name = propertyName(property.name);
      if (name === undefined) {
        failStylesUnsupported(
          file,
          property.name,
          'An option key is not a static literal name, so the compiler cannot prove it is not the unsupported `styles` option.',
        );
      }
      if (name === 'styles') failStylesUnsupported(file, property);
      if (name === '__proto__') {
        failStylesUnsupported(
          file,
          property,
          'The options object declares `__proto__`, which would hide an unsupported `styles` value behind a prototype; use plain own literal option properties.',
        );
      }
      if (!DEFINE_ELEMENT_OPTION_KEYS.has(name)) {
        failAt(
          file,
          property.name,
          DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
          `defineElement option "${name}" is not supported; use one of tag, shadow, formAssociated, island or props`,
        );
      }
      result[name] = literal(property.initializer, file);
      continue;
    }
    if (ts.isShorthandPropertyAssignment(property)) {
      if (property.name.text === 'styles') failStylesUnsupported(file, property);
      failAt(
        file,
        property,
        DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
        'defineElement options must use literal properties',
      );
    }
    const accessorName =
      ts.isGetAccessorDeclaration(property) || ts.isSetAccessorDeclaration(property)
        ? propertyName(property.name)
        : ts.isMethodDeclaration(property)
          ? propertyName(property.name)
          : undefined;
    if (accessorName === 'styles') failStylesUnsupported(file, property);
    failAt(
      file,
      property,
      DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
      'defineElement options must use literal properties',
    );
  }
  return result;
}

function literal(node: ts.Expression, file: ts.SourceFile): unknown {
  node = unwrapExpression(node);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((item) => literal(item, file));
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(
      node.properties.map((prop) => {
        if (!ts.isPropertyAssignment(prop))
          failAt(
            file,
            prop,
            DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
            'defineElement options must use literal properties',
          );
        const name = propertyName(prop.name);
        if (!name)
          failAt(
            file,
            prop.name,
            DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
            'defineElement options require static names',
          );
        return [name, literal(prop.initializer, file)];
      }),
    );
  }
  failAt(
    file,
    node,
    DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
    'defineElement options must be static literals',
  );
}

interface ValidatedDefineElementOptions {
  readonly root: 'light' | 'shadow' | 'closed';
  readonly delegatesFocus: boolean;
  readonly formAssociated: boolean;
}

function invalidOptions(file: ts.SourceFile, node: ts.Node, message: string): never {
  failAt(file, node, DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID, message);
}

/**
 * Strict option value validation: the public option set is closed, every
 * present field must have its declared literal type, and unknown nested keys
 * fail closed instead of reaching the descriptor as silently-ignored data.
 */
function validateDefinedElementOptions(
  file: ts.SourceFile,
  node: ts.Node,
  options: Record<string, unknown>,
): ValidatedDefineElementOptions {
  const has = (key: string): boolean => Object.hasOwn(options, key);
  if (has('tag') && typeof options.tag !== 'string') {
    invalidOptions(file, node, 'defineElement tag must be a string literal');
  }
  if (has('formAssociated') && typeof options.formAssociated !== 'boolean') {
    invalidOptions(file, node, 'defineElement formAssociated must be a boolean literal');
  }
  if (has('island') && typeof options.island !== 'boolean') {
    invalidOptions(file, node, 'defineElement island must be a boolean literal');
  }
  let root: 'light' | 'shadow' | 'closed' = 'light';
  let delegatesFocus = false;
  if (has('shadow')) {
    const shadow = options.shadow;
    if (typeof shadow === 'boolean') {
      root = shadow ? 'shadow' : 'light';
    } else if (isPlainRecord(shadow)) {
      for (const key of Object.keys(shadow)) {
        if (!SHADOW_OPTION_KEYS.has(key)) {
          invalidOptions(
            file,
            node,
            `defineElement shadow option "${key}" is not supported; use mode and delegatesFocus`,
          );
        }
      }
      if (Object.hasOwn(shadow, 'mode')) {
        const mode = shadow.mode;
        if (mode !== 'open' && mode !== 'closed') {
          invalidOptions(file, node, 'defineElement shadow.mode must be "open" or "closed"');
        }
      }
      if (Object.hasOwn(shadow, 'delegatesFocus') && typeof shadow.delegatesFocus !== 'boolean') {
        invalidOptions(file, node, 'defineElement shadow.delegatesFocus must be a boolean literal');
      }
      root = shadow.mode === 'closed' ? 'closed' : 'shadow';
      delegatesFocus = shadow.delegatesFocus === true;
    } else {
      invalidOptions(
        file,
        node,
        'defineElement shadow must be a boolean or an object with static mode/delegatesFocus',
      );
    }
  }
  if (has('props')) {
    const props = options.props;
    if (!isPlainRecord(props)) {
      invalidOptions(file, node, 'defineElement props must be an object of property options');
    }
    for (const [name, config] of Object.entries(props)) {
      if (
        !PROPERTY_NAME_PATTERN.test(name) ||
        ['__proto__', 'constructor', 'prototype'].includes(name)
      ) {
        invalidOptions(file, node, `defineElement props has an invalid property name "${name}"`);
      }
      if (!isPlainRecord(config)) {
        invalidOptions(file, node, `defineElement props.${name} must be a property options object`);
      }
      for (const key of Object.keys(config)) {
        if (!PROPERTY_OPTION_KEYS.has(key)) {
          invalidOptions(
            file,
            node,
            `defineElement props.${name} option "${key}" is not supported; use attribute and reflect`,
          );
        }
      }
      if (Object.hasOwn(config, 'attribute')) {
        const attribute = config.attribute;
        if (attribute !== false && !(typeof attribute === 'string' && attribute.length > 0)) {
          invalidOptions(
            file,
            node,
            `defineElement props.${name}.attribute must be a non-empty string or false`,
          );
        }
      }
      if (Object.hasOwn(config, 'reflect') && typeof config.reflect !== 'boolean') {
        invalidOptions(file, node, `defineElement props.${name}.reflect must be a boolean literal`);
      }
    }
  }
  return {
    root,
    delegatesFocus,
    formAssociated: options.formAssociated === true,
  };
}

function propsType(
  fn: ts.FunctionLikeDeclaration,
  file: ts.SourceFile,
): Record<string, unknown> | undefined {
  const parameter = fn.parameters[0];
  if (!parameter) return undefined;
  let type = parameter.type;
  if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const name = type.typeName.text;
    const declaration = file.statements.find(
      (statement) =>
        (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
        statement.name.text === name,
    );
    if (declaration && ts.isInterfaceDeclaration(declaration)) {
      return propertyDefaults(declaration.members, file);
    }
    if (declaration && ts.isTypeAliasDeclaration(declaration)) type = declaration.type;
  }
  if (type && ts.isTypeLiteralNode(type)) return propertyDefaults(type.members, file);
  failAt(
    file,
    parameter.type ?? parameter,
    DEFINED_ELEMENT_DIAGNOSTIC.PROPS_INVALID,
    'defineElement props require a local interface or an object type',
  );
}

function propertyDefaults(
  members: ts.NodeArray<ts.TypeElement>,
  file: ts.SourceFile,
): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null);
  for (const member of members) {
    if (!ts.isPropertySignature(member) || !member.type)
      failAt(
        file,
        member,
        DEFINED_ELEMENT_DIAGNOSTIC.PROPS_INVALID,
        'defineElement props must be properties',
      );
    const name = propertyName(member.name);
    if (!name || ['__proto__', 'constructor', 'prototype'].includes(name))
      failAt(
        file,
        member.name,
        DEFINED_ELEMENT_DIAGNOSTIC.PROPS_INVALID,
        'Invalid defineElement property',
      );
    const type = member.type;
    if (type.kind === ts.SyntaxKind.StringKeyword) result[name] = '';
    else if (type.kind === ts.SyntaxKind.NumberKeyword) result[name] = 0;
    else if (type.kind === ts.SyntaxKind.BooleanKeyword) result[name] = false;
    else if (
      ts.isArrayTypeNode(type) ||
      (ts.isTypeReferenceNode(type) && type.typeName.getText() === 'Array')
    )
      result[name] = [];
    else if (
      ts.isTypeLiteralNode(type) ||
      (ts.isTypeReferenceNode(type) && type.typeName.getText() === 'Record')
    )
      result[name] = {};
    else
      failAt(
        file,
        member.type,
        DEFINED_ELEMENT_DIAGNOSTIC.PROPS_INVALID,
        `Unsupported defineElement prop type for ${name}: ${type.getText()}`,
      );
  }
  return result;
}

function isDefaultExportStatement(statement: ts.Statement): boolean {
  if (ts.isExportAssignment(statement)) return !statement.isExportEquals;
  if (
    (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
    hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
  )
    return true;
  if (
    ts.isExportDeclaration(statement) &&
    statement.exportClause !== undefined &&
    ts.isNamedExports(statement.exportClause)
  )
    return statement.exportClause.elements.some((element) => element.name.text === 'default');
  return false;
}

/** Exported names of one statement (excluding `default`, which is tracked separately). */
function exportedNamesOf(statement: ts.Statement): string[] {
  if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause;
    if (clause !== undefined && ts.isNamedExports(clause)) {
      return clause.elements
        .map((element) => element.name.text)
        .filter((name) => name !== 'default');
    }
    if (clause !== undefined && ts.isNamespaceExport(clause)) return [clause.name.text];
    return ['*'];
  }
  if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) return [];
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) =>
      ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
    );
  }
  if (
    (ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement)) &&
    statement.name !== undefined
  ) {
    return hasModifier(statement, ts.SyntaxKind.DefaultKeyword) ? [] : [statement.name.text];
  }
  return [];
}

interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((left, right) => right.start - left.start || right.end - left.end);
  let output = text;
  for (const edit of sorted) {
    output = output.slice(0, edit.start) + edit.value + output.slice(edit.end);
  }
  return output;
}

function uniquePlaceholder(source: string): string {
  let placeholder = '__oe_defined_element';
  while (source.includes(placeholder)) placeholder += '_';
  return placeholder;
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/** The local bindings that resolve to `defineElement` from `@openelement/element`. */
interface DefineElementBindings {
  /** `import { defineElement as de } from '@openelement/element'` local aliases. */
  readonly named: ReadonlySet<string>;
  /** `import * as el from '@openelement/element'` local namespaces. */
  readonly namespaces: ReadonlySet<string>;
}

interface ForeignDefineElementBinding {
  readonly local: string;
  readonly specifier: string;
  readonly kind: 'named' | 'namespace' | 'element-default' | 'destructured';
  readonly node: ts.Node;
}

type LocalDefineElementBinding =
  | { readonly kind: 'direct'; readonly target: 'named' | 'namespace' }
  | {
      readonly kind: 'foreign';
      readonly entry: ForeignDefineElementBinding;
      readonly target: 'named' | 'namespace' | 'element-default';
    };

interface DefineElementImportScan {
  readonly bindings: DefineElementBindings;
  readonly foreign: readonly ForeignDefineElementBinding[];
  readonly moduleBindings: ReadonlyMap<string, LocalDefineElementBinding>;
}

/**
 * Whether a non-root specifier can be a local re-export/path-alias bridge (or a
 * non-root `@openelement/*` subpath) that might re-export `defineElement`.
 * Unrelated third-party packages are intentionally NOT bridges: their own
 * `defineElement` export belongs to them and must be left untouched.
 */
function isBridgeSpecifier(specifier: string): boolean {
  if (specifier === '@openelement/element') return false;
  if (/^(?:\.{1,2}(?:\/|$)|\/|#|@\/|~\/)/.test(specifier)) return true;
  if (specifier.startsWith('@openelement/')) {
    const rest = specifier.slice('@openelement/'.length);
    return rest.includes('/');
  }
  return false;
}

/** A static string member name: `foo.bar` or `foo['bar']` / ``foo[`bar`]``. */
function staticMemberAccess(
  expression: ts.Expression,
): { readonly receiver: ts.Expression; readonly name: string } | null {
  const callee = unwrapExpression(expression);
  if (ts.isPropertyAccessExpression(callee)) {
    return { receiver: callee.expression, name: callee.name.text };
  }
  if (ts.isElementAccessExpression(callee)) {
    const argument = unwrapExpression(callee.argumentExpression);
    if (ts.isStringLiteralLike(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) {
      return { receiver: callee.expression, name: argument.text };
    }
  }
  return null;
}

function bindingElementName(element: ts.BindingElement): string | undefined {
  const name = element.propertyName ?? element.name;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (ts.isComputedPropertyName(name)) {
    const expression = unwrapExpression(name.expression);
    if (ts.isStringLiteralLike(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
      return expression.text;
    }
  }
  return undefined;
}

function collectBindingIdentifierNames(pattern: ts.BindingName, names: string[]): void {
  if (ts.isIdentifier(pattern)) {
    names.push(pattern.text);
    return;
  }
  for (const element of pattern.elements) {
    if (ts.isBindingElement(element)) collectBindingIdentifierNames(element.name, names);
  }
}

function namespaceDestructureBindings(
  pattern: ts.ObjectBindingPattern,
  initializer: ts.Expression | undefined,
  resolve: (name: string) => LocalDefineElementBinding | null | undefined,
): {
  readonly aliases: ReadonlyMap<string, LocalDefineElementBinding>;
  readonly shadowed: readonly string[];
} | null {
  if (initializer === undefined) return null;
  const expression = unwrapExpression(initializer);
  if (!ts.isIdentifier(expression)) return null;
  const source = resolve(expression.text);
  if (source === undefined || source === null) return null;
  if (source.kind === 'direct' && source.target !== 'namespace') return null;
  if (
    source.kind === 'foreign' &&
    source.target !== 'namespace' &&
    source.target !== 'element-default'
  ) {
    return null;
  }
  const aliases = new Map<string, LocalDefineElementBinding>();
  const shadowed: string[] = [];
  for (const element of pattern.elements) {
    if (!ts.isBindingElement(element)) continue;
    const imported = bindingElementName(element);
    const local = ts.isIdentifier(element.name) ? element.name.text : undefined;
    if (imported === 'defineElement' && local !== undefined) {
      if (source.kind === 'direct') {
        aliases.set(local, { kind: 'direct', target: 'named' });
      } else {
        aliases.set(local, {
          kind: 'foreign',
          target: 'named',
          entry: {
            local,
            specifier: source.entry.specifier,
            kind: 'destructured',
            node: element,
          },
        });
      }
      continue;
    }
    const nested: string[] = [];
    collectBindingIdentifierNames(element.name, nested);
    shadowed.push(...nested);
  }
  return { aliases, shadowed };
}

type LexicalBinding = LocalDefineElementBinding | null; // null = shadowed
interface LexicalScope {
  readonly parent: LexicalScope | null;
  readonly bindings: ReadonlyMap<string, LexicalBinding>;
}

function resolveLexicalBinding(scope: LexicalScope, name: string): LexicalBinding | undefined {
  for (let current: LexicalScope | null = scope; current !== null; current = current.parent) {
    if (current.bindings.has(name)) return current.bindings.get(name)!;
  }
  return undefined;
}

function addVariableDeclarations(
  bindings: Map<string, LexicalBinding>,
  declarations: readonly ts.VariableDeclaration[],
  outer: LexicalScope,
): void {
  const currentScope: LexicalScope = { parent: outer, bindings };
  for (const declaration of declarations) {
    if (ts.isObjectBindingPattern(declaration.name)) {
      const destructured = namespaceDestructureBindings(
        declaration.name,
        declaration.initializer,
        (name) => resolveLexicalBinding(currentScope, name),
      );
      if (destructured !== null) {
        for (const [name, binding] of destructured.aliases) bindings.set(name, binding);
        for (const name of destructured.shadowed) bindings.set(name, null);
        continue;
      }
    }
    const names: string[] = [];
    collectBindingIdentifierNames(declaration.name, names);
    for (const name of names) bindings.set(name, null);
  }
}

function childLexicalScope(node: ts.Node, parent: LexicalScope): LexicalScope | null {
  if (ts.isBlock(node) || ts.isModuleBlock(node) || ts.isCaseBlock(node)) {
    const bindings = new Map<string, LexicalBinding>();
    const declarations: ts.VariableDeclaration[] = [];
    const statements: readonly ts.Statement[] = ts.isCaseBlock(node)
      ? node.clauses.flatMap((clause) => [...clause.statements])
      : node.statements;
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) {
        declarations.push(...statement.declarationList.declarations);
      } else if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
        statement.name !== undefined
      ) {
        bindings.set(statement.name.text, null);
      }
    }
    addVariableDeclarations(bindings, declarations, parent);
    return { parent, bindings };
  }
  if (ts.isFunctionLike(node)) {
    const bindings = new Map<string, LexicalBinding>();
    for (const parameter of node.parameters) {
      const names: string[] = [];
      collectBindingIdentifierNames(parameter.name, names);
      for (const name of names) bindings.set(name, null);
    }
    if (ts.isFunctionExpression(node) && node.name !== undefined) {
      bindings.set(node.name.text, null);
    }
    return { parent, bindings };
  }
  if (ts.isCatchClause(node) && node.variableDeclaration !== undefined) {
    const bindings = new Map<string, LexicalBinding>();
    const names: string[] = [];
    collectBindingIdentifierNames(node.variableDeclaration.name, names);
    for (const name of names) bindings.set(name, null);
    return { parent, bindings };
  }
  if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
    const error = node.initializer;
    if (error !== undefined && ts.isVariableDeclarationList(error)) {
      const bindings = new Map<string, LexicalBinding>();
      addVariableDeclarations(bindings, error.declarations, parent);
      return { parent, bindings };
    }
  }
  return null;
}

function classifyDefineElementCallee(
  expression: ts.Expression,
  scope: LexicalScope,
):
  | { readonly kind: 'direct' }
  | { readonly kind: 'foreign'; readonly entry: ForeignDefineElementBinding }
  | null {
  const callee = unwrapExpression(expression);
  if (ts.isIdentifier(callee)) {
    const binding = resolveLexicalBinding(scope, callee.text);
    if (binding === undefined || binding === null) return null;
    if (binding.kind === 'direct') return binding.target === 'named' ? { kind: 'direct' } : null;
    return binding.target === 'named' || binding.target === 'element-default'
      ? { kind: 'foreign', entry: binding.entry }
      : null;
  }
  const member = staticMemberAccess(callee);
  if (member === null || member.name !== 'defineElement') return null;
  const receiver = unwrapExpression(member.receiver);
  if (!ts.isIdentifier(receiver)) return null;
  const binding = resolveLexicalBinding(scope, receiver.text);
  if (binding === undefined || binding === null) return null;
  if (binding.kind === 'direct') {
    return binding.target === 'namespace' ? { kind: 'direct' } : null;
  }
  return binding.target === 'namespace' || binding.target === 'element-default'
    ? { kind: 'foreign', entry: binding.entry }
    : null;
}

function walkDefineElementCalls(
  file: ts.SourceFile,
  scan: DefineElementImportScan,
): {
  readonly direct: ts.CallExpression[];
  readonly foreign: ForeignDefineElementUse[];
} {
  const direct: ts.CallExpression[] = [];
  const foreign: ForeignDefineElementUse[] = [];
  const moduleScope: LexicalScope = { parent: null, bindings: scan.moduleBindings };
  const visit = (node: ts.Node, scope: LexicalScope): void => {
    if (node === file) {
      ts.forEachChild(node, (child) => visit(child, scope));
      return;
    }
    const nextScope = childLexicalScope(node, scope) ?? scope;
    if (ts.isCallExpression(node)) {
      const target = classifyDefineElementCallee(node.expression, nextScope);
      if (target?.kind === 'direct') direct.push(node);
      else if (target?.kind === 'foreign') foreign.push({ call: node, binding: target.entry });
    }
    ts.forEachChild(node, (child) => visit(child, nextScope));
  };
  visit(file, moduleScope);
  return { direct, foreign };
}

/**
 * Classify the module's imports into the direct `@openelement/element`
 * `defineElement` bindings the compiler owns and the bridge/foreign spellings
 * that must fail with a clear build diagnostic instead of compiling ordinary
 * JSX that throws at runtime.
 */
function scanDefineElementImports(file: ts.SourceFile): DefineElementImportScan {
  const named = new Set<string>();
  const namespaces = new Set<string>();
  const foreign: ForeignDefineElementBinding[] = [];
  const moduleBindings = new Map<string, LocalDefineElementBinding>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    const fromElement = specifier === '@openelement/element';
    const bridge = isBridgeSpecifier(specifier);
    if (clause.name !== undefined) {
      if (fromElement || bridge) {
        const entry: ForeignDefineElementBinding = {
          local: clause.name.text,
          specifier,
          kind: 'element-default',
          node: clause.name,
        };
        foreign.push(entry);
        moduleBindings.set(clause.name.text, {
          kind: 'foreign',
          target: 'element-default',
          entry,
        });
      }
    }
    const importBindings = clause.namedBindings;
    if (importBindings === undefined) continue;
    if (ts.isNamespaceImport(importBindings)) {
      const local = importBindings.name.text;
      if (fromElement) {
        namespaces.add(local);
        moduleBindings.set(local, { kind: 'direct', target: 'namespace' });
      } else if (bridge) {
        const entry: ForeignDefineElementBinding = {
          local: importBindings.name.text,
          specifier,
          kind: 'namespace',
          node: importBindings.name,
        };
        foreign.push(entry);
        moduleBindings.set(local, { kind: 'foreign', target: 'namespace', entry });
      }
      continue;
    }
    for (const element of importBindings.elements) {
      if (element.isTypeOnly) continue;
      const imported = (element.propertyName ?? element.name).text;
      const local = element.name.text;
      if (fromElement) {
        if (imported === 'defineElement') {
          named.add(local);
          moduleBindings.set(local, { kind: 'direct', target: 'named' });
        }
      } else if (bridge && imported === 'defineElement') {
        const entry: ForeignDefineElementBinding = {
          local,
          specifier,
          kind: 'named',
          node: element,
        };
        foreign.push(entry);
        moduleBindings.set(local, { kind: 'foreign', target: 'named', entry });
      }
    }
  }
  // Namespace destructuring at module scope: `const { defineElement } = el`.
  const initialScope: LexicalScope = { parent: null, bindings: moduleBindings };
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isObjectBindingPattern(declaration.name)) continue;
      const destructured = namespaceDestructureBindings(
        declaration.name,
        declaration.initializer,
        (name) => resolveLexicalBinding(initialScope, name),
      );
      if (destructured === null) continue;
      for (const [local, binding] of destructured.aliases) {
        moduleBindings.set(local, binding);
        if (binding.kind === 'direct') named.add(local);
        else foreign.push(binding.entry);
      }
    }
  }
  return { bindings: { named, namespaces }, foreign, moduleBindings };
}

function isDefineElementCallee(
  expression: ts.Expression,
  bindings: DefineElementBindings,
): boolean {
  const callee = unwrapExpression(expression);
  if (ts.isIdentifier(callee)) return bindings.named.has(callee.text);
  const member = staticMemberAccess(callee);
  if (member === null || member.name !== 'defineElement') return false;
  const receiver = unwrapExpression(member.receiver);
  return ts.isIdentifier(receiver) && bindings.namespaces.has(receiver.text);
}

/** The direct `defineElement` call this expression is, or null. */
function defineElementCall(
  node: ts.Expression,
  bindings: DefineElementBindings,
): ts.CallExpression | null {
  const expression = unwrapExpression(node);
  return ts.isCallExpression(expression) && isDefineElementCallee(expression.expression, bindings)
    ? expression
    : null;
}

interface ForeignDefineElementUse {
  readonly call: ts.CallExpression;
  readonly binding: ForeignDefineElementBinding;
}

/**
 * Calls of an imported defineElement that does not come directly from
 * `@openelement/element`. A re-export bridge and a namespace bridge are the
 * shapes that used to compile as plain JSX and only throw the runtime
 * placeholder after the browser evaluated the module.
 */
function findForeignDefineElementCalls(
  file: ts.SourceFile,
  scan: DefineElementImportScan,
): readonly ForeignDefineElementUse[] {
  return walkDefineElementCalls(file, scan).foreign;
}

function failForeignDefineElementCall(
  file: ts.SourceFile,
  uses: readonly ForeignDefineElementUse[],
): never {
  const first = uses[0]!;
  const { binding } = first;
  const origin =
    binding.kind === 'namespace'
      ? `namespace import \`${binding.local}\` from \`${binding.specifier}\``
      : binding.kind === 'element-default'
        ? `default import \`${binding.local}\` from \`${binding.specifier}\``
        : binding.kind === 'destructured'
          ? `destructured namespace binding \`${binding.local}\` from \`${binding.specifier}\``
          : `re-exported alias \`${binding.local}\` from \`${binding.specifier}\``;
  failAt(
    file,
    first.call,
    DEFINED_ELEMENT_DIAGNOSTIC.IMPORT_INVALID,
    `defineElement must be imported directly from \`@openelement/element\`; the ${origin} ` +
      'cannot be resolved statically, so the module would compile as ordinary JSX and call the ' +
      "runtime placeholder at execution time. Import { defineElement } from '@openelement/element' " +
      'in this module instead of re-exporting it through a bridge.',
  );
}

/** True when a default export statement points at the compiled element. */
function isElementDefaultStatement(
  statement: ts.Statement,
  componentName: string,
  bindingName: string | null,
): boolean {
  if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
    const expression = unwrapExpression(statement.expression);
    return (
      ts.isIdentifier(expression) &&
      (expression.text === componentName || expression.text === bindingName)
    );
  }
  if (
    ts.isExportDeclaration(statement) &&
    !statement.isTypeOnly &&
    statement.moduleSpecifier === undefined &&
    statement.exportClause !== undefined &&
    ts.isNamedExports(statement.exportClause)
  ) {
    for (const element of statement.exportClause.elements) {
      if (element.name.text !== 'default') continue;
      const local = (element.propertyName ?? element.name).text;
      return local === componentName || local === bindingName;
    }
  }
  return false;
}

/** A top-level import with no value bindings: `import './x'` or `import {} from './x'`. */
function isSideEffectOnlyImport(statement: ts.ImportDeclaration): boolean {
  const clause = statement.importClause;
  return (
    clause === undefined ||
    (!clause.isTypeOnly &&
      clause.name === undefined &&
      clause.namedBindings !== undefined &&
      ts.isNamedImports(clause.namedBindings) &&
      clause.namedBindings.elements.length === 0)
  );
}

/**
 * Collect the module's binding-less top-level imports. A stylesheet import
 * becomes a style-adoption edge; every other side-effect import is preserved
 * verbatim. Imports with value bindings (and type-only imports) are not
 * side-effect-only: the generated lane re-emits the bindings it reads and a
 * mixed module's base keeps them.
 */
function collectSideEffectImports(
  file: ts.SourceFile,
  source: string,
): DefinedElementSideEffectImports | undefined {
  const styles: string[] = [];
  const seenStyleKeys = new Set<string>();
  const scripts: DefinedElementSideEffectScript[] = [];
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    if (!isSideEffectOnlyImport(statement)) continue;
    const specifier = statement.moduleSpecifier.text;
    if (isStyleSideEffectSpecifier(specifier)) {
      const key = inlineStyleSpecifier(specifier);
      if (!seenStyleKeys.has(key)) {
        seenStyleKeys.add(key);
        styles.push(specifier);
      }
    } else {
      scripts.push({
        specifier,
        statement: source.slice(statement.getStart(file), statement.end),
      });
    }
  }
  return styles.length === 0 && scripts.length === 0 ? undefined : { styles, scripts };
}

/**
 * Whether a Vite module id names an installed dependency. Packaged/third-party
 * modules are never normalized as authored `defineElement` sources: the plugin
 * transform must not error on a library that happens to export a function with
 * the same name, and a consumer's `node_modules` tree is outside the source
 * compilation boundary.
 */
export function isNodeModulesModuleId(id: string): boolean {
  const path = id.split(/[?#]/, 1)[0]!.replace(/\\/g, '/');
  return path.split('/').includes('node_modules');
}

/** Translate the public declaration into the existing generated-element compiler contract. */
export function normalizeDefinedElement(source: string, id: string): DefinedElementSource | null {
  if (isNodeModulesModuleId(id)) return null;
  if (!source.includes('defineElement') || !/\.[cm]?[jt]sx?(?:\?|$)/.test(id)) return null;
  const file = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const importScan = scanDefineElementImports(file);
  const bindings = importScan.bindings;
  const foreignCalls = findForeignDefineElementCalls(file, importScan);
  if (foreignCalls.length > 0) failForeignDefineElementCall(file, foreignCalls);
  if (bindings.named.size === 0 && bindings.namespaces.size === 0) return null;

  interface DefineElementDeclaration {
    readonly statement: ts.Statement;
    readonly call: ts.CallExpression;
    readonly declarator: ts.VariableDeclaration | null;
    readonly bindingName: string | null;
    readonly directDefault: boolean;
  }

  const declarations: DefineElementDeclaration[] = [];
  for (const statement of file.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const call = defineElementCall(statement.expression, bindings);
      if (call !== null) {
        declarations.push({
          statement,
          call,
          declarator: null,
          bindingName: null,
          directDefault: true,
        });
      }
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!declaration.initializer || !ts.isIdentifier(declaration.name)) continue;
      const call = defineElementCall(declaration.initializer, bindings);
      if (call === null) continue;
      declarations.push({
        statement,
        call,
        declarator: declaration,
        bindingName: declaration.name.text,
        directDefault: false,
      });
    }
  }

  const allAliasCalls = walkDefineElementCalls(file, importScan).direct;
  if (declarations.length === 0) {
    if (allAliasCalls.length === 0) return null;
    failAt(
      file,
      allAliasCalls[0]!,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement must be called at module top level and assigned to a module binding or the default export',
    );
  }
  if (declarations.length > 1) {
    failAt(
      file,
      declarations[1]!.statement,
      DEFINED_ELEMENT_DIAGNOSTIC.MULTIPLE,
      'One defineElement declaration is supported per module',
    );
  }
  const found = declarations[0]!;
  for (const callNode of allAliasCalls) {
    if (callNode === found.call) continue;
    failAt(
      file,
      callNode,
      DEFINED_ELEMENT_DIAGNOSTIC.MULTIPLE,
      'One defineElement declaration is supported per module',
    );
  }
  const { statement, call, declarator, bindingName, directDefault } = found;
  const [componentNode, rawOptionsNode] = call.arguments;
  const component = componentNode === undefined ? undefined : unwrapExpression(componentNode);
  const optionsNode = rawOptionsNode === undefined ? undefined : unwrapExpression(rawOptionsNode);
  if (!component || !ts.isIdentifier(component) || !optionsNode) {
    failAt(
      file,
      call,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement requires a local named component and literal options',
    );
  }
  const componentName = component.text;
  const fn = file.statements.find(
    (node): node is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(node) && node.name?.text === componentName,
  );
  if (!fn)
    failAt(
      file,
      component,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement component must be a local function declaration',
    );
  const fnDefault = hasModifier(fn, ts.SyntaxKind.DefaultKeyword);
  const fnExported = hasModifier(fn, ts.SyntaxKind.ExportKeyword);
  const fnName = fn.name?.text ?? componentName;
  const options = optionsLiteral(optionsNode, file) as Record<string, unknown>;
  if (!options || typeof options !== 'object' || Array.isArray(options))
    failAt(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
      'Invalid defineElement options',
    );
  // `optionsLiteral` already rejected any explicit `styles` key (including an
  // empty array, `undefined`, a getter or shorthand) and every options shape
  // that could hide one, all with STYLES_UNSUPPORTED. This guard documents the
  // post-condition for the typed options value the rest of the normalizer reads.
  if (Object.hasOwn(options, 'styles')) failStylesUnsupported(file, optionsNode);
  const validated = validateDefinedElementOptions(file, optionsNode, options);
  const normalizedStem = basename(id.split('?')[0]!)
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  // Trim edge hyphens without a backtracking regex: the compiler derives the
  // stem from a module path, so keep this linear even for hostile repetition.
  let stemStart = 0;
  let stemEnd = normalizedStem.length;
  while (stemStart < stemEnd && normalizedStem.charCodeAt(stemStart) === 45) stemStart += 1;
  while (stemEnd > stemStart && normalizedStem.charCodeAt(stemEnd - 1) === 45) stemEnd -= 1;
  const stem = normalizedStem.slice(stemStart, stemEnd) || 'component';
  const tag =
    (typeof options.tag === 'string' ? options.tag : undefined) ??
    'oe-' + stem + '-' + createHash('sha256').update(id).digest('hex').slice(0, 8);
  if (typeof tag !== 'string' || !isValidTagName(tag))
    failAt(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.TAG_INVALID,
      `Invalid custom element tag ${JSON.stringify(tag)}: use a lowercase ASCII custom-element name with at least one hyphen that is not a reserved or xml-prefixed name`,
    );
  const root = validated.root;
  const propOptions = isPlainRecord(options.props)
    ? (options.props as Record<string, Record<string, unknown>>)
    : undefined;
  const defaults = propsType(fn, file);
  const properties =
    defaults === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(defaults).map(([name, value]) => [
            name,
            { default: value, ...propOptions?.[name] },
          ]),
        );
  const policy = {
    tag,
    root,
    ...(validated.delegatesFocus ? { delegatesFocus: true } : {}),
    ...(validated.formAssociated ? { formAssociated: true } : {}),
    ...(properties === undefined ? {} : { properties }),
  };

  let elementDefault = false;
  let otherDefault = false;
  const otherExportNames: string[] = [];
  for (const statementNode of file.statements) {
    if (statementNode === statement) {
      if (ts.isVariableStatement(statementNode)) {
        for (const name of exportedNamesOf(statementNode)) {
          if (name !== bindingName) otherExportNames.push(name);
        }
      }
      continue;
    }
    if (statementNode === fn) {
      if (fnDefault) elementDefault = true;
      else if (fnExported) otherExportNames.push(componentName);
      continue;
    }
    if (isDefaultExportStatement(statementNode)) {
      if (isElementDefaultStatement(statementNode, componentName, bindingName))
        elementDefault = true;
      else otherDefault = true;
      // A single export clause can combine `default` with other named exports
      // (`export { Widget as default, Widget as Named, helper }`). The default
      // specifier is removed in the synthetic compile view, so the base module
      // must be preserved to keep those sibling names exported.
      otherExportNames.push(...exportedNamesOf(statementNode));
      continue;
    }
    otherExportNames.push(...exportedNamesOf(statementNode));
  }
  const bindingExportNames: string[] = [];
  if (bindingName !== null) {
    if (ts.isVariableStatement(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      bindingExportNames.push(bindingName);
    }
    for (const statementNode of file.statements) {
      if (
        !ts.isExportDeclaration(statementNode) ||
        statementNode.isTypeOnly ||
        statementNode.moduleSpecifier !== undefined ||
        statementNode.exportClause === undefined ||
        !ts.isNamedExports(statementNode.exportClause)
      )
        continue;
      for (const element of statementNode.exportClause.elements) {
        const local = (element.propertyName ?? element.name).text;
        if (local === bindingName) bindingExportNames.push(element.name.text);
      }
    }
  }
  const named =
    bindingName !== null && bindingExportNames.includes(bindingName) ? bindingName : undefined;
  const hadExistingDefault = otherDefault;
  const defaultWasDefineElement = directDefault || elementDefault;
  const hasOtherExports = otherExportNames.length > 0;
  const needsMerge = hadExistingDefault || hasOtherExports;

  // The compiler's generated-element lane needs a default-exported local
  // function plus the sidecar policy. Build that synthetic view from the
  // authored module without deleting the component function or any other
  // authored statement it still provides.
  const compileEdits: TextEdit[] = [];
  for (const statementNode of file.statements) {
    if (statementNode === statement || statementNode === fn) continue;
    if (isDefaultExportStatement(statementNode)) {
      compileEdits.push({
        start: statementNode.getStart(file),
        end: statementNode.end,
        value: '',
      });
    }
  }
  if (fnExported || fnDefault) {
    for (const modifier of ts.getModifiers(fn) ?? []) {
      if (
        modifier.kind === ts.SyntaxKind.ExportKeyword ||
        modifier.kind === ts.SyntaxKind.DefaultKeyword
      ) {
        let end = modifier.end;
        while (end < source.length && /\s/.test(source[end]!)) end += 1;
        compileEdits.push({ start: modifier.getStart(file), end, value: '' });
      }
    }
  }
  if (ts.isExportAssignment(statement)) {
    compileEdits.push({
      start: statement.getStart(file),
      end: statement.end,
      value: `export default ${componentName};`,
    });
  } else if (ts.isVariableStatement(statement)) {
    const declarations = statement.declarationList.declarations;
    const declaratorIndex = declarator === null ? -1 : declarations.indexOf(declarator);
    if (declarations.length === 1) {
      compileEdits.push({
        start: statement.getStart(file),
        end: statement.end,
        value: `export default ${componentName};`,
      });
    } else if (declaratorIndex >= 0) {
      if (declaratorIndex === 0) {
        compileEdits.push({
          start: declarations[0]!.getStart(file),
          end: declarations[1]!.getStart(file),
          value: '',
        });
      } else {
        compileEdits.push({
          start: declarations[declaratorIndex - 1]!.end,
          end: declarations[declaratorIndex]!.end,
          value: '',
        });
      }
      compileEdits.push({
        start: statement.end,
        end: statement.end,
        value: `\nexport default ${componentName};`,
      });
    }
  }
  const compileSource =
    applyEdits(source, compileEdits) + `\nexport const openElement = ${JSON.stringify(policy)};\n`;

  let merge: DefinedElementMerge | undefined;
  if (needsMerge) {
    const placeholder = uniquePlaceholder(source);
    const baseEdits: TextEdit[] = [];
    // Replace the defineElement call itself: a binding keeps its declaration
    // (`export const X = placeholder;` / `const X = placeholder;` / a multi-
    // declarator list keeps its other declarators), and `export default
    // defineElement(...)` becomes `export default placeholder;`.
    baseEdits.push({ start: call.getStart(file), end: call.end, value: placeholder });
    const fnStart = fn.getStart(file);
    const fnEnd = fn.end;
    if (fnDefault) {
      // The component function WAS the module's default export; it becomes the
      // compiled element class, never a dangling identifier.
      baseEdits.push({ start: fnStart, end: fnEnd, value: `export default ${placeholder};` });
    } else if (fnExported) {
      // A named export of the component function becomes an alias of the
      // compiled element class (the authored function no longer exists).
      baseEdits.push({
        start: fnStart,
        end: fnEnd,
        value: `export { ${placeholder} as ${fnName} };`,
      });
    } else {
      baseEdits.push({ start: fnStart, end: fnEnd, value: '' });
    }
    const callStart = call.getStart(file);
    const callEnd = call.end;
    const inside = (node: ts.Node, start: number, end: number): boolean =>
      node.getStart(file) >= start && node.end <= end;
    const rewrite = (node: ts.Node): void => {
      if (inside(node, fnStart, fnEnd) || inside(node, callStart, callEnd)) return;
      if (ts.isIdentifier(node) && node.text === componentName) {
        const parent = node.parent;
        if (
          (ts.isJsxOpeningElement(parent) ||
            ts.isJsxSelfClosingElement(parent) ||
            ts.isJsxClosingElement(parent)) &&
          parent.tagName === node
        ) {
          failAt(
            file,
            node,
            DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
            `defineElement component ${componentName} is compiled as custom element <${tag}>; ` +
              `render it by tag (<${tag} />) instead of a JSX component reference <${componentName} />`,
          );
        }
        if (ts.isExportSpecifier(parent)) {
          const exportDeclaration = parent.parent?.parent;
          if (
            exportDeclaration !== undefined &&
            ts.isExportDeclaration(exportDeclaration) &&
            exportDeclaration.moduleSpecifier !== undefined
          )
            return;
          if (parent.propertyName === node) {
            // `export { Widget as Foo }` — local binding position.
            baseEdits.push({ start: node.getStart(file), end: node.end, value: placeholder });
          } else if (parent.propertyName === undefined && parent.name === node) {
            // `export { Widget }` — keep the exported name while pointing at
            // the element class.
            baseEdits.push({
              start: parent.getStart(file),
              end: parent.end,
              value: `${placeholder} as ${node.text}`,
            });
          }
          return;
        }
        if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
          // `{ Widget }` must keep its property key when the value changes.
          baseEdits.push({
            start: parent.getStart(file),
            end: parent.end,
            value: `${node.text}: ${placeholder}`,
          });
          return;
        }
        if (isReferenceIdentifier(node)) {
          baseEdits.push({ start: node.getStart(file), end: node.end, value: placeholder });
        }
        return;
      }
      ts.forEachChild(node, rewrite);
    };
    for (const statementNode of file.statements) {
      if (statementNode === fn) continue;
      if (ts.isImportDeclaration(statementNode)) continue;
      if (ts.isExportDeclaration(statementNode) && statementNode.moduleSpecifier !== undefined)
        continue;
      if (statementNode === statement) {
        // The defineElement call is replaced as a whole; sibling declarators in
        // the same statement may still reference the component function.
        if (ts.isVariableStatement(statementNode)) {
          for (const declaration of statementNode.declarationList.declarations) {
            if (declaration === declarator || declaration.initializer === undefined) continue;
            rewrite(declaration.initializer);
          }
        }
        continue;
      }
      rewrite(statementNode);
    }
    merge = {
      mode: hadExistingDefault ? 'server' : 'preserve',
      baseSource: applyEdits(source, baseEdits),
      placeholder,
      hadExistingDefault,
      defaultWasDefineElement,
      ...(bindingName === null ? {} : { declaredName: bindingName }),
    };
  }

  const sideEffectImports = collectSideEffectImports(file, source);
  return {
    tag,
    root,
    ...(named === undefined ? {} : { named }),
    ...(sideEffectImports === undefined ? {} : { sideEffectImports }),
    source: compileSource,
    ...(merge === undefined ? {} : { merge }),
  };
}

/* -------------------------------------------------------------------------- */
/* Mixed-module merge                                                          */
/* -------------------------------------------------------------------------- */

interface GeneratedModuleParts {
  readonly imports: string[];
  readonly body: string;
  readonly defaultLocal: string;
  readonly exports: ReadonlyArray<readonly [exported: string, local: string]>;
}

function collectTopLevelBindings(file: ts.SourceFile): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name) names.set(clause.name.text, '');
      const bindings = clause?.namedBindings;
      if (bindings) {
        if (ts.isNamespaceImport(bindings)) names.set(bindings.name.text, '');
        else for (const element of bindings.elements) names.set(element.name.text, '');
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.set(declaration.name.text, '');
      }
    } else if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name
    ) {
      names.set(statement.name.text, '');
    }
  }
  return names;
}

function isReferenceIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (parent === undefined) return true;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isQualifiedName(parent) && parent.right === node) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
  if (ts.isMethodDeclaration(parent) && parent.name === node) return false;
  if (ts.isPropertySignature(parent) && parent.name === node) return false;
  if (ts.isBindingElement(parent) && parent.propertyName === node) return false;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return false;
  if (ts.isLabeledStatement(parent)) return false;
  return true;
}

function rewriteGeneratedModule(generatedCode: string, prefix: string): GeneratedModuleParts {
  const file = ts.createSourceFile(
    'defined-element.generated.js',
    generatedCode,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  let next = 0;
  const fresh = (): string => `${prefix}${next++}`;
  const rename = new Map<string, string>();
  for (const name of collectTopLevelBindings(file).keys()) rename.set(name, fresh());
  const edits: TextEdit[] = [];
  const imports: string[] = [];
  const exports: Array<readonly [string, string]> = [];
  const removedRanges: Array<readonly [number, number]> = [];
  let defaultLocal = '';

  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const start = statement.getStart(file);
      edits.push({ start, end: statement.end, value: '' });
      removedRanges.push([start, statement.end]);
      const clause = statement.importClause;
      const specifier = statement.moduleSpecifier.getText(file);
      const attributes =
        statement.attributes === undefined ? '' : ` ${statement.attributes.getText(file)}`;
      if (clause === undefined) {
        imports.push(`import ${specifier}${attributes};`);
        continue;
      }
      const parts: string[] = [];
      if (clause.name !== undefined) parts.push(rename.get(clause.name.text) ?? clause.name.text);
      const bindings = clause.namedBindings;
      if (bindings !== undefined) {
        if (ts.isNamespaceImport(bindings)) {
          parts.push(`* as ${rename.get(bindings.name.text) ?? bindings.name.text}`);
        } else {
          const items = bindings.elements.map((element) => {
            const imported = element.propertyName
              ? element.propertyName.getText(file)
              : element.name.text;
            const local = rename.get(element.name.text) ?? element.name.text;
            return `${imported} as ${local}`;
          });
          parts.push(`{ ${items.join(', ')} }`);
        }
      }
      const typeOnly = clause.isTypeOnly ? 'type ' : '';
      imports.push(`import ${typeOnly}${parts.join(', ')} from ${specifier}${attributes};`);
      continue;
    }
    if (ts.isExportAssignment(statement)) {
      if (!statement.isExportEquals) {
        const expression = statement.expression;
        defaultLocal = ts.isIdentifier(expression)
          ? (rename.get(expression.text) ?? expression.text)
          : expression.getText(file);
      }
      const start = statement.getStart(file);
      edits.push({ start, end: statement.end, value: '' });
      removedRanges.push([start, statement.end]);
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          const localName = element.propertyName?.text ?? element.name.text;
          const exported = element.name.text;
          const local = rename.get(localName) ?? localName;
          if (exported === 'default') defaultLocal = local;
          else exports.push([exported, local]);
        }
      }
      const start = statement.getStart(file);
      edits.push({ start, end: statement.end, value: '' });
      removedRanges.push([start, statement.end]);
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    const exportModifier = modifiers?.find(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (exportModifier !== undefined) {
      const defaultModifier = modifiers?.find(
        (modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword,
      );
      for (const modifier of [exportModifier, ...(defaultModifier ? [defaultModifier] : [])]) {
        let end = modifier.end;
        while (end < generatedCode.length && /\s/.test(generatedCode[end]!)) end += 1;
        edits.push({ start: modifier.getStart(file), end, value: '' });
      }
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) {
            exports.push([
              declaration.name.text,
              rename.get(declaration.name.text) ?? declaration.name.text,
            ]);
          }
        }
      } else if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
        statement.name
      ) {
        const local = rename.get(statement.name.text) ?? statement.name.text;
        if (defaultModifier !== undefined) defaultLocal = local;
        else exports.push([statement.name.text, local]);
      } else if (
        (ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement) ||
          ts.isEnumDeclaration(statement)) &&
        statement.name
      ) {
        exports.push([statement.name.text, rename.get(statement.name.text) ?? statement.name.text]);
      }
    }
  }

  const insideRemoved = (node: ts.Node): boolean => {
    const start = node.getStart(file);
    return removedRanges.some(
      ([rangeStart, rangeEnd]) => start >= rangeStart && node.end <= rangeEnd,
    );
  };
  const visit = (node: ts.Node): void => {
    if (node !== file && insideRemoved(node)) return;
    if (ts.isIdentifier(node) && rename.has(node.text) && isReferenceIdentifier(node)) {
      edits.push({ start: node.getStart(file), end: node.end, value: rename.get(node.text)! });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  return {
    imports,
    body: applyEdits(generatedCode, edits),
    defaultLocal,
    exports,
  };
}

function collectExportedNames(file: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of file.statements) {
    if (isDefaultExportStatement(statement)) names.add('default');
    for (const name of exportedNamesOf(statement)) names.add(name);
  }
  return names;
}

export interface MergeDefinedElementInput {
  readonly definition: DefinedElementSource;
  readonly generatedCode: string;
  readonly baseCode: string;
}

export interface MergedDefinedElement {
  readonly code: string;
  /** The renamed local binding of the generated element class in `code`. */
  readonly elementLocal: string;
}

/** Quote an authored module specifier; keep single quotes when safe. */
function importSpecifierLiteral(specifier: string): string {
  if (
    !specifier.includes("'") &&
    !specifier.includes('\\') &&
    !/[\r\n\u2028\u2029]/.test(specifier)
  ) {
    return `'${specifier}'`;
  }
  return JSON.stringify(specifier);
}

/**
 * Merge the compiled element module into an authored module that keeps its
 * default page/component export and/or unrelated exports. Both modules' top-level
 * bindings are renamed into a private prefix so the generated helper imports can
 * never collide with authored imports; the placeholder in the base is replaced
 * with the compiled element class.
 */
export function mergeDefinedElementModule(input: MergeDefinedElementInput): MergedDefinedElement {
  const { definition, generatedCode, baseCode } = input;
  const merge = definition.merge;
  if (merge === undefined) throw new Error('mergeDefinedElementModule requires a merge plan');
  let prefix = '__oe_defined_element_bind_';
  while (baseCode.includes(prefix) || generatedCode.includes(prefix)) prefix += '_';
  const generated = rewriteGeneratedModule(generatedCode, prefix);
  if (generated.defaultLocal === '') throw new Error('Missing generated element export');
  const elementLocal = generated.defaultLocal;
  const baseFile = ts.createSourceFile(
    'defined-element.base.tsx',
    baseCode,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const baseExports = collectExportedNames(baseFile);
  const baseImports: string[] = [];
  const baseImportSpecifiers = new Set<string>();
  const baseStyleSideEffectSpecifiers = new Set<string>();
  const baseEdits: TextEdit[] = [];
  for (const statement of baseFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = ts.isStringLiteral(statement.moduleSpecifier)
      ? statement.moduleSpecifier.text
      : undefined;
    // A mixed module's authored stylesheet import belongs to the base module:
    // a page default or ordinary helper still lives in the document, so the
    // native import must stay for Vite's CSS pipeline. A light-root generated
    // element also emits the native import; record it here so the merge can
    // keep one copy of a duplicate side-effect edge. Shadow-root generated
    // styles ride their own `?inline` imports.
    if (
      specifier !== undefined &&
      isSideEffectOnlyImport(statement) &&
      isStyleSideEffectSpecifier(specifier)
    ) {
      baseStyleSideEffectSpecifiers.add(specifier);
    }
    baseImports.push(baseCode.slice(statement.getStart(baseFile), statement.end));
    if (specifier !== undefined) baseImportSpecifiers.add(specifier);
    baseEdits.push({
      start: statement.getStart(baseFile),
      end: statement.end,
      value: '',
    });
  }
  // A compiled server base drops side-effect-only imports (the function
  // frontend re-emits only used bindings). Re-attach each authored side effect
  // once; a preserved base already carries its own import statement. CSS
  // imports stay native in the base (Vite's page CSS pipeline) while a shadow
  // element's inline standalone sheets ride their own `?inline` imports; a
  // light-root generated module emits the native import itself, so recording
  // the specifier here keeps the merge from duplicating that edge.
  for (const style of definition.sideEffectImports?.styles ?? []) {
    if (!baseImportSpecifiers.has(style)) {
      baseImports.push(`import ${importSpecifierLiteral(style)};`);
      baseImportSpecifiers.add(style);
    }
    baseStyleSideEffectSpecifiers.add(style);
  }
  for (const script of definition.sideEffectImports?.scripts ?? []) {
    if (baseImportSpecifiers.has(script.specifier)) continue;
    baseImports.push(script.statement);
    baseImportSpecifiers.add(script.specifier);
  }
  const visitBase = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === merge.placeholder) {
      baseEdits.push({ start: node.getStart(baseFile), end: node.end, value: elementLocal });
    }
    ts.forEachChild(node, visitBase);
  };
  visitBase(baseFile);
  const baseBody = applyEdits(baseCode, baseEdits).trim();

  const generatedImports = generated.imports.filter((statement) => {
    const match = /^import\s+(?:'([^']*)'|"([^"]*)")\s*;?$/.exec(statement.trim());
    const specifier = match?.[1] ?? match?.[2];
    return specifier === undefined || !baseStyleSideEffectSpecifiers.has(specifier);
  });
  const parts: string[] = [...baseImports, ...generatedImports, generated.body.trim()];
  for (const [exported, local] of generated.exports) {
    if (exported === 'default') continue;
    if (exported === definition.named) continue;
    if (baseExports.has(exported)) continue;
    parts.push(`export { ${local} as ${exported} };`);
  }
  if (!merge.hadExistingDefault && !merge.defaultWasDefineElement) {
    parts.push(`export default ${elementLocal};`);
  }
  parts.push(baseBody);
  return { code: parts.filter((part) => part !== '').join('\n') + '\n', elementLocal };
}

/**
 * The generated-element site fact a `defineElement` declaration carries.
 * The declaration itself owns this fact, so both the standalone compiler
 * plugin and the Router dev transform compile the component under the same
 * tag/root instead of asking the host's island scan (which does not own a
 * plain `defineElement` module).
 */
export function definedElementSite(definition: DefinedElementSource): {
  readonly tag: string;
  readonly root: 'light' | 'shadow' | 'closed';
  readonly standalone: true;
  readonly standaloneStyles?: readonly string[];
  readonly standaloneScripts?: readonly string[];
} {
  const sideEffects = definition.sideEffectImports;
  const styles = sideEffects?.styles ?? [];
  // A mixed module's base already carries its non-CSS side effects (the merge
  // re-attaches any a compiled base dropped), so the generated leaf only owns
  // them for a standalone module.
  const scripts =
    definition.merge === undefined
      ? (sideEffects?.scripts.map((script) => script.statement) ?? [])
      : [];
  return {
    tag: definition.tag,
    root: definition.root,
    standalone: true,
    ...(styles.length === 0 ? {} : { standaloneStyles: styles }),
    ...(scripts.length === 0 ? {} : { standaloneScripts: scripts }),
  };
}

/** The self-registration tail appended to a `defineElement` module. */
export function definedElementRegistration(tag: string, binding: string): string {
  const tagJson = JSON.stringify(tag);
  const ssrMarker = JSON.stringify(SSR_REGISTRY_STUB_MARKER);
  return (
    `\nif (typeof customElements !== 'undefined') {\n` +
    `  const previous = customElements.get(${tagJson});\n` +
    `  if (previous && previous !== ${binding} && customElements[${ssrMarker}] !== true) throw new Error('Custom element tag already registered: ${tag}');\n` +
    `  if (!previous || (customElements[${ssrMarker}] === true && previous !== ${binding})) customElements.define(${tagJson}, ${binding});\n` +
    `}\n`
  );
}

/**
 * Resolve the authored base module a mixed `defineElement` module keeps
 * alongside the generated element. A page-bearing base goes through the host's
 * server-component lane (one callback, so every host compiles it the same
 * way); a preserve-mode base ships as authored.
 */
export async function resolveDefinedElementBaseSource(
  definition: DefinedElementSource,
  compileServerBase: (
    baseSource: string,
  ) => Promise<string | null | undefined> | string | null | undefined,
): Promise<string | undefined> {
  const merge = definition.merge;
  if (merge === undefined) return undefined;
  if (merge.mode === 'preserve') return merge.baseSource;
  const compiled = await compileServerBase(merge.baseSource);
  return compiled === null || compiled === undefined ? merge.baseSource : compiled;
}

export interface FinalizedDefinedElementModule {
  readonly code: string;
  /** The generated element class binding in `code` (for tests/diagnostics). */
  readonly elementLocal: string;
  /** True when the element was merged into an authored base module. */
  readonly merged: boolean;
}

/** Top-level import specifiers already present in an emitted module. */
function moduleImportSpecifiers(code: string): Set<string> {
  const file = ts.createSourceFile(
    'defined-element.final.js',
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const specifiers = new Set<string>();
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      specifiers.add(statement.moduleSpecifier.text);
    }
  }
  return specifiers;
}

/**
 * Ensure every authored non-CSS side-effect import survives in the emitted
 * module exactly once. The normal standalone path already carries the authored
 * statements in the generated leaf header (so the leaf source map includes
 * them); this guards direct finalizer callers and a compiled mixed base that
 * dropped them.
 */
function withSideEffectScripts(definition: DefinedElementSource, code: string): string {
  const scripts = definition.sideEffectImports?.scripts ?? [];
  if (scripts.length === 0) return code;
  const present = moduleImportSpecifiers(code);
  const missing = scripts.filter((script) => !present.has(script.specifier));
  if (missing.length === 0) return code;
  return missing.map((script) => script.statement).join('\n') + '\n' + code;
}

/**
 * The ONE definition-module result assembly shared by the build plugin and the
 * Router dev transform: a pure `defineElement` module becomes the generated
 * class plus its self-registration (and declared named export); a mixed module
 * is merged with its compiled/preserved base and then registers the element
 * binding. Keeping this here is what prevents the dev host from drifting from
 * the build path again.
 */
export function finalizeDefinedElementModule(input: {
  readonly definition: DefinedElementSource;
  readonly generatedCode: string;
  readonly mergedBaseCode?: string;
}): FinalizedDefinedElementModule {
  const { definition, generatedCode, mergedBaseCode } = input;
  if (definition.merge !== undefined) {
    if (mergedBaseCode === undefined) {
      throw new Error('defineElement mixed module is missing its base module');
    }
    const merged = mergeDefinedElementModule({
      definition,
      generatedCode,
      baseCode: mergedBaseCode,
    });
    return {
      code:
        withSideEffectScripts(definition, merged.code) +
        definedElementRegistration(definition.tag, merged.elementLocal),
      elementLocal: merged.elementLocal,
      merged: true,
    };
  }
  const binding = /export default (\w+);/.exec(generatedCode)?.[1];
  if (!binding) throw new Error('Missing generated element export');
  const registration = definedElementRegistration(definition.tag, binding);
  const alreadyExported =
    definition.named !== undefined &&
    new RegExp('\\bas\\s+' + definition.named + '\\s*}').test(generatedCode);
  const named =
    definition.named && !alreadyExported ? `export { ${binding} as ${definition.named} };\n` : '';
  return {
    code: withSideEffectScripts(definition, generatedCode) + registration + named,
    elementLocal: binding,
    merged: false,
  };
}
