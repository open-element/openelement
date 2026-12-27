/** The static-literal grammar the island sidecar reader accepts: AST helpers for primitive, array, record and property-table literals. */
import ts from '@openelement/compiler/internal/typescript';
import { OpenElementError } from '@openelement/element';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import {
  ISLAND_PROPERTY_DEFAULT_MAX_DEPTH,
  ISLAND_PROPERTY_FIELDS,
  ISLAND_PROPERTY_NAME,
} from '@openelement/protocol/island';
import {
  createIslandAttributeClaim,
  normalizeIslandAttribute,
} from '../../../internal/island-property-attributes.ts';
import { checkIslandStyleList } from '../../../internal/island-style-specifiers.ts';
import type { LocalIslandPropertyConfig, LocalIslandPropertyDefault } from './island-scanner.ts';

export function staticOpenElementError(message: string): OpenElementError {
  return new OpenElementError(
    `Invalid static island metadata export "openElement": ${message}. ` +
      'Pass a static object literal, for example ' +
      `export const openElement = { tag: 'my-island', root: 'closed', hydrate: 'none', ssr: true }. ` +
      'See https://openelement.org/guide/islands-and-ssr/ for delivery options and ' +
      'https://openelement.org/guide/compiled-grammar/ for the component grammar.',
    {
      code: 'ISLAND_METADATA_ERROR',
      statusCode: 500,
      recoverable: false,
    },
  );
}

/**
 * Strip the TypeScript wrapper syntax that cannot change a runtime value —
 * parentheses, `as T`, `satisfies T` and the non-null `!` — and hand back the
 * expression the author actually wrote.
 *
 * `({ root: 'shadow' } as const)`, `(({ ... }))`,
 * `... satisfies IslandConfig` and `... !` are ordinary TypeScript an island
 * author writes, and every one of them evaluates to exactly the literal inside.
 * The static reader used to see only the wrapper node and refuse the whole
 * sidecar as dynamic; unwrapping here keeps ONE literal grammar (this module's
 * readers) instead of a second parse path that knows about wrapper node kinds.
 *
 * The unwrap is deliberately limited to wrappers that are runtime-identity:
 * a variable, a call, a spread or a computed key stays exactly what it is and
 * is still refused by the readers below.
 */
export function unwrapStaticExpression(node: ts.Expression): ts.Expression {
  let current = node;
  for (;;) {
    if (ts.isParenthesizedExpression(current)) current = current.expression;
    else if (ts.isAsExpression(current)) current = current.expression;
    else if (ts.isSatisfiesExpression(current)) current = current.expression;
    // The canonical runtime-identity rule is `unwrapExpression` in the
    // compiler's `scope-resolution-contract.ts`. Its fifth kind — the
    // angle-bracket `<T>x` assertion — is unreachable here: `readIslandConfig`
    // parses with `ScriptKind.TSX`, where that spelling is JSX, so this set is
    // the canonical one minus a kind this reader can never be handed.
    else if (ts.isNonNullExpression(current)) current = current.expression;
    else return current;
  }
}

function staticEntryKey(name: ts.PropertyName): string {
  if (ts.isIdentifier(name) || (ts.isStringLiteral(name) && name.text.length > 0)) {
    return name.text;
  }
  throw staticOpenElementError('metadata keys must be identifiers or string literals');
}

export function staticEntries(
  objectLiteral: ts.ObjectLiteralExpression,
): Array<[string, ts.Expression]> {
  return objectLiteral.properties.map((property) => {
    if (!ts.isPropertyAssignment(property)) {
      throw staticOpenElementError('metadata must contain key/value pairs');
    }
    return [staticEntryKey(property.name), unwrapStaticExpression(property.initializer)];
  });
}

function staticStringValue(node: ts.Expression, context: string): string {
  const value = unwrapStaticExpression(node);
  if (!ts.isStringLiteral(value)) {
    throw staticOpenElementError(context + ' must be a string literal');
  }
  return value.text;
}

export function parseStaticStringArray(node: ts.Expression, context: string): string[] {
  if (!ts.isArrayLiteralExpression(node)) {
    throw staticOpenElementError(context + ' must be an array of string literals');
  }
  if (node.elements.length === 0) throw staticOpenElementError(context + ' must not be empty');
  return node.elements.map((element) => staticStringValue(element, context));
}

