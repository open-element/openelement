/**
 * Server-only TSX function components: the admission half.
 *
 * The compile entry admits named exports with an authored JSX return. Functions
 * and synchronous block arrows share the body grammar; expression arrows use its output
 * grammar. The props parameter is a plain identifier with an inline object
 * type. Other JSX-carrying exports fail closed with a source-located refusal.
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
import type { PropsTypeModuleResolver } from './props-type.ts';
import { projectServerProps } from './server-project-types.ts';
import {
  isDefaultServerFunction,
  isExportedServerComponentDeclaration,
  serverComponentName,
} from './module-analysis.ts';
import type { PropertyValueType } from '@openelement/protocol/part-program';

/** The helper module the generated constructor module imports from. */
export const SERVER_HELPER_SPECIFIER = '@openelement/element/server';

/**
 * The helper names the generated module binds from
 * {@link SERVER_HELPER_SPECIFIER}. The compile pass imports exactly the subset
 * it emitted, and the body grammar refuses a local shadowing one of them, so
 * the list has ONE owner here.
 */
export const SERVER_HELPERS = ['__h', '__t', '__ssr'] as const;

/**
 * The fixed props parameter/alias of the generated constructor module. The
 * server function component's authored parameter is emitted verbatim, and the
 * generated code addresses the record as this name, so a body local may not
 * shadow it.
 */
export const SERVER_PROPS_PARAMETER = 'props';

interface AdmittedComponent {
  readonly statement: ts.Statement;
  readonly declaration: ts.FunctionDeclaration | ts.ArrowFunction;
  readonly name: string;
  /** The declared props parameter name, when the component takes one. */
  readonly parameter: string | null;
  readonly fields: CompiledField[];
  /** The authored block or expression body. */
  readonly body: ts.Block | ts.Expression;
  /** True for an exported arrow binding, including a block body. */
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
function fieldsOfPropsType(
  typeNode: ts.TypeNode | undefined,
  fail: CompilerFail,
  project: PropsTypeModuleResolver | undefined,
  generic: boolean,
): PropsTypeFacts {
  if (typeNode === undefined) return { fields: [], promiseFields: new Set() };
  let literal: ts.TypeNode = typeNode;
  while (ts.isParenthesizedTypeNode(literal)) literal = literal.type;
  if (project?.withProjectNode !== undefined && (generic || !ts.isTypeLiteralNode(literal))) {
    return projectServerProps(typeNode, project, fail);
  }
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
export function admitComponent(
  statement: ts.Statement,
  fail: CompilerFail,
  project?: PropsTypeModuleResolver,
): AdmittedComponent {
  const name = serverComponentName(statement);
  if (ts.isFunctionDeclaration(statement)) {
    const modifiers = ts.getModifiers(statement) ?? [];
    const isAsync = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
    const generic = (statement.typeParameters?.length ?? 0) > 0;
    if (generic && project?.withProjectNode === undefined) {
      fail(
        statement,
        'OEC9032',
        `server function component ${name} may not declare type parameters`,
      );
    }
    if (statement.body === undefined || !ts.isBlock(statement.body)) {
      fail(statement, 'OEC9032', `server function component ${name} must have a body`);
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
      const facts = fieldsOfPropsType(authoredPropsType(parameters[0]), fail, project, generic);
      fields = facts.fields;
      promiseFields = facts.promiseFields;
    }
    return {
      statement,
      declaration: statement,
      name,
      parameter,
      fields,
      body: statement.body!,
      isArrow: false,
      isAsync,
      promiseFields,
    };
  }
  // Keep the authored arrow export in both body forms.
  const declaration = (statement as ts.VariableStatement).declarationList.declarations[0];
  const arrow = declaration.initializer as ts.ArrowFunction;
  const generic = (arrow.typeParameters?.length ?? 0) > 0;
  if (generic && project?.withProjectNode === undefined) {
    fail(arrow, 'OEC9032', 'a generic server component needs a TypeScript project');
  }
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
    const facts = fieldsOfPropsType(authoredPropsType(arrow.parameters[0]), fail, project, generic);
    fields = facts.fields;
    promiseFields = facts.promiseFields;
  }
  const arrowModifiers = ts.canHaveModifiers(arrow) ? (ts.getModifiers(arrow) ?? []) : [];
  return {
    statement,
    declaration: arrow,
    name,
    parameter,
    fields,
    body: arrow.body,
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
  const found = component.declaration.parameters.find(
    (candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === component.parameter,
  );
  return found ? found.getText() : (component.parameter ?? '');
}

/** Keep the compiler-erased signature that TypeScript callers authored. */
export function typeParametersTextOf(component: AdmittedComponent): string {
  const parameters = component.declaration.typeParameters;
  if (parameters === undefined || parameters.length === 0) return '';
  const trailingComma = component.isArrow && parameters.length === 1 ? ',' : '';
  return '<' + parameters.map((parameter) => parameter.getText()).join(', ') + trailingComma + '>';
}

/** Exported server function components of one module: name → whether it is async. */
export function exportedServerComponents(source: string, fileName: string): Map<string, boolean> {
  const parsed = typescriptParser.parseModule(source, fileName);
  const components = new Map<string, boolean>();
  if (parsed.syntaxDiagnostics.length === 0) {
    for (const statement of parsed.sourceFile.statements) {
      if (!isExportedServerComponentDeclaration(statement)) continue;
      components.set(
        isDefaultServerFunction(statement) ? 'default' : serverComponentName(statement),
        statementIsAsync(statement),
      );
    }
  }
  return components;
}

/** Static value import bindings eligible for direct server JSX calls. */
export function* serverComponentValueImports(
  sourceFile: ts.SourceFile,
): Generator<
  { specifier: string; bindings: Array<{ imported: string; local: string }> },
  void,
  unknown
> {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const clause = statement.importClause;
    const specifier = statement.moduleSpecifier.text;
    if (clause === undefined || clause.isTypeOnly || specifier === SERVER_HELPER_SPECIFIER)
      continue;
    const bindings: Array<{ imported: string; local: string }> = [];
    if (clause.name !== undefined) bindings.push({ imported: 'default', local: clause.name.text });
    const named = clause.namedBindings;
    if (named !== undefined && ts.isNamedImports(named)) {
      for (const element of named.elements) {
        if (element.isTypeOnly) continue;
        bindings.push({
          imported: (element.propertyName ?? element.name).text,
          local: element.name.text,
        });
      }
    }
    if (bindings.length > 0) yield { specifier, bindings };
  }
}

export function statementIsAsync(statement: ts.Statement): boolean {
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
 * A named export that contains JSX without returning it in an admitted position.
 * The host must surface a refusal instead of leaving raw JSX in the module.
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
