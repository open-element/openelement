import ts from 'typescript';
import type { CompilerFail } from './compiler-diagnostics.ts';
import { SERVER_HELPERS, SERVER_PROPS_PARAMETER } from './server-component-admission.ts';

export interface ServerBodyLine {
  readonly code: string;
  readonly node: ts.Node;
}

export function serverSynchronousValue(
  source: ts.SourceFile,
  value: ts.Expression,
  fail: CompilerFail,
): string {
  const invalid = (node: ts.Node): boolean =>
    ts.isJsxElement(node) ||
    ts.isJsxFragment(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isAwaitExpression(node) ||
    ts.forEachChild(node, invalid) === true;
  if (invalid(value)) {
    fail(
      value,
      'OEC9032',
      'a server guard or local initializer must be a synchronous value without JSX',
    );
  }
  return value.getText(source);
}

export function emitServerBody(
  source: ts.SourceFile,
  block: ts.Block,
  fail: CompilerFail,
  emitOutput: (value: ts.Expression, locals: ReadonlySet<string>) => string,
): readonly ServerBodyLine[] {
  const lines: ServerBodyLine[] = [];
  const add = (code: string, node: ts.Node, depth: number): void => {
    lines.push({ code: `${'  '.repeat(depth)}${code}`, node });
  };
  const visitBlock = (scope: ts.Block, depth: number, enclosing: ReadonlySet<string>): boolean => {
    const locals = new Set(enclosing);
    let returned = false;
    for (const statement of scope.statements) {
      if (returned)
        fail(statement, 'OEC9032', 'a server component statement after return is unreachable');
      returned = visit(statement, depth, locals);
    }
    return returned;
  };
  const visitArm = (arm: ts.Statement, depth: number, locals: Set<string>): boolean => {
    if (ts.isBlock(arm)) return visitBlock(arm, depth, locals);
    return visit(arm, depth, new Set(locals));
  };
  const visit = (statement: ts.Statement, depth: number, locals: Set<string>): boolean => {
    if (ts.isReturnStatement(statement)) {
      if (statement.expression === undefined) {
        return fail(statement, 'OEC9032', 'a server component return must produce markup or text');
      }
      add(`return ${emitOutput(statement.expression, locals)};`, statement.expression, depth);
      return true;
    }
    if (ts.isIfStatement(statement)) {
      add(`if (${serverSynchronousValue(source, statement.expression, fail)}) {`, statement, depth);
      const thenReturns = visitArm(statement.thenStatement, depth + 1, locals);
      const otherwise = statement.elseStatement;
      if (otherwise === undefined) {
        add('}', statement, depth);
        return false;
      }
      add('} else {', otherwise, depth);
      const elseReturns = visitArm(otherwise, depth + 1, locals);
      add('}', otherwise, depth);
      return thenReturns && elseReturns;
    }
    if (ts.isVariableStatement(statement) && statement.declarationList.flags & ts.NodeFlags.Const) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) {
          fail(declaration, 'OEC9032', 'a server local needs a plain const name and a value');
        }
        const name = declaration.name.text;
        if (
          name === SERVER_PROPS_PARAMETER ||
          (SERVER_HELPERS as readonly string[]).includes(name)
        ) {
          fail(declaration.name, 'OEC9032', `a server local cannot shadow '${name}'`);
        }
        serverSynchronousValue(source, declaration.initializer, fail);
        locals.add(name);
      }
      add(statement.getText(source), statement, depth);
      return false;
    }
    return fail(
      statement,
      'OEC9032',
      'a server component body admits const declarations, if guards and returns',
    );
  };

  if (!visitBlock(block, 1, new Set())) {
    fail(block, 'OEC9032', 'a server component must return markup or text on every path');
  }
  return lines;
}