/**
 * Parse the sidecar's `styles` array: static string literals only, admitted by
 * the ONE specifier rule the runtime authoring face applies
 * (`internal/island-style-specifiers.ts`, GH issue #1800). The array itself must
 * be a static literal — a spread or a computed element is refused instead of
 * guessed, exactly like every other sidecar fact the scan reads.
 */
export function parseStaticStyleList(
  node: ts.Expression,
  context: string,
  sourceFile: ts.SourceFile,
): string[] {
  if (!ts.isArrayLiteralExpression(node)) {
    throw staticOpenElementError(context + ' must be an array of string literals');
  }
  const values: unknown[] = [];
  for (const element of node.elements) {
    if (ts.isSpreadElement(element)) {
      throw staticOpenElementError(context + ' must not contain spreads');
    }
    const value = unwrapStaticExpression(element);
    if (!ts.isStringLiteral(value) && !ts.isNoSubstitutionTemplateLiteral(value)) {
      throw staticOpenElementError(
        `${context} must be a static array of string literals, got dynamic value ` +
          `"${element.getText(sourceFile)}"`,
      );
    }
    values.push(value.text);
  }
  const check = checkIslandStyleList(values);
  if (!check.ok) throw staticOpenElementError(`${context} ${check.reason}`);
  return [...check.styles];
}

export function parseStaticStringRecord(
  node: ts.Expression,
  context: string,
): Record<string, string> {
  if (!ts.isObjectLiteralExpression(node)) {
    throw staticOpenElementError(context + ' must be an object of string literals');
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of staticEntries(node)) {
    result[key] = staticStringValue(entry, context + '.' + key);
  }
  return result;
}

/**
 * Locate the legacy `defineIslandConfig()` call the openElement export
 * initializes to. Kept as a compatibility reader: the canonical sidecar is a
 * pure `export const openElement = { ... }` object literal.
 */
export function locateDefineIslandConfigCall(initializer: ts.Expression): ts.CallExpression {
  let node = unwrapStaticExpression(initializer);
  let wrapped = false;
  for (;;) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'defineIslandConfig'
    ) {
      if (wrapped) {
        throw staticOpenElementError(
          'defineIslandConfig() argument must be one static object literal; migrate to ' +
            'export const openElement = { ... }',
        );
      }
      return node;
    }
    if (
      !ts.isPropertyAccessExpression(node) &&
      !ts.isElementAccessExpression(node) &&
      !ts.isCallExpression(node)
    ) {
      throw staticOpenElementError(
        'openElement export must be a static object literal (or call the legacy ' +
          'defineIslandConfig(...))',
      );
    }
    node = unwrapStaticExpression(node.expression);
    wrapped = true;
  }
}

/**
 * Locate the static object literal the openElement export initializes to.
 *
 * The canonical spelling is a pure object literal (`({ ... })`,
 * `{ ... } as const`, `{ ... } satisfies IslandConfig`, ...). The legacy
 * `defineIslandConfig({ ... })` call stays readable for compatibility; its
 * argument must be one static object literal.
 */
export function locateOpenElementConfigObject(
  initializer: ts.Expression,
): ts.ObjectLiteralExpression {
  const direct = unwrapStaticExpression(initializer);
  if (ts.isObjectLiteralExpression(direct)) return direct;
  const call = locateDefineIslandConfigCall(initializer);
  const argument =
    call.arguments.length > 0 ? unwrapStaticExpression(call.arguments[0]!) : undefined;
  if (argument === undefined || !ts.isObjectLiteralExpression(argument)) {
    throw staticOpenElementError(
      'defineIslandConfig() argument must be a static object literal; migrate to ' +
        'export const openElement = { ... }',
    );
  }
  if (call.arguments.length > 1) {
    throw staticOpenElementError(
      'defineIslandConfig() argument must be one static object literal; migrate to ' +
        'export const openElement = { ... }',
    );
  }
  return argument;
}

/** A boolean literal, or a coded static-metadata refusal. */
function parseStaticBoolean(node: ts.Expression, context: string): boolean {
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  throw staticOpenElementError(context + ' must be a boolean literal');
}

/**
 * Parse the sidecar's `properties` table: an object map keyed by the typed
 * props member name, each entry carrying only the platform facts a type
 * cannot express (`reflect`, `attribute`, `default`). The name/type pair is
 * the root component's typed props parameter; the compiler lane cross-checks
 * the two declarations, and this scan validates the same accepted shape the
 * runtime authoring surface validates — from the ONE protocol-owned vocabulary
 * (`ISLAND_PROPERTY_*`).
 */
