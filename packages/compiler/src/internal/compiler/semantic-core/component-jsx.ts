/**
 * ADR-0207 §4/§5 — unified live-component JSX call sites, reserved `hydrate`
 * call-site control, and tiered props serializability.
 *
 * One semantic analyzer serves the compiler lanes and the Router build scan:
 * it reads a module's AST, resolves imported live component bindings through a
 * host-supplied resolver, validates call-site `hydrate` overrides, and applies
 * the tiered props contract:
 *
 * - `server-to-island`: the parent renders on the server; props cross the HTML
 *   wire and must be statically serializable (primitives, plain objects/arrays);
 *   functions, `Map`/`Set`, `Symbol()`, class instances and unprovable
 *   expressions fail closed at the exact call-site prop.
 * - `live-to-live`: the parent is a live component composing a live child;
 *   props transfer in-memory and callbacks, objects and `Signal`/`ReadonlySignal`
 *   values are admitted.
 */
import ts from 'typescript';
import { diagnosticAt, type CompilerDiagnostic } from './diagnostics/index.ts';
import { islandPolicyObjectLiteral } from './island-policy-statement.ts';
import { isComponentTag } from './attribute-classification.ts';
import { unwrapExpression } from './scope-resolution-contract.ts';

/** Supported call-site hydration strategies (ADR-0207 §4). */
export const ISLAND_HYDRATE_STRATEGIES = ['load', 'idle', 'visible', 'only'] as const;
export type IslandHydrateStrategy = (typeof ISLAND_HYDRATE_STRATEGIES)[number];

/**
 * Host delivery marker emitted for a call-site `hydrate` override. The name
 * deliberately avoids the reserved `hydrate` prop spelling so the value never
 * leaks to the component as a DOM attribute or prop.
 */
export const ISLAND_HYDRATE_ATTRIBUTE = 'data-island-activate';

/** Stable codes owned by unified JSX imports, hydrate, tag and props rules. */
export const COMPONENT_JSX_DIAGNOSTIC = {
  /** A live component declares a user prop named `hydrate`. */
  RESERVED_HYDRATE_PROP: 'OEC9053',
  /** A call-site `hydrate` value is not one of load/idle/visible/only. */
  HYDRATE_INVALID: 'OEC9054',
  /** A prop crossing the server page/static parent → live island boundary is not serializable. */
  NON_SERIALIZABLE_PROP: 'OEC9055',
  /** Two files derive the same deterministic short tag. */
  TAG_COLLISION: 'OEC9056',
  /** A live component import could not be resolved to its metadata. */
  COMPONENT_IMPORT_UNRESOLVED: 'OEC9057',
  /** A hand-written lowercase island tag is deprecated in Beta 4. */
  LEGACY_TAG_DEPRECATED: 'OEC9058',
} as const;

export function isIslandHydrateStrategy(value: unknown): value is IslandHydrateStrategy {
  return (
    typeof value === 'string' && (ISLAND_HYDRATE_STRATEGIES as readonly string[]).includes(value)
  );
}

/** A resolved live component target (host fact or compiler-derived). */
export interface LiveComponentTarget {
  /** Deterministic short tag the island is registered under. */
  readonly tag: string;
  /** Resolved module file, when known. */
  readonly file?: string;
  /** The module export the component is reached by. */
  readonly exportName?: string;
  readonly defaultHydrate?: string;
  readonly rootMode?: string;
  readonly clientOnly?: boolean;
  /** Explicit override: false keeps a static component out of live lowering. */
  readonly live?: boolean;
}

export type ComponentImportBindingResolver = (binding: {
  readonly specifier: string;
  readonly imported: string;
  readonly form: 'named' | 'default' | 'namespace';
  readonly local: string;
}) => LiveComponentTarget | undefined;

export type ComponentJsxBoundary = 'server-to-island' | 'live-to-live';

export interface ComponentCallSitePropFact {
  readonly name: string;
  readonly kind:
    | 'primitive'
    | 'plain-object'
    | 'plain-array'
    | 'function'
    | 'collection'
    | 'symbol'
    | 'class-instance'
    | 'reactive'
    | 'jsx'
    | 'expression'
    | 'unknown';
  readonly serializable: boolean;
  readonly reason?: string;
}

export interface ComponentCallSiteFact {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly start: number;
  readonly end: number;
  /** The authored JSX tag local name (`MyCounter`). */
  readonly component: string;
  /** The live custom-element tag the call site lowers to. */
  readonly tag: string;
  readonly boundary: ComponentJsxBoundary;
  readonly specifier?: string;
  readonly importedName?: string;
  readonly hydrate?: IslandHydrateStrategy;
  readonly hydrateExplicit: boolean;
  readonly props: readonly ComponentCallSitePropFact[];
}

export interface ComponentPropsContractFact {
  readonly boundary: ComponentJsxBoundary;
  readonly serializable: boolean;
  readonly props: readonly {
    readonly name: string;
    readonly type: string;
    readonly serializable: boolean;
    readonly kind: string;
  }[];
}

export interface ComponentJsxAnalysis {
  readonly callSites: readonly ComponentCallSiteFact[];
  readonly diagnostics: readonly CompilerDiagnostic[];
  readonly warnings: readonly CompilerDiagnostic[];
  readonly legacyCalls: readonly {
    readonly tag: string;
    readonly canonicalTag: string;
    readonly file: string;
    readonly line: number;
    readonly column: number;
  }[];
}

