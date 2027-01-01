/**
 * Option parsing, validation and props-default extraction for `defineElement`,
 * plus the shared AST edit/diagnostic primitives imported by its sibling
 * modules. This module has no dependency on the import, merge or entry modules.
 */
import ts from 'typescript';
import { CompiledElementError } from './semantic-core/compiler-diagnostics.ts';
import { diagnosticAt } from './semantic-core/diagnostics/index.ts';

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
  /**
   * A published component-package module omitted the explicit public `tag`.
   * Component-package tags are the external Web Component contract and must
   * never drift with module paths or upgrades, so the producer fails closed.
   */
  TAG_REQUIRED: 'OEIR_DEFINED_ELEMENT_TAG_REQUIRED',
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
  readonly hydrate?: 'load' | 'idle' | 'visible' | 'only';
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

export function failAt(file: ts.SourceFile, node: ts.Node, code: string, message: string): never {
  throw new CompiledElementError([diagnosticAt(file, node, code, message)]);
}

/** Fail closed with the complete `{ code, loc, reason, fix }` diagnostic record. */
export function failLocated(
  file: ts.SourceFile,
  node: ts.Node,
  code: string,
  reason: string,
  fix: string,
): never {
  const base = diagnosticAt(file, node, code, `${reason}; fix: ${fix}`);
  throw new CompiledElementError([
    {
      ...base,
      reason,
      fix,
      loc: { file: base.file, line: base.line, column: base.character },
    },
  ]);
}

export function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) === true;
}

function propertyName(node: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
    return node.text;
  if (ts.isComputedPropertyName(node)) {
    const expression = unwrapDefinedElementExpression(node.expression);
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
  'hydrate',
  'root',
  'formAssociated',
  'island',
  'props',
]);
const PROPERTY_OPTION_KEYS: ReadonlySet<string> = new Set(['attribute', 'reflect']);
const PROPERTY_NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function failStylesUnsupported(file: ts.SourceFile, node: ts.Node, reason?: string): never {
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
export function optionsLiteral(node: ts.Expression, file: ts.SourceFile): Record<string, unknown> {
  const options = unwrapDefinedElementExpression(node);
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
          `defineElement option "${name}" is not supported; use one of tag, hydrate, root, formAssociated, island or props`,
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
  node = unwrapDefinedElementExpression(node);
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

export interface ValidatedDefineElementOptions {
  readonly root: 'light' | 'shadow' | 'closed';
  readonly hydrate: 'load' | 'idle' | 'visible' | 'only' | undefined;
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
export function validateDefinedElementOptions(
  file: ts.SourceFile,
  node: ts.Node,
  options: Record<string, unknown>,
): ValidatedDefineElementOptions {
  const has = (key: string): boolean => Object.hasOwn(options, key);
  if (has('tag') && typeof options.tag !== 'string') {
    invalidOptions(file, node, 'defineElement tag must be a string literal');
  }
  let hydrate: 'load' | 'idle' | 'visible' | 'only' | undefined;
  if (has('hydrate')) {
    const value = options.hydrate;
    if (value !== 'load' && value !== 'idle' && value !== 'visible' && value !== 'only') {
      invalidOptions(
        file,
        node,
        'defineElement hydrate must be "load", "idle", "visible" or "only"',
      );
    }
    hydrate = value;
  }
  if (has('formAssociated') && typeof options.formAssociated !== 'boolean') {
    invalidOptions(file, node, 'defineElement formAssociated must be a boolean literal');
  }
  if (has('island') && typeof options.island !== 'boolean') {
    invalidOptions(file, node, 'defineElement island must be a boolean literal');
  }
  let root: 'light' | 'shadow' | 'closed' = 'light';
  if (has('root')) {
    const value = options.root;
    if (value !== 'light' && value !== 'shadow' && value !== 'closed') {
      invalidOptions(file, node, 'defineElement root must be "light", "shadow" or "closed"');
    }
    root = value;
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
    hydrate,
    delegatesFocus: false,
    formAssociated: options.formAssociated === true,
  };
}

export function propsType(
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
    const primitive = primitiveTypeDefault(type);
    if (primitive !== undefined) result[name] = primitive;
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

/** The zero value for a primitive keyword, allowing a `T | undefined` union. */
function primitiveTypeDefault(type: ts.TypeNode): string | number | boolean | undefined {
  let candidates: readonly ts.TypeNode[] = [type];
  if (ts.isUnionTypeNode(type)) {
    const defined = type.types.filter((part) => part.kind !== ts.SyntaxKind.UndefinedKeyword);
    if (defined.length !== 1 || defined.length === type.types.length) return undefined;
    candidates = defined;
  }
  const node = candidates[0]!;
  if (node.kind === ts.SyntaxKind.StringKeyword) return '';
  if (node.kind === ts.SyntaxKind.NumberKeyword) return 0;
  if (node.kind === ts.SyntaxKind.BooleanKeyword) return false;
  return undefined;
}

export function isDefaultExportStatement(statement: ts.Statement): boolean {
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
export function exportedNamesOf(statement: ts.Statement): string[] {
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

export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((left, right) => right.start - left.start || right.end - left.end);
  let output = text;
  for (const edit of sorted) {
    output = output.slice(0, edit.start) + edit.value + output.slice(edit.end);
  }
  return output;
}

export function uniquePlaceholder(source: string): string {
  let placeholder = '__oe_defined_element';
  while (source.includes(placeholder)) placeholder += '_';
  return placeholder;
}

export function unwrapDefinedElementExpression(node: ts.Expression): ts.Expression {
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