/** One bounded, recursively literal JSON-safe default graph. */
type StaticDefaultGraph =
  | string
  | number
  | boolean
  | null
  | readonly StaticDefaultGraph[]
  | { readonly [key: string]: StaticDefaultGraph };

function parseStaticDefaultGraph(
  node: ts.Expression,
  context: string,
  depth = 0,
): StaticDefaultGraph {
  if (depth > ISLAND_PROPERTY_DEFAULT_MAX_DEPTH) {
    throw staticOpenElementError(context + ' is nested deeper than the admitted literal depth');
  }
  const value = unwrapStaticExpression(node);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text;
  if (ts.isNumericLiteral(value)) {
    const number = Number(value.text);
    if (!Number.isFinite(number))
      throw staticOpenElementError(context + ' must be a finite number');
    return number;
  }
  if (
    ts.isPrefixUnaryExpression(value) &&
    value.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(value.operand)
  ) {
    const number = -Number(value.operand.text);
    if (!Number.isFinite(number))
      throw staticOpenElementError(context + ' must be a finite number');
    return number;
  }
  if (value.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (value.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (value.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(value)) {
    return value.elements.map((element) => {
      if (ts.isSpreadElement(element)) {
        throw staticOpenElementError(context + ' must not contain spreads');
      }
      return parseStaticDefaultGraph(element, context, depth + 1);
    });
  }
  if (ts.isObjectLiteralExpression(value)) {
    const object: Record<string, StaticDefaultGraph> = {};
    for (const [key, entry] of staticEntries(value)) {
      // One canonical rule on every recursive default-graph key: the same
      // property-sink predicate the compiler and the runtime authoring face
      // use. No private `__proto__`-only list.
      const sinkReason = forbiddenSinkReason('prop', key);
      if (sinkReason !== null) {
        throw staticOpenElementError(
          context + ' must not contain a property-sink key "' + key + '" (' + sinkReason + ')',
        );
      }
      object[key] = parseStaticDefaultGraph(entry, context + '.' + key, depth + 1);
    }
    return object;
  }
  throw staticOpenElementError(
    context + ' must be a static string, number, boolean, null, array, or object literal',
  );
}

/**
 * The canonical `trustedHtml` import bindings in one island module. Mirrors the
 * class-lane provenance rule: a named import of `trustedHtml` from
 * '@openelement/element' (aliases followed, no local shadowing); a same-name
 * binding from anywhere else is reported as non-canonical instead of being
 * read as the capability.
 */
function staticTrustedHtmlBinding(sourceFile: ts.SourceFile): {
  readonly canonicalLocals: ReadonlySet<string>;
  readonly nonCanonicalLocals: ReadonlySet<string>;
  readonly shadowed: ReadonlySet<string>;
} {
  const canonicalLocals = new Set<string>();
  const nonCanonicalLocals = new Set<string>();
  const shadowed = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const moduleName = ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : null;
      const clause = statement.importClause;
      if (clause?.namedBindings === undefined || !ts.isNamedImports(clause.namedBindings)) continue;
      const clauseTypeOnly = clause.isTypeOnly;
      for (const element of clause.namedBindings.elements) {
        const importedName = element.propertyName?.text ?? element.name.text;
        if (importedName !== 'trustedHtml') continue;
        // A type-only import can never supply the runtime capability; the
        // compiler's intrinsic resolver refuses it, so the scanner must agree.
        const typeOnly = clauseTypeOnly || element.isTypeOnly;
        if (moduleName === '@openelement/element' && !typeOnly) {
          canonicalLocals.add(element.name.text);
        } else {
          nonCanonicalLocals.add(element.name.text);
        }
      }
      continue;
    }
    const declaredName =
      (ts.isFunctionDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
      statement.name?.text !== undefined
        ? statement.name.text
        : undefined;
    if (declaredName !== undefined) shadowed.add(declaredName);
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) shadowed.add(declaration.name.text);
      }
    }
  }
  return { canonicalLocals, nonCanonicalLocals, shadowed };
}