export interface ComponentJsxSourceAnalysis {
  readonly callSites: readonly ComponentCallSiteFact[];
  readonly propsContract: ComponentPropsContractFact | null;
  readonly reservedHydrate: CompilerDiagnostic | null;
}

function locationOf(file: string, sourceFile: ts.SourceFile, node: ts.Node) {
  const start = node.getStart(sourceFile);
  const pos = sourceFile.getLineAndCharacterOfPosition(start);
  return { file, line: pos.line + 1, column: pos.character + 1, start };
}

export function locatedDiagnostic(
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

interface ImportBinding {
  readonly specifier: string;
  readonly imported: string;
  readonly form: 'named' | 'default' | 'namespace';
  readonly typeOnly: boolean;
}

function collectImportBindings(sourceFile: ts.SourceFile): Map<string, ImportBinding> {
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

const RAW_TEXT_OR_JSX = new Set([
  ts.SyntaxKind.JsxElement,
  ts.SyntaxKind.JsxSelfClosingElement,
  ts.SyntaxKind.JsxFragment,
]);

interface SerializabilityScope {
  readonly parameters: ReadonlySet<string>;
  readonly constInitializers: ReadonlyMap<string, ts.Expression>;
  readonly imports: ReadonlyMap<string, ImportBinding>;
  readonly declarations: ReadonlyMap<string, ts.Declaration>;
}

interface SerializabilityResult {
  readonly serializable: boolean;
  readonly kind: ComponentCallSitePropFact['kind'];
  readonly reason?: string;
}

function reasonForExpression(sourceFile: ts.SourceFile, node: ts.Expression): string {
  return node.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 80);
}

function collectLocalInitializers(sourceFile: ts.SourceFile): Map<string, ts.Expression> {
  const result = new Map<string, ts.Expression>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      result.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return result;
}

function collectDeclarations(sourceFile: ts.SourceFile): Map<string, ts.Declaration> {
  const result = new Map<string, ts.Declaration>();
  for (const statement of sourceFile.statements) {
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      result.set(statement.name.text, statement);
    }
  }
  return result;
}

function constructorName(expression: ts.Expression): string {
  const value = unwrapExpression(expression);
  if (ts.isIdentifier(value)) return value.text;
  if (ts.isPropertyAccessExpression(value)) return value.name.text;
  return value.getText();
}

const NON_SERIALIZABLE_GLOBALS = new Set([
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Symbol',
  'Date',
  'RegExp',
  'Promise',
  'WeakRef',
  'URL',
  'URLSearchParams',
  'Error',
  'TypeError',
  'RangeError',
  'ArrayBuffer',
  'SharedArrayBuffer',
  'DataView',
  'BigInt',
  'Function',
  'Proxy',
]);

const SERIALIZABLE_COERCION_CALLS = new Set([
  'String',
  'Number',
  'Boolean',
  'parseInt',
  'parseFloat',
]);

