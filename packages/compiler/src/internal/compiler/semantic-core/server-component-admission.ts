/**
 * Server-only TSX function components: the admission half.
 *
 * Extracted verbatim from `server-component.ts` (Alpha18 wave 5, L2) — the
 * shape authority the compile entry drives. An admitted server function
 * component is exactly one named `export function` whose body is a single
 * `return <jsx>`, or an `export const` arrow with a JSX expression body; the
 * props parameter, when present, is a plain identifier annotated inline as an
 * object type literal. Everything else that carries JSX fails closed with the
 * lane's coded refusals.
 *
 * This module owns the authored-shape facts only: admission, near-miss
 * detection, exported composition scanning and the per-module import
 * candidates. The generative constructor codegen lives in
 * `server-component-emitter.ts`; the compile pass and the host admission
 * bridge stay in `server-component.ts`.
 */

import ts from 'typescript';
import { type CompilerFail } from './compiler-diagnostics.ts';
import { type CompiledField } from './analyze-module.ts';
import { authoredPropsType, typescriptParser } from './parse-module.ts';
import { isExportedServerComponentDeclaration, serverComponentName } from './module-analysis.ts';
import type { PropertyValueType } from '@openelement/protocol/part-program';

/** The helper module the generated constructor module imports from. */
export const SERVER_HELPER_SPECIFIER = '@openelement/element/server';

interface AdmittedComponent {
  readonly statement: ts.Statement;
  readonly name: string;
  /** The declared props parameter name, when the component takes one. */
  readonly parameter: string | null;
  readonly fields: CompiledField[];
  /** The returned JSX expression (the single return's expression). */
  readonly returned: ts.Expression;
  /** True for `export const X = (props) => jsx` (vs `export function X`). */
  readonly isArrow: boolean;
  /** `async function` / `async` arrow. Sync components stay sync in the artifact. */
  readonly isAsync: boolean;
  /** Props fields annotated `Promise<...>` — refused when read at a sink (M14-2). */
  readonly promiseFields: ReadonlySet<string>;
}

/** Map one inline props-type member annotation to the walk's property-type labels. */
function propsTypeOf(type: ts.TypeNode | undefined): PropertyValueType {
  if (type === undefined) return 'string';
  const text = type.getText().replace(/\s/g, '');
  if (text === 'string' || text === 'String') return 'string';
  if (text === 'number' || text === 'Number') return 'number';
  if (text === 'boolean' || text === 'Boolean') return 'boolean';
  if (text.includes('TrustedHtml')) return 'object';
  if (/^(Array|ReadonlyArray|Set)</.test(text) || text.endsWith('[]')) return 'array';
  if (/^(Record|Map|Object)</.test(text)) return 'object';
  // Unknown annotations are ordinary data: the label only gates the
  // trustedHtml sink (which a TrustedHtml annotation satisfies).
  return 'string';
}

/**
 * True when the annotation is exactly `Promise<...>` (M14-2: "a Promise is not
 * a normal child"). The only type fact this lane reads — it is NOT a type
 * checker: `Promise<T>[]`, aliases and conditional types stay unknown.
 */
function isPromiseAnnotation(type: ts.TypeNode | undefined): boolean {
  if (type === undefined) return false;
  let node: ts.TypeNode = type;
  while (ts.isParenthesizedTypeNode(node)) node = node.type;
  return (
    ts.isTypeReferenceNode(node) &&
    ts.isIdentifier(node.typeName) &&
    node.typeName.text === 'Promise'
  );
}

/** One props type literal's synthetic field table and its Promise-typed reads. */
interface PropsTypeFacts {
  readonly fields: CompiledField[];
  /**
   * Fields annotated `Promise<...>`: reading one at a text or attribute sink
   * would stringify the pending thenable, so the walk refuses the read.
   */
  readonly promiseFields: ReadonlySet<string>;
}