function parseStaticPropertyDefault(
  sourceFile: ts.SourceFile,
  raw: ts.Expression,
  context: string,
): LocalIslandPropertyDefault {
  const value = unwrapStaticExpression(raw);
  if (ts.isCallExpression(value)) {
    const callee = value.expression;
    if (!ts.isIdentifier(callee)) {
      throw staticOpenElementError(
        context + ' must be a static literal or the canonical trustedHtml(<literal string>)',
      );
    }
    const bindings = staticTrustedHtmlBinding(sourceFile);
    const canonical =
      bindings.canonicalLocals.has(callee.text) &&
      !bindings.nonCanonicalLocals.has(callee.text) &&
      !bindings.shadowed.has(callee.text);
    if (!canonical) {
      throw staticOpenElementError(
        context +
          ' must be created by the canonical trustedHtml import from ' +
          "'@openelement/element'; a same-name or aliased-to-other-module callee is not admitted",
      );
    }
    if (value.arguments.length !== 1) {
      throw staticOpenElementError(context + ' trustedHtml(...) takes exactly one literal string');
    }
    const html = unwrapStaticExpression(value.arguments[0]!);
    if (!ts.isStringLiteral(html) && !ts.isNoSubstitutionTemplateLiteral(html)) {
      throw staticOpenElementError(
        context + ' trustedHtml(...) requires a literal string argument',
      );
    }
    return { trustedHtml: html.text };
  }
  const graph = parseStaticDefaultGraph(value, context);
  if (graph === null) {
    throw staticOpenElementError(
      context + ' must not be null; declare an explicit literal default',
    );
  }
  return graph;
}

export function parseStaticPropertyTable(
  sourceFile: ts.SourceFile,
  node: ts.Expression,
  context: string,
): Record<string, LocalIslandPropertyConfig> {
  if (!ts.isObjectLiteralExpression(node)) {
    throw staticOpenElementError(context + ' must be an object of static property entries');
  }
  const result: Record<string, LocalIslandPropertyConfig> = Object.create(null);
  const names = new Set<string>();
  const claimAttribute = createIslandAttributeClaim(context, staticOpenElementError);
  for (const [name, entry] of staticEntries(node)) {
    if (!ISLAND_PROPERTY_NAME.test(name)) {
      throw staticOpenElementError(
        `${context} key "${name}" must be an identifier naming a typed props member`,
      );
    }
    const sinkReason = forbiddenSinkReason('prop', name);
    if (sinkReason !== null) {
      throw staticOpenElementError(
        `${context} key "${name}" is not an admissible property name: ${sinkReason}`,
      );
    }
    // A duplicate NAME is a shape defect independent of the attribute channel:
    // with `attribute: false` or distinct explicit attributes no resolved
    // attribute collides, so the attribute set alone would miss it (D2).
    if (names.has(name)) {
      throw staticOpenElementError(`${context} declares property "${name}" more than once`);
    }
    names.add(name);
    if (!ts.isObjectLiteralExpression(entry)) {
      throw staticOpenElementError(context + '.' + name + ' must be an object');
    }
    const seenFields = new Set<string>();
    let reflect = false;
    let attribute: string | null | undefined;
    let attributeExplicit = false;
    let defaultValue: LocalIslandPropertyDefault | undefined;
    for (const [field, raw] of staticEntries(entry)) {
      if (!ISLAND_PROPERTY_FIELDS.has(field)) {
        throw staticOpenElementError(
          `${context}.${name} does not accept "${field}" — admitted options are reflect, ` +
            'attribute, and default',
        );
      }
      if (seenFields.has(field)) {
        throw staticOpenElementError(`${context}.${name} declares ${field} more than once`);
      }
      seenFields.add(field);
      if (field === 'reflect') {
        reflect = parseStaticBoolean(raw, `${context}.${name}.reflect`);
      } else if (field === 'attribute') {
        if (raw.kind === ts.SyntaxKind.FalseKeyword) {
          attribute = null;
          attributeExplicit = true;
        } else if (ts.isStringLiteral(raw) && raw.text.length > 0) {
          const normalized = normalizeIslandAttribute(name, raw.text);
          if (normalized === null) {
            throw staticOpenElementError(
              `${context}.${name}.attribute "${raw.text}" is not a safe HTML attribute name`,
            );
          }
          attribute = normalized;
          attributeExplicit = true;
        } else {
          throw staticOpenElementError(
            `${context}.${name}.attribute must be a string literal or false`,
          );
        }
      } else {
        defaultValue = parseStaticPropertyDefault(sourceFile, raw, `${context}.${name}.default`);
      }
    }
    result[name] = {
      attribute: claimAttribute(name, attribute, reflect),
      attributeExplicit,
      reflect,
      ...(defaultValue === undefined ? {} : { default: defaultValue }),
    };
  }
  return result;
}