function checkSerializable(
  expression: ts.Expression,
  scope: SerializabilityScope,
  sourceFile: ts.SourceFile,
  seen = new Set<ts.Expression>(),
): SerializabilityResult {
  const value = unwrapExpression(expression) as ts.Expression;
  if (seen.has(value)) return { serializable: true, kind: 'expression' };
  seen.add(value);
  if (
    ts.isStringLiteral(value) ||
    ts.isNumericLiteral(value) ||
    ts.isNoSubstitutionTemplateLiteral(value) ||
    value.kind === ts.SyntaxKind.TrueKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    value.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(value) && value.text === 'undefined') ||
    ts.isBigIntLiteral(value)
  ) {
    if (ts.isBigIntLiteral(value)) {
      return {
        serializable: false,
        kind: 'primitive',
        reason: 'BigInt values are not JSON-serializable across the HTML wire',
      };
    }
    return { serializable: true, kind: 'primitive' };
  }
  if (ts.isTemplateExpression(value)) {
    for (const span of value.templateSpans) {
      const part = checkSerializable(span.expression, scope, sourceFile, seen);
      if (!part.serializable) return part;
    }
    return { serializable: true, kind: 'primitive' };
  }
  if (ts.isDeleteExpression(value)) {
    return {
      serializable: false,
      kind: 'expression',
      reason: 'delete expressions are not serializable',
    };
  }
  if (ts.isPrefixUnaryExpression(value)) {
    const operand = checkSerializable(value.operand, scope, sourceFile, seen);
    return operand.serializable ? { serializable: true, kind: 'primitive' } : operand;
  }
  if (ts.isTypeOfExpression(value)) {
    return { serializable: true, kind: 'primitive' };
  }
  if (ts.isBinaryExpression(value)) {
    const left = checkSerializable(value.left, scope, sourceFile, seen);
    if (!left.serializable) return left;
    return checkSerializable(value.right, scope, sourceFile, seen);
  }
  if (ts.isConditionalExpression(value)) {
    for (const part of [value.condition, value.whenTrue, value.whenFalse]) {
      const result = checkSerializable(part, scope, sourceFile, seen);
      if (!result.serializable) return result;
    }
    return { serializable: true, kind: 'expression' };
  }
  if (ts.isAwaitExpression(value)) {
    return checkSerializable(value.expression, scope, sourceFile, seen);
  }
  if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) {
    return {
      serializable: false,
      kind: 'function',
      reason: `the prop value is a function (${reasonForExpression(sourceFile, value)}) — functions cannot cross the server → island HTML boundary`,
    };
  }
  if (ts.isClassExpression(value)) {
    return {
      serializable: false,
      kind: 'class-instance',
      reason: 'class expressions are not serializable across the server → island boundary',
    };
  }
  if (ts.isNewExpression(value)) {
    const name = constructorName(value.expression);
    const collection = name === 'Map' || name === 'Set' || name === 'WeakMap' || name === 'WeakSet';
    return {
      serializable: false,
      kind: collection ? 'collection' : 'class-instance',
      reason: collection
        ? `"new ${name}()" is not a plain JSON value — ${name} instances cannot cross the server → island HTML boundary`
        : `"new ${name}()" is a class instance, not a plain JSON value — class instances cannot cross the server → island HTML boundary`,
    };
  }
  if (ts.isObjectLiteralExpression(value)) {
    for (const property of value.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = checkSerializable(property.expression, scope, sourceFile, seen);
        if (!spread.serializable) return spread;
        continue;
      }
      if (
        ts.isMethodDeclaration(property) ||
        ts.isGetAccessorDeclaration(property) ||
        ts.isSetAccessorDeclaration(property)
      ) {
        return {
          serializable: false,
          kind: 'function',
          reason:
            'object methods/accessors are functions and cannot cross the server → island HTML boundary',
        };
      }
      if (ts.isPropertyAssignment(property)) {
        if (ts.isComputedPropertyName(property.name)) {
          const nameExpr = property.name.expression;
          if (!ts.isStringLiteralLike(nameExpr) && !ts.isNumericLiteral(nameExpr)) {
            return {
              serializable: false,
              kind: 'expression',
              reason: 'computed object property names cannot be proven plain JSON',
            };
          }
        }
        const result = checkSerializable(property.initializer, scope, sourceFile, seen);
        if (!result.serializable) return result;
        continue;
      }
      if (ts.isShorthandPropertyAssignment(property)) {
        const result = checkSerializable(property.name, scope, sourceFile, seen);
        if (!result.serializable) return result;
      }
    }
    return { serializable: true, kind: 'plain-object' };
  }
  if (ts.isArrayLiteralExpression(value)) {
    for (const element of value.elements) {
      if (ts.isOmittedExpression(element)) continue;
      if (ts.isSpreadElement(element)) {
        const spread = checkSerializable(element.expression, scope, sourceFile, seen);
        if (!spread.serializable) return spread;
        continue;
      }
      const result = checkSerializable(element, scope, sourceFile, seen);
      if (!result.serializable) return result;
    }
    return { serializable: true, kind: 'plain-array' };
  }
  if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
    let root: ts.Expression = value;
    while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
      if (ts.isElementAccessExpression(root)) {
        const arg = root.argumentExpression;
        if (!ts.isStringLiteralLike(arg) && !ts.isNumericLiteral(arg)) {
          return {
            serializable: false,
            kind: 'expression',
            reason: 'dynamic element access cannot be proven serializable',
          };
        }
      }
      root = unwrapExpression(root.expression) as ts.Expression;
    }
    if (ts.isIdentifier(root)) {
      if (scope.parameters.has(root.text)) return { serializable: true, kind: 'expression' };
      const initializer = scope.constInitializers.get(root.text);
      if (initializer !== undefined) {
        const result = checkSerializable(initializer, scope, sourceFile, seen);
        return result.serializable ? { serializable: true, kind: 'expression' } : result;
      }
      const declaration = scope.declarations.get(root.text);
      if (declaration !== undefined) {
        return {
          serializable: false,
          kind: 'unknown',
          reason: `"${root.text}" refers to a module declaration that cannot be proven serializable`,
        };
      }
      const imported = scope.imports.get(root.text);
      if (imported !== undefined) {
        return {
          serializable: false,
          kind: 'unknown',
          reason: `"${root.text}" is an imported binding from "${imported.specifier}" and cannot be proven statically serializable`,
        };
      }
    }
    return {
      serializable: false,
      kind: 'expression',
      reason: `member access "${reasonForExpression(sourceFile, value)}" is not statically proven serializable`,
    };
  }
  if (ts.isIdentifier(value)) {
    if (scope.parameters.has(value.text)) return { serializable: true, kind: 'expression' };
    const initializer = scope.constInitializers.get(value.text);
    if (initializer !== undefined) return checkSerializable(initializer, scope, sourceFile, seen);
    const declaration = scope.declarations.get(value.text);
    if (declaration !== undefined) {
      if (ts.isFunctionDeclaration(declaration) || ts.isClassDeclaration(declaration)) {
        return {
          serializable: false,
          kind: ts.isClassDeclaration(declaration) ? 'class-instance' : 'function',
          reason: `"${value.text}" is a module ${ts.isClassDeclaration(declaration) ? 'class' : 'function'} and cannot cross the server → island HTML boundary`,
        };
      }
    }
    const imported = scope.imports.get(value.text);
    if (imported !== undefined) {
      const reactive =
        imported.specifier === '@openelement/element' &&
        [
          'signal',
          'computed',
          'effect',
          'batch',
          'untrack',
          'ref',
          'useHost',
          'useFormInternals',
          'provideContext',
          'useContext',
        ].includes(imported.imported);
      return {
        serializable: false,
        kind: reactive ? 'reactive' : 'unknown',
        reason: reactive
          ? `"${value.text}" is a runtime/intrinsic value from "${imported.specifier}" and cannot cross the server → island HTML boundary`
          : `"${value.text}" is an imported binding from "${imported.specifier}" and cannot be proven statically serializable`,
      };
    }
    if (NON_SERIALIZABLE_GLOBALS.has(value.text)) {
      return {
        serializable: false,
        kind: 'unknown',
        reason: `"${value.text}" is a non-serializable global value`,
      };
    }
    return {
      serializable: false,
      kind: 'unknown',
      reason: `"${value.text}" is not a statically provable serializable expression`,
    };
  }
  if (ts.isCallExpression(value)) {
    const callee = unwrapExpression(value.expression);
    if (ts.isIdentifier(callee)) {
      if (callee.text === 'Symbol') {
        return {
          serializable: false,
          kind: 'symbol',
          reason: 'Symbol() values cannot cross the server → island HTML boundary',
        };
      }
      if (
        callee.text === 'Map' ||
        callee.text === 'Set' ||
        callee.text === 'WeakMap' ||
        callee.text === 'WeakSet'
      ) {
        return {
          serializable: false,
          kind: 'collection',
          reason: `${callee.text}() produces a collection that cannot cross the server → island HTML boundary`,
        };
      }
      if (NON_SERIALIZABLE_GLOBALS.has(callee.text)) {
        return {
          serializable: false,
          kind: 'class-instance',
          reason: `${callee.text}() is not serializable across the server → island HTML boundary`,
        };
      }
      if (SERIALIZABLE_COERCION_CALLS.has(callee.text)) {
        for (const arg of value.arguments) {
          const result = checkSerializable(arg, scope, sourceFile, seen);
          if (!result.serializable) return result;
        }
        return { serializable: true, kind: 'primitive' };
      }
      const imported = scope.imports.get(callee.text);
      if (imported !== undefined) {
        return {
          serializable: false,
          kind: 'unknown',
          reason: `call to "${callee.text}" from "${imported.specifier}" cannot be proven statically serializable`,
        };
      }
    }
    if (
      ts.isPropertyAccessExpression(callee) &&
      [
        'map',
        'filter',
        'slice',
        'concat',
        'join',
        'flat',
        'flatMap',
        'toSorted',
        'toReversed',
      ].includes(callee.name.text)
    ) {
      const receiver = checkSerializable(callee.expression, scope, sourceFile, seen);
      if (!receiver.serializable) return receiver;
      for (const arg of value.arguments) {
        if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) {
          if (!ts.isBlock(arg.body)) {
            const body = checkSerializable(arg.body, scope, sourceFile, seen);
            if (!body.serializable) return body;
          } else {
            const returnStatements: ts.ReturnStatement[] = [];
            const visit = (node: ts.Node): void => {
              if (ts.isFunctionLike(node) && node !== arg) return;
              if (ts.isReturnStatement(node)) returnStatements.push(node);
              ts.forEachChild(node, visit);
            };
            visit(arg.body);
            for (const statement of returnStatements) {
              if (statement.expression === undefined) continue;
              const body = checkSerializable(statement.expression, scope, sourceFile, seen);
              if (!body.serializable) return body;
            }
          }
        } else {
          const argResult = checkSerializable(arg, scope, sourceFile, seen);
          if (!argResult.serializable) return argResult;
        }
      }
      return { serializable: true, kind: 'plain-array' };
    }
    return {
      serializable: false,
      kind: 'unknown',
      reason: `call expression "${reasonForExpression(sourceFile, value)}" cannot be proven statically serializable — compute the value into a primitive/plain JSON prop first`,
    };
  }
  if (RAW_TEXT_OR_JSX.has(value.kind)) {
    return {
      serializable: false,
      kind: 'jsx',
      reason:
        'JSX elements are not serializable prop values; pass JSX as children or inside an island',
    };
  }
  if (ts.isSatisfiesExpression(value) || ts.isAsExpression(value)) {
    return checkSerializable(value.expression, scope, sourceFile, seen);
  }
  return {
    serializable: false,
    kind: 'unknown',
    reason: `expression "${reasonForExpression(sourceFile, value as ts.Expression)}" is not statically serializable`,
  };
}