/** Build the synthetic field table one props type literal admits. */
function fieldsOfPropsType(typeNode: ts.TypeNode | undefined, fail: CompilerFail): PropsTypeFacts {
  if (typeNode === undefined) return { fields: [], promiseFields: new Set() };
  let literal: ts.TypeNode = typeNode;
  while (ts.isParenthesizedTypeNode(literal)) literal = literal.type;
  if (!ts.isTypeLiteralNode(literal)) {
    fail(
      typeNode,
      'OEC9032',
      'the props parameter must be annotated inline as an object type literal ' +
        '(props: { name: string }) — type aliases and interfaces are outside the server ' +
        'function grammar',
    );
  }
  const fields: CompiledField[] = [];
  const promiseFields = new Set<string>();
  for (const member of literal.members) {
    if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) {
      fail(member, 'OEC9032', 'the props type admits property signatures only');
    }
    if (isPromiseAnnotation(member.type)) promiseFields.add(member.name.text);
    fields.push({ name: member.name.text, type: propsTypeOf(member.type) });
  }
  return { fields, promiseFields };
}

/** One component's admitted shape, with the diagnostics every other shape rejects. */
export function admitComponent(statement: ts.Statement, fail: CompilerFail): AdmittedComponent {
  const name = serverComponentName(statement);
  if (ts.isFunctionDeclaration(statement)) {
    const modifiers = ts.getModifiers(statement) ?? [];
    const isAsync = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
    if (statement.typeParameters?.length) {
      fail(
        statement,
        'OEC9032',
        `server function component ${name} may not declare type parameters`,
      );
    }
    if (statement.body === undefined || !ts.isBlock(statement.body)) {
      fail(statement, 'OEC9032', `server function component ${name} must have a body`);
    }
    const returns = statement.body!.statements.filter(ts.isReturnStatement);
    if (statement.body!.statements.length !== 1 || returns.length !== 1 || !returns[0].expression) {
      fail(
        statement.body ?? statement,
        'OEC9007',
        'a server function component must be a single return of one JSX element',
      );
    }
    const parameters = statement.parameters;
    if (parameters.length > 1) {
      fail(
        parameters[1],
        'OEC9032',
        `server function component ${name} takes at most one props parameter`,
      );
    }
    let parameter: string | null = null;
    let fields: CompiledField[] = [];
    let promiseFields: ReadonlySet<string> = new Set();
    if (parameters.length === 1) {
      if (!ts.isIdentifier(parameters[0].name)) {
        fail(parameters[0], 'OEC9032', 'the props parameter must be a plain identifier');
      }
      parameter = parameters[0].name.text;
      const facts = fieldsOfPropsType(authoredPropsType(parameters[0]), fail);
      fields = facts.fields;
      promiseFields = facts.promiseFields;
    }
    return {
      statement,
      name,
      parameter,
      fields,
      returned: returns[0].expression!,
      isArrow: false,
      isAsync,
      promiseFields,
    };
  }
  // export const Name = (props) => jsx
  const declaration = (statement as ts.VariableStatement).declarationList.declarations[0];
  const arrow = declaration.initializer as ts.ArrowFunction;
  if (arrow.parameters.length > 1) {
    fail(arrow.parameters[1], 'OEC9032', `${name} takes at most one props parameter`);
  }
  let parameter: string | null = null;
  let fields: CompiledField[] = [];
  let promiseFields: ReadonlySet<string> = new Set();
  if (arrow.parameters.length === 1) {
    if (!ts.isIdentifier(arrow.parameters[0].name)) {
      fail(arrow.parameters[0], 'OEC9032', 'the props parameter must be a plain identifier');
    }
    parameter = arrow.parameters[0].name.text;
    const facts = fieldsOfPropsType(authoredPropsType(arrow.parameters[0]), fail);
    fields = facts.fields;
    promiseFields = facts.promiseFields;
  }
  const arrowModifiers = ts.canHaveModifiers(arrow) ? (ts.getModifiers(arrow) ?? []) : [];
  return {
    statement,
    name,
    parameter,
    fields,
    returned: arrow.body as ts.Expression,
    isArrow: true,
    isAsync: arrowModifiers.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword),
    promiseFields,
  };
}

