/**
 * Import-shape and lexical-scope analysis for `defineElement`: the direct
 * binding scan, foreign bridge diagnostics and side-effect import collection.
 */
import ts from 'typescript';
import {
  DEFINED_ELEMENT_DIAGNOSTIC,
  failAt,
  unwrapDefinedElementExpression,
  type DefinedElementSideEffectImports,
  type DefinedElementSideEffectScript,
} from './defined-element-options.ts';
import {
  inlineStyleSpecifier,
  isStyleSideEffectSpecifier,
} from './semantic-ir/generated-element/standalone-styles.ts';

/** The local bindings that resolve to `defineElement` from `@openelement/element`. */
export interface DefineElementBindings {
  /** `import { defineElement as de } from '@openelement/element'` local aliases. */
  readonly named: ReadonlySet<string>;
  /** `import * as el from '@openelement/element'` local namespaces. */
  readonly namespaces: ReadonlySet<string>;
}

export interface ForeignDefineElementBinding {
  readonly local: string;
  readonly specifier: string;
  readonly kind: 'named' | 'namespace' | 'element-default' | 'destructured';
  readonly node: ts.Node;
}

export type LocalDefineElementBinding =
  | { readonly kind: 'direct'; readonly target: 'named' | 'namespace' }
  | {
      readonly kind: 'foreign';
      readonly entry: ForeignDefineElementBinding;
      readonly target: 'named' | 'namespace' | 'element-default';
    };

export interface DefineElementImportScan {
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
  const callee = unwrapDefinedElementExpression(expression);
  if (ts.isPropertyAccessExpression(callee)) {
    return { receiver: callee.expression, name: callee.name.text };
  }
  if (ts.isElementAccessExpression(callee)) {
    const argument = unwrapDefinedElementExpression(callee.argumentExpression);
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
    const expression = unwrapDefinedElementExpression(name.expression);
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
  const expression = unwrapDefinedElementExpression(initializer);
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
  const callee = unwrapDefinedElementExpression(expression);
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
  const receiver = unwrapDefinedElementExpression(member.receiver);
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

export function walkDefineElementCalls(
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
export function scanDefineElementImports(file: ts.SourceFile): DefineElementImportScan {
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
  const callee = unwrapDefinedElementExpression(expression);
  if (ts.isIdentifier(callee)) return bindings.named.has(callee.text);
  const member = staticMemberAccess(callee);
  if (member === null || member.name !== 'defineElement') return false;
  const receiver = unwrapDefinedElementExpression(member.receiver);
  return ts.isIdentifier(receiver) && bindings.namespaces.has(receiver.text);
}

/** The direct `defineElement` call this expression is, or null. */
export function defineElementCall(
  node: ts.Expression,
  bindings: DefineElementBindings,
): ts.CallExpression | null {
  const expression = unwrapDefinedElementExpression(node);
  return ts.isCallExpression(expression) && isDefineElementCallee(expression.expression, bindings)
    ? expression
    : null;
}

export interface ForeignDefineElementUse {
  readonly call: ts.CallExpression;
  readonly binding: ForeignDefineElementBinding;
}

/**
 * Calls of an imported defineElement that does not come directly from
 * `@openelement/element`. A re-export bridge and a namespace bridge are the
 * shapes that used to compile as plain JSX and only throw the runtime
 * placeholder after the browser evaluated the module.
 */
export function findForeignDefineElementCalls(
  file: ts.SourceFile,
  scan: DefineElementImportScan,
): readonly ForeignDefineElementUse[] {
  return walkDefineElementCalls(file, scan).foreign;
}

export function failForeignDefineElementCall(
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

/** A top-level import with no value bindings: `import './x'` or `import {} from './x'`. */
export function isSideEffectOnlyImport(statement: ts.ImportDeclaration): boolean {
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
export function collectSideEffectImports(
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