/** Validate one prop expression against the server-to-island serializability boundary. */
export function checkSerializablePropExpression(
  expression: ts.Expression,
  options: {
    readonly sourceFile?: ts.SourceFile;
    readonly parameters?: ReadonlySet<string>;
    readonly imports?: ReadonlyMap<string, ImportBinding>;
    readonly constInitializers?: ReadonlyMap<string, ts.Expression>;
  } = {},
): SerializabilityResult {
  const sourceFile = options.sourceFile ?? expression.getSourceFile();
  const scope: SerializabilityScope = {
    parameters: options.parameters ?? new Set(),
    constInitializers: options.constInitializers ?? collectLocalInitializers(sourceFile),
    imports: options.imports ?? collectImportBindings(sourceFile),
    declarations: collectDeclarations(sourceFile),
  };
  return checkSerializable(expression, scope, sourceFile);
}

function findPropertyInType(
  typeNode: ts.TypeNode,
  name: string,
  declarations: ReadonlyMap<string, ts.Declaration>,
  visited = new Set<string>(),
): ts.Node | null {
  if (ts.isParenthesizedTypeNode(typeNode))
    return findPropertyInType(typeNode.type, name, declarations, visited);
  if (ts.isIntersectionTypeNode(typeNode) || ts.isUnionTypeNode(typeNode)) {
    for (const part of typeNode.types) {
      const found = findPropertyInType(part, name, declarations, visited);
      if (found !== null) return found;
    }
    return null;
  }
  if (ts.isTypeLiteralNode(typeNode)) {
    for (const member of typeNode.members) {
      if (
        ts.isPropertySignature(member) &&
        ts.isIdentifier(member.name) &&
        member.name.text === name
      ) {
        return member;
      }
    }
    return null;
  }
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    const decl = declarations.get(typeNode.typeName.text);
    if (decl === undefined || visited.has(typeNode.typeName.text)) return null;
    visited.add(typeNode.typeName.text);
    if (ts.isInterfaceDeclaration(decl)) {
      for (const member of decl.members) {
        if (
          ts.isPropertySignature(member) &&
          ts.isIdentifier(member.name) &&
          member.name.text === name
        ) {
          return member;
        }
      }
      for (const clause of decl.heritageClauses ?? []) {
        for (const type of clause.types) {
          const found = findPropertyInType(type, name, declarations, visited);
          if (found !== null) return found;
        }
      }
    }
    if (ts.isTypeAliasDeclaration(decl))
      return findPropertyInType(decl.type, name, declarations, visited);
  }
  return null;
}