/** True when the component body touches `this` — a class-path-only binding. */
export function assertNoThisReads(fn: ts.FunctionLikeDeclaration, fail: CompilerFail): void {
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.ThisKeyword || node.kind === ts.SyntaxKind.SuperKeyword) {
      fail(
        node,
        'OEC9032',
        'a server function component has no this — read the props parameter (props.<field>) ' +
          'instead; `this` belongs to the @element class path',
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(fn.body!);
}

/** The authored props parameter text, verbatim (annotation included). */
export function parameterTextOf(component: AdmittedComponent): string {
  if (component.parameter === null) return '';
  const fn = component.isArrow
    ? ((component.statement as ts.VariableStatement).declarationList.declarations[0]
        .initializer as ts.ArrowFunction)
    : (component.statement as ts.FunctionDeclaration);
  const found = fn.parameters.find(
    (candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === component.parameter,
  );
  return found ? found.getText() : (component.parameter ?? '');
}

/** Exported server function components of one module: name → whether it is async. */
export function exportedServerComponents(source: string, fileName: string): Map<string, boolean> {
  const parsed = typescriptParser.parseModule(source, fileName);
  const components = new Map<string, boolean>();
  if (parsed.syntaxDiagnostics.length === 0) {
    for (const statement of parsed.sourceFile.statements) {
      if (!isExportedServerComponentDeclaration(statement)) continue;
      components.set(serverComponentName(statement), statementIsAsync(statement));
    }
  }
  return components;
}

/** Static named value imports are the only candidates for direct server JSX calls. */
export function* serverComponentValueImports(sourceFile: ts.SourceFile) {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (clause?.isTypeOnly || bindings === undefined || !ts.isNamedImports(bindings)) continue;
    const specifier = statement.moduleSpecifier.text;
    const elements = bindings.elements.filter((element) => !element.isTypeOnly);
    if (specifier !== SERVER_HELPER_SPECIFIER && elements.length > 0) {
      yield { specifier, elements };
    }
  }
}

function statementIsAsync(statement: ts.Statement): boolean {
  if (ts.isFunctionDeclaration(statement)) {
    return (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
    );
  }
  const initializer = (statement as ts.VariableStatement).declarationList.declarations[0]
    .initializer;
  if (initializer === undefined || !ts.isArrowFunction(initializer)) return false;
  const modifiers = ts.canHaveModifiers(initializer) ? (ts.getModifiers(initializer) ?? []) : [];
  return modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
}

/**
 * An exported function or arrow whose body contains JSX but is not the
 * admitted single-return shape. Statements before the return and a
 * block-bodied arrow are the shapes authors actually write; both carry JSX
 * the server lane cannot leave for a runtime JSX transform. Default exports
 * stay out: they are page/route surface, not composed components. The fact
 * scan ({@link isExportedServerComponentDeclaration}) does not count these,
 * so an admission bridge that stops on an empty component list would return
 * null and the host would pass the module through unchanged.
 */
export function serverComponentNearMiss(
  sf: ts.SourceFile,
  candidates: readonly ts.Statement[],
): ts.Statement | undefined {
  const containsJsx = (node: ts.Node): boolean => {
    let found = false;
    const visit = (child: ts.Node): void => {
      if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxFragment(child)) {
        found = true;
      }
      ts.forEachChild(child, visit);
    };
    visit(node);
    return found;
  };
  for (const statement of sf.statements) {
    if (candidates.includes(statement)) continue;
    const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
    if (!modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) continue;
    let body: ts.Node | undefined;
    if (ts.isFunctionDeclaration(statement)) body = statement.body;
    else if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.length === 1 &&
      statement.declarationList.declarations[0].initializer !== undefined &&
      ts.isArrowFunction(statement.declarationList.declarations[0].initializer)
    ) {
      body = statement.declarationList.declarations[0].initializer;
    }
    if (body !== undefined && containsJsx(body)) return statement;
  }
  return undefined;
}