/** Find a declared user prop named `hydrate` on a live component. */
export function findReservedHydratePropDeclaration(
  sourceFile: ts.SourceFile,
  fn: ts.FunctionLikeDeclaration,
): ts.Node | null {
  const parameter = fn.parameters[0];
  if (parameter === undefined) return null;
  if (ts.isObjectBindingPattern(parameter.name)) {
    for (const element of parameter.name.elements) {
      if (ts.isBindingElement(element)) {
        const key = element.propertyName ?? element.name;
        if (ts.isIdentifier(key) && key.text === 'hydrate') return element;
      }
    }
    return null;
  }
  const declarations = collectDeclarations(sourceFile);
  if (parameter.type !== undefined) {
    const found = findPropertyInType(parameter.type, 'hydrate', declarations);
    if (found !== null) return found;
  }
  return null;
}

/** Read the static `openElement.tag` string from a sidecar, when present. */
export function readSidecarComponentTag(sourceFile: ts.SourceFile): string | null {
  const object = islandPolicyObjectLiteral(sourceFile);
  if (object === null) return null;
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const name = ts.isIdentifier(property.name)
      ? property.name.text
      : ts.isStringLiteral(property.name)
        ? property.name.text
        : null;
    if (name !== 'tag') continue;
    const value = unwrapExpression(property.initializer);
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text;
  }
  return null;
}

function describePropsMemberType(typeText: string): { serializable: boolean; kind: string } {
  const compact = typeText.replace(/\s+/g, '');
  if (
    /^(?:string|number|boolean|null|undefined)(?:\|(?:string|number|boolean|null|undefined))*$/.test(
      compact,
    )
  ) {
    return { serializable: true, kind: 'primitive' };
  }
  if (
    /(?:^|[^A-Za-z0-9_$])(Map|Set|WeakMap|WeakSet|Symbol|Promise|Date|RegExp|Function)(?:[^A-Za-z0-9_$]|$)/.test(
      compact,
    )
  ) {
    return { serializable: false, kind: 'collection' };
  }
  if (/(?:^|[^A-Za-z0-9_$])(?:Readonly)?Signal(?:[^A-Za-z0-9_$]|$)/.test(compact)) {
    return { serializable: false, kind: 'reactive' };
  }
  if (compact.includes('=>')) return { serializable: false, kind: 'function' };
  if (
    compact.startsWith('{') ||
    compact.startsWith('Readonly<{') ||
    compact.endsWith('[]') ||
    compact.startsWith('Array<')
  ) {
    return { serializable: true, kind: 'plain-json' };
  }
  if (/^\p{Lu}/u.test(compact)) return { serializable: false, kind: 'class-instance' };
  return { serializable: true, kind: 'expression' };
}

/** Read a live component's props contract for the build ledger. */
export function analyzeComponentPropsContract(
  sourceFile: ts.SourceFile,
  fn: ts.FunctionLikeDeclaration,
): ComponentPropsContractFact | null {
  const parameter = fn.parameters[0];
  if (parameter === undefined) return null;
  const members: Array<{ name: string; type: string; serializable: boolean; kind: string }> = [];
  const declarations = collectDeclarations(sourceFile);
  if (ts.isObjectBindingPattern(parameter.name)) {
    for (const element of parameter.name.elements) {
      if (!ts.isBindingElement(element)) continue;
      const key = element.propertyName ?? element.name;
      if (!ts.isIdentifier(key)) continue;
      const type =
        (element as { readonly type?: ts.TypeNode }).type?.getText(sourceFile) ?? 'unknown';
      members.push({ name: key.text, type, ...describePropsMemberType(type) });
    }
  } else if (parameter.type !== undefined) {
    const collect = (typeNode: ts.TypeNode, visited = new Set<string>()): void => {
      if (ts.isParenthesizedTypeNode(typeNode)) return collect(typeNode.type, visited);
      if (ts.isIntersectionTypeNode(typeNode)) {
        for (const part of typeNode.types) collect(part, visited);
        return;
      }
      if (ts.isTypeLiteralNode(typeNode)) {
        for (const member of typeNode.members) {
          if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) continue;
          const type = member.type?.getText(sourceFile) ?? 'unknown';
          members.push({ name: member.name.text, type, ...describePropsMemberType(type) });
        }
        return;
      }
      if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
        const decl = declarations.get(typeNode.typeName.text);
        if (decl === undefined || visited.has(typeNode.typeName.text)) return;
        visited.add(typeNode.typeName.text);
        if (ts.isInterfaceDeclaration(decl)) {
          for (const clause of decl.heritageClauses ?? []) {
            for (const type of clause.types) collect(type, visited);
          }
          for (const member of decl.members) {
            if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) continue;
            const type = member.type?.getText(sourceFile) ?? 'unknown';
            members.push({ name: member.name.text, type, ...describePropsMemberType(type) });
          }
        } else if (ts.isTypeAliasDeclaration(decl)) {
          collect(decl.type, visited);
        }
      }
    };
    collect(parameter.type);
  }
  if (members.length === 0) return null;
  return {
    boundary: 'server-to-island',
    serializable: members.every((member) => member.serializable),
    props: members,
  };
}

/** Validate a component source's live component declarations (props contract + reserved hydrate). */
export function analyzeComponentJsxSource(
  sourceFile: ts.SourceFile,
  file: string,
): ComponentJsxSourceAnalysis {
  const local = new Map<string, ts.FunctionLikeDeclaration>();
  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      statement.body !== undefined
    ) {
      local.set(statement.name.text, statement);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const init = declaration.initializer;
        if (
          ts.isIdentifier(declaration.name) &&
          init !== undefined &&
          (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
        ) {
          local.set(declaration.name.text, init);
        }
      }
    }
  }
  let propsContract: ComponentPropsContractFact | null = null;
  let reservedHydrate: CompilerDiagnostic | null = null;
  for (const [, fn] of local) {
    const contract = analyzeComponentPropsContract(sourceFile, fn);
    if (contract !== null && propsContract === null) propsContract = contract;
    const node = findReservedHydratePropDeclaration(sourceFile, fn);
    if (node !== null && reservedHydrate === null) {
      reservedHydrate = locatedDiagnostic(
        sourceFile,
        file,
        node,
        COMPONENT_JSX_DIAGNOSTIC.RESERVED_HYDRATE_PROP,
        'the prop "hydrate" is reserved on live island call sites by ADR-0207 §4 and cannot be declared by a live component',
        'rename the user prop to a domain-specific name such as hydrateMode or initialHydrate, and pass the hydration strategy at the call site (`hydrate="visible"`)',
      );
    }
  }
  return { callSites: [], propsContract, reservedHydrate };
}

export function parseHydrateAttribute(
  sourceFile: ts.SourceFile,
  attr: ts.JsxAttribute,
):
  | { readonly kind: 'valid'; readonly value: IslandHydrateStrategy; readonly explicit: true }
  | { readonly kind: 'invalid'; readonly valueText: string } {
  const initializer = attr.initializer;
  if (initializer === undefined) return { kind: 'invalid', valueText: 'true' };
  if (ts.isStringLiteral(initializer)) {
    return isIslandHydrateStrategy(initializer.text)
      ? { kind: 'valid', value: initializer.text, explicit: true }
      : { kind: 'invalid', valueText: JSON.stringify(initializer.text) };
  }
  if (ts.isJsxExpression(initializer) && initializer.expression !== undefined) {
    const value = unwrapExpression(initializer.expression);
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
      return isIslandHydrateStrategy(value.text)
        ? { kind: 'valid', value: value.text, explicit: true }
        : { kind: 'invalid', valueText: JSON.stringify(value.text) };
    }
    return { kind: 'invalid', valueText: value.getText(sourceFile) };
  }
  return { kind: 'invalid', valueText: initializer.getText(sourceFile) };
}

function attributeName(sourceFile: ts.SourceFile, attr: ts.JsxAttribute): string | null {
  if (ts.isIdentifier(attr.name)) return attr.name.text;
  return attr.name.getText(sourceFile).replace(/^['"]|['"]$/g, '');
}

function addBindingNames(name: ts.BindingName, into: Set<string>): void {
  if (ts.isIdentifier(name)) {
    into.add(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isOmittedExpression(element)) continue;
    addBindingNames(element.name, into);
  }
}

function functionParameters(node: ts.Node): ReadonlySet<string> {
  const names = new Set<string>();
  let current: ts.Node | undefined = node;
  while (current !== undefined) {
    if (ts.isFunctionLike(current)) {
      for (const parameter of current.parameters) {
        addBindingNames(parameter.name, names);
      }
    }
    current = current.parent;
  }
  return names;
}

export interface AnalyzeComponentJsxCallsOptions {
  readonly sourceFile?: ts.SourceFile;
  readonly boundary?: ComponentJsxBoundary;
  readonly resolveComponent?: ComponentImportBindingResolver;
  /** Canonical live island tags known to the host (hand-written legacy tags). */
  readonly knownIslandTags?: ReadonlySet<string>;
  /** Legacy hand-written tag → canonical deterministic tag. */
  readonly legacyTagMap?: Readonly<Record<string, string>>;
  /** Report hand-written lowercase island tags as deprecated (routes/pages). */
  readonly warnLegacyTags?: boolean;
}

/**
 * Analyze every live-component JSX call site of one module.
 *
 * Pure apart from the synchronous host resolver; never reads the filesystem.
 */
export function analyzeComponentJsxCallSites(
  source: string,
  file: string,
  options: AnalyzeComponentJsxCallsOptions = {},
): ComponentJsxAnalysis {
  const sourceFile =
    options.sourceFile ??
    ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      /\.(?:tsx|jsx)$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
  const imports = collectImportBindings(sourceFile);
  const constInitializers = collectLocalInitializers(sourceFile);
  const declarations = collectDeclarations(sourceFile);
  const boundary: ComponentJsxBoundary = options.boundary ?? 'server-to-island';
  const callSites: ComponentCallSiteFact[] = [];
  const diagnostics: CompilerDiagnostic[] = [];
  const warnings: CompilerDiagnostic[] = [];
  const legacyCalls: Array<{
    tag: string;
    canonicalTag: string;
    file: string;
    line: number;
    column: number;
  }> = [];

  const seen = new Set<string>();

  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = node;
      let target: LiveComponentTarget | undefined;
      let localName = '';
      let specifier: string | undefined;
      let importedName: string | undefined;
      let canonicalTag: string | undefined;
      let legacyLowercaseTag: string | undefined;

      if (ts.isIdentifier(opening.tagName)) {
        const tag = opening.tagName.text;
        if (isComponentTag(tag)) {
          localName = tag;
          const binding = imports.get(tag);
          if (binding !== undefined && !binding.typeOnly && binding.form !== 'namespace') {
            const resolved = options.resolveComponent?.({
              specifier: binding.specifier,
              imported: binding.imported,
              form: binding.form,
              local: tag,
            });
            if (resolved !== undefined && resolved.live !== false) {
              target = resolved;
              specifier = binding.specifier;
              importedName = binding.imported;
            }
          }
        } else if (tag.includes('-')) {
          const mapped = options.legacyTagMap?.[tag] ?? tag;
          if (
            options.knownIslandTags?.has(tag) === true ||
            options.legacyTagMap?.[tag] !== undefined
          ) {
            localName = tag;
            target = { tag: mapped, live: true };
            canonicalTag = mapped;
            legacyLowercaseTag = tag;
          }
        }
      } else if (
        ts.isPropertyAccessExpression(opening.tagName) &&
        ts.isIdentifier(opening.tagName.expression)
      ) {
        const namespace = opening.tagName.expression.text;
        const binding = imports.get(namespace);
        if (binding !== undefined && !binding.typeOnly && binding.form === 'namespace') {
          const imported = opening.tagName.name.text;
          const resolved = options.resolveComponent?.({
            specifier: binding.specifier,
            imported,
            form: 'namespace',
            local: `${namespace}.${imported}`,
          });
          if (resolved !== undefined && resolved.live !== false) {
            target = resolved;
            localName = `${namespace}.${imported}`;
            specifier = binding.specifier;
            importedName = imported;
          }
        }
      }

      if (target !== undefined) {
        const openingStart = opening.getStart(sourceFile);
        const key = `${openingStart}:${target.tag}`;
        if (!seen.has(key)) {
          seen.add(key);
          const params = functionParameters(opening);
          const props: ComponentCallSitePropFact[] = [];
          let hydrate: IslandHydrateStrategy | undefined;
          let hydrateExplicit = false;
          let invalidDiagnostic: CompilerDiagnostic | null = null;
          for (const property of opening.attributes.properties) {
            if (ts.isJsxSpreadAttribute(property)) {
              if (boundary === 'server-to-island') {
                const result = checkSerializable(
                  property.expression,
                  {
                    parameters: params,
                    constInitializers,
                    imports,
                    declarations,
                  },
                  sourceFile,
                );
                props.push({
                  name: '...',
                  kind: result.kind,
                  serializable: result.serializable,
                  ...(result.reason === undefined ? {} : { reason: result.reason }),
                });
                if (!result.serializable && invalidDiagnostic === null) {
                  invalidDiagnostic = locatedDiagnostic(
                    sourceFile,
                    file,
                    property,
                    COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
                    `spread prop ${property.expression.getText(sourceFile)} on <${localName}> cannot be proven statically serializable for the server → island HTML boundary: ${result.reason ?? 'unproven value'}`,
                    'pass explicit serializable props (primitives, plain objects/arrays) or compute the value on the server before the call site',
                  );
                }
              } else {
                props.push({ name: '...', kind: 'expression', serializable: false });
              }
              continue;
            }
            const name = attributeName(sourceFile, property);
            if (name === null) continue;
            if (name === 'hydrate') {
              const read = parseHydrateAttribute(sourceFile, property);
              if (read.kind === 'valid') {
                hydrate = read.value;
                hydrateExplicit = true;
              } else if (invalidDiagnostic === null) {
                invalidDiagnostic = locatedDiagnostic(
                  sourceFile,
                  file,
                  property,
                  COMPONENT_JSX_DIAGNOSTIC.HYDRATE_INVALID,
                  `the call-site hydrate prop on <${localName}> must be one of "load", "idle", "visible" or "only", got ${read.valueText}`,
                  'write a static literal (`hydrate="load" | "idle" | "visible" | "only"`) or remove the attribute to use the island default',
                );
              }
              if (read.kind === 'valid' && boundary === 'live-to-live') {
                hydrate = read.value;
                hydrateExplicit = true;
              }
              continue;
            }
            if (name === 'key') continue;
            if (name === 'children') continue;
            if (property.initializer === undefined || ts.isStringLiteral(property.initializer)) {
              props.push({ name, kind: 'primitive', serializable: true });
              continue;
            }
            if (
              !ts.isJsxExpression(property.initializer) ||
              property.initializer.expression === undefined
            ) {
              props.push({ name, kind: 'unknown', serializable: false });
              continue;
            }
            const result = checkSerializable(
              property.initializer.expression,
              { parameters: params, constInitializers, imports, declarations },
              sourceFile,
            );
            props.push({
              name,
              kind: result.kind,
              serializable: result.serializable,
              ...(result.reason === undefined ? {} : { reason: result.reason }),
            });
            if (
              boundary === 'server-to-island' &&
              !result.serializable &&
              invalidDiagnostic === null
            ) {
              invalidDiagnostic = locatedDiagnostic(
                sourceFile,
                file,
                property,
                COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
                `prop "${name}" on <${localName}> is not statically serializable across the server page/static parent → live island boundary: ${result.reason ?? 'non-serializable expression'}`,
                'pass only primitives or plain JSON objects/arrays across the server → island boundary; move callbacks/collections/Signals into a live parent component composing a live child in-memory',
              );
            }
          }
          if (invalidDiagnostic !== null) diagnostics.push(invalidDiagnostic);
          const loc = locationOf(file, sourceFile, opening);
          callSites.push({
            file,
            line: loc.line,
            column: loc.column,
            start: loc.start,
            end: opening.getEnd(),
            component: localName,
            tag: target.tag,
            boundary,
            ...(specifier === undefined ? {} : { specifier }),
            ...(importedName === undefined ? {} : { importedName }),
            ...(hydrate === undefined ? {} : { hydrate }),
            hydrateExplicit,
            props,
          });
          if (legacyLowercaseTag !== undefined && options.warnLegacyTags === true) {
            const canonical = canonicalTag ?? target.tag;
            legacyCalls.push({
              tag: legacyLowercaseTag,
              canonicalTag: canonical,
              file,
              line: loc.line,
              column: loc.column,
            });
            warnings.push(
              locatedDiagnostic(
                sourceFile,
                file,
                opening.tagName,
                COMPONENT_JSX_DIAGNOSTIC.LEGACY_TAG_DEPRECATED,
                `hand-written <${legacyLowercaseTag}> tag is deprecated in Beta 4 (ADR-0207 §5); import the component and render <Component /> directly`,
                `import the component module and use <${legacyLowercaseTag}> as a JSX component call site (e.g. <MyCounter />), or run the Beta 4 codemod`,
                'warning',
              ),
            );
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { callSites, diagnostics, warnings, legacyCalls };
}

/** Build the located diagnostic for an unresolved imported live component. */
export function unresolvedComponentImportDiagnostic(
  sourceFile: ts.SourceFile,
  file: string,
  node: ts.Node,
  component: string,
  specifier: string,
): CompilerDiagnostic {
  return locatedDiagnostic(
    sourceFile,
    file,
    node,
    COMPONENT_JSX_DIAGNOSTIC.COMPONENT_IMPORT_UNRESOLVED,
    `<${component}> is imported from "${specifier}", but no live component metadata could be resolved for that module`,
    'import the component from a live component module under the configured components directory, or render an explicitly registered custom-element tag',
  );
}

/** Validate the reserved `hydrate` prop on a live component declaration. */
export function reservedHydratePropDiagnostic(
  sourceFile: ts.SourceFile,
  file: string,
  fn: ts.FunctionLikeDeclaration,
): CompilerDiagnostic | null {
  const node = findReservedHydratePropDeclaration(sourceFile, fn);
  if (node === null) return null;
  return locatedDiagnostic(
    sourceFile,
    file,
    node,
    COMPONENT_JSX_DIAGNOSTIC.RESERVED_HYDRATE_PROP,
    'the prop "hydrate" is reserved on live island call sites by ADR-0207 §4 and cannot be declared by a live component',
    'rename the user prop to a domain-specific name such as hydrateMode or initialHydrate, and pass the hydration strategy at the call site (`hydrate="visible"`)',
  );
}

export type { CompilerDiagnostic };
