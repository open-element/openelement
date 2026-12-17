/**
 * M03-I-1 — acceptance matrix and invariants for the lexical scope resolver.
 *
 * The authority is `docs/architecture/m03-scope-resolution.md` §3–§6 and the
 * §10 matrix. Row labels below name the matrix row they evidence. Every
 * diagnostic test asserts the code, `origin: 'source'`, and the authored span
 * slice — a code without a location is not evidence.
 *
 * The resolver is compiler-private: these tests import the internal module
 * directly, exactly like the M02 semantic-ir suites.
 */

import {
  codesOf,
  declarationInitializer,
  expectSourceDiagnostic,
  findAllNodes,
  findNode,
} from './testlib/semantic-fixture.ts';
import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { bindingKey } from '../../src/internal/compiler/semantic-core/scope-resolution.ts';
import {
  bindingNames,
  fixture,
  jsxSlots,
  onlyBinding,
  runtimeClassifier,
  sameBinding,
  scopeKindOf,
} from './scope-resolution-testlib.ts';

describe('§3 binding identity and declaration merging', () => {
  test('var declared twice is one binding with two declaration records', () => {
    const { module } = fixture(`
      function C(props) {
        var x = 1;
        var x = 2;
        return <p>{x}</p>;
      }
    `);
    const binding = onlyBinding(module, 'x');
    expect(binding.declarations.map((record) => record.kind)).toEqual(['var', 'var']);
    expect(binding.id.declarationOrder).toBe(0);
    expect(module.diagnostics).toHaveLength(0);
  });

  test('function overloads merge into one binding; the first authored record is canonical', () => {
    const { module, source } = fixture(`
      function C(props) {
        function f(a: number): number;
        function f(a: number) { return a; }
        return <p>{f(1)}</p>;
      }
    `);
    const binding = onlyBinding(module, 'f');
    expect(binding.declarations).toHaveLength(2);
    expect(binding.declarations[0]!.kind).toBe('function');
    expect(source.slice(binding.declarationSpan.start, binding.declarationSpan.end)).toBe('f');
    expect(module.diagnostics).toHaveLength(0);
  });

  test('two function implementations conflict', () => {
    const { module, source } = fixture(`
      function C(props) {
        function f() { return 1; }
        function f() { return 2; }
        return <p>{f()}</p>;
      }
    `);
    expectSourceDiagnostic(module.diagnostics, 'OEIR_DECLARATION_CONFLICT', source);
  });

  test('var and function merge into one binding with both records', () => {
    const { module } = fixture(`
      function C(props) {
        function f() { return 1; }
        var f;
        return <p>{f()}</p>;
      }
    `);
    const binding = onlyBinding(module, 'f');
    expect(binding.declarations.map((record) => record.kind).sort()).toEqual(['function', 'var']);
    expect(module.diagnostics).toHaveLength(0);
  });

  test('let + var in one scope is OEIR_DECLARATION_CONFLICT', () => {
    const { module, source } = fixture(`
      function C(props) {
        let x = 1;
        var x = 2;
        return <p>{x}</p>;
      }
    `);
    expectSourceDiagnostic(module.diagnostics, 'OEIR_DECLARATION_CONFLICT', source, 'x');
  });

  test('function + const in one scope is OEIR_DECLARATION_CONFLICT', () => {
    const { module, source } = fixture(`
      function C(props) {
        function f() { return 1; }
        const f = 1;
        return <p>{f}</p>;
      }
    `);
    expectSourceDiagnostic(module.diagnostics, 'OEIR_DECLARATION_CONFLICT', source);
  });

  test('class + var in one scope is OEIR_DECLARATION_CONFLICT', () => {
    const { module, source } = fixture(`
      class Counter {}
      var Counter = 1;
      function C(props) { return <p>{props.ok ? 'x' : 'y'}</p>; }
    `);
    expectSourceDiagnostic(module.diagnostics, 'OEIR_DECLARATION_CONFLICT', source);
  });

  test('duplicate let declarations are OEIR_DUPLICATE_DECLARATION', () => {
    const { module, source } = fixture(`
      function C(props) {
        let x = 1;
        let x = 2;
        return <p>{x}</p>;
      }
    `);
    expectSourceDiagnostic(module.diagnostics, 'OEIR_DUPLICATE_DECLARATION', source, 'x');
  });

  test('import + module-scope local conflict is OEIR_IMPORT_CONFLICT', () => {
    const { module, source } = fixture(`
      import { count } from 'runtime';
      const count = 1;
      function C(props) { return <p>{props.ok ? 'x' : 'y'}</p>; }
    `);
    const conflict = expectSourceDiagnostic(
      module.diagnostics,
      'OEIR_IMPORT_CONFLICT',
      source,
      'count',
    );
    expect(conflict.message).toContain('count');
  });

  test('a local declaration shadows an import inside its scope only', () => {
    const { sourceFile, module } = fixture(
      `
      import { count } from 'runtime';
      function C(props) {
        const count = 1;
        return <p>{count}</p>;
      }
    `,
      { importClassifier: runtimeClassifier() },
    );
    const imports = module.bindings.filter(
      (binding) => binding.id.name === 'count' && binding.origin.form === 'import',
    );
    const locals = module.bindings.filter(
      (binding) => binding.id.name === 'count' && binding.origin.form === 'local',
    );
    expect(imports).toHaveLength(1);
    expect(locals).toHaveLength(1);
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expect(sameBinding(resolution.reads[0]!.binding, locals[0]!.id)).toBe(true);
  });
});

describe('§4 lexical scope semantics', () => {
  test('shadowed local resolves to the inner binding; the outer binding is untouched', () => {
    const { module, sourceFile, source } = fixture(`
      function C(props) {
        const value = 1;
        {
          const value = 2;
          value;
        }
        return <p>{value}</p>;
      }
    `);
    const innerRead = findNode(
      sourceFile,
      (node): node is ts.ExpressionStatement =>
        ts.isExpressionStatement(node) && ts.isIdentifier(node.expression),
    );
    const outerRead = jsxSlots(sourceFile)[0]!;
    const inner = module.resolveExpression(innerRead.expression, 'setup');
    const outer = module.resolveExpression(outerRead, 'setup');
    expect(sameBinding(inner.reads[0]!.binding, outer.reads[0]!.binding)).toBe(false);
    expect(source.slice(inner.reads[0]!.span.start, inner.reads[0]!.span.end)).toBe('value');
  });

  test('var hoisting: a read before the declaration resolves to the same binding', () => {
    const { module, sourceFile } = fixture(`
      function C(props) {
        x = 1;
        var x;
        return <p>{x}</p>;
      }
    `);
    const assignment = findNode(
      sourceFile,
      (node): node is ts.BinaryExpression =>
        ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken,
    );
    const before = module.resolveExpression(assignment, 'setup');
    const after = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'setup');
    expect(sameBinding(before.reads[0]!.binding, after.reads[0]!.binding)).toBe(true);
  });

  test('block function declarations are block-scoped and do not leak (no Annex B)', () => {
    const { module, sourceFile, source } = fixture(`
      function C(props) {
        if (props.ok) {
          function helper() { return 1; }
          helper();
        }
        return <p>{helper}</p>;
      }
    `);
    const call = findNode(sourceFile, (node): node is ts.CallExpression =>
      ts.isCallExpression(node),
    );
    const inside = module.resolveExpression(call, 'setup');
    expect(scopeKindOf(module, inside.reads[0]!.binding)).toBe('block');
    const outside = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expectSourceDiagnostic(outside.diagnostics, 'OEIR_UNRESOLVED_BINDING', source, 'helper');
  });

  test('catch parameter has its own scope', () => {
    const { module, sourceFile, source } = fixture(`
      function C(props) {
        try { throw props; } catch (e) { e; }
        return <p>{e}</p>;
      }
    `);
    const catchRead = findNode(
      sourceFile,
      (node): node is ts.ExpressionStatement =>
        ts.isExpressionStatement(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'e',
    );
    const resolution = module.resolveExpression(catchRead.expression, 'setup');
    const binding = module.bindings.find(
      (candidate) => bindingKey(candidate.id) === bindingKey(resolution.reads[0]!.binding),
    );
    expect(binding?.declarations[0]?.kind).toBe('catch');
    const outside = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'setup');
    expectSourceDiagnostic(outside.diagnostics, 'OEIR_UNRESOLVED_BINDING', source, 'e');
  });

  test('switch shares one block scope across all cases', () => {
    const { module, sourceFile, source } = fixture(`
      function C(props) {
        switch (props.kind) {
          case 1: let shared = 1; break;
          case 2: shared; break;
        }
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    const read = findNode(
      sourceFile,
      (node): node is ts.ExpressionStatement =>
        ts.isExpressionStatement(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'shared',
    );
    const resolution = module.resolveExpression(read.expression, 'setup');
    const declaration = module.bindings.find((binding) => binding.id.name === 'shared');
    expect(declaration).toBeDefined();
    expect(sameBinding(resolution.reads[0]!.binding, declaration!.id)).toBe(true);
    expect(source.slice(resolution.reads[0]!.span.start, resolution.reads[0]!.span.end)).toBe(
      'shared',
    );
  });

  test('for (let i) closure captures the per-iteration binding', () => {
    const { module, sourceFile } = fixture(`
      function C(props) {
        for (let i = 0; i < 2; i++) {
          const read = () => i;
        }
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    const arrow = declarationInitializer(sourceFile, 'read');
    const resolution = module.resolveExpression(arrow, 'derived');
    expect(bindingNames(module, resolution.captures)).toEqual(['i']);
    expect(scopeKindOf(module, resolution.reads[0]!.binding)).toBe('for');
  });

  test('a named function expression binds its own name inside only', () => {
    const { module, sourceFile, source } = fixture(`
      function C(props) {
        const f = function self() { return self; };
        return <p>{self}</p>;
      }
    `);
    const inside = findNode(
      sourceFile,
      (node): node is ts.ReturnStatement =>
        ts.isReturnStatement(node) && node.expression !== undefined,
    );
    const resolution = module.resolveExpression(inside.expression!, 'setup');
    expect(
      bindingNames(
        module,
        resolution.reads.map((read) => read.binding),
      ),
    ).toEqual(['self']);
    expect(scopeKindOf(module, resolution.reads[0]!.binding)).toBe('function');
    const outside = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expectSourceDiagnostic(outside.diagnostics, 'OEIR_UNRESOLVED_BINDING', source, 'self');
  });

  test('a parameter default may read an earlier parameter', () => {
    const { module, sourceFile } = fixture(`
      function helper(a: number, b: number = a) { return b; }
    `);
    const parameter = findNode(
      sourceFile,
      (node): node is ts.ParameterDeclaration =>
        ts.isParameter(node) && node.initializer !== undefined,
    );
    const resolution = module.resolveExpression(parameter.initializer!, 'setup');
    expect(
      bindingNames(
        module,
        resolution.reads.map((read) => read.binding),
      ),
    ).toEqual(['a']);
    expect(scopeKindOf(module, resolution.reads[0]!.binding)).toBe('function');
  });

  test('a class declaration has an outer binding and an inner class-name binding', () => {
    const { module, sourceFile } = fixture(`
      class Counter {
        static create() { return new Counter(); }
      }
      function C(props) {
        return <div>{new Counter()}</div>;
      }
    `);
    const creations = findAllNodes(sourceFile, (node): node is ts.NewExpression =>
      ts.isNewExpression(node),
    );
    expect(creations).toHaveLength(2);
    const inner = module.resolveExpression(creations[0]!, 'setup');
    const outer = module.resolveExpression(creations[1]!, 'setup');
    expect(scopeKindOf(module, inner.reads[0]!.binding)).toBe('class');
    expect(scopeKindOf(module, outer.reads[0]!.binding)).toBe('module');
    expect(sameBinding(inner.reads[0]!.binding, outer.reads[0]!.binding)).toBe(false);
  });

  test('an anonymous class expression declares only the outer binding', () => {
    const { module } = fixture(`
      function C(props) {
        const Factory = class {};
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    expect(
      module.bindings.filter((binding) => binding.declarations[0]?.kind === 'class-name'),
    ).toHaveLength(0);
    expect(onlyBinding(module, 'Factory').origin.form).toBe('local');
  });

  test('for (const x of …) is per-iteration scoped like for (let i)', () => {
    const { module, sourceFile } = fixture(`
      function C(props) {
        for (const entry of props.items) { entry; }
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    const read = findNode(
      sourceFile,
      (node): node is ts.ExpressionStatement =>
        ts.isExpressionStatement(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'entry',
    );
    const resolution = module.resolveExpression(read.expression, 'setup');
    expect(scopeKindOf(module, resolution.reads[0]!.binding)).toBe('for');
  });

  test('a named class expression class-name is visible only inside the body', () => {
    const { module, sourceFile, source } = fixture(`
      function C(props) {
        const Factory = class Internal { static make() { return Internal; } };
        return <p>{Internal}</p>;
      }
    `);
    const inside = findNode(
      sourceFile,
      (node): node is ts.ReturnStatement =>
        ts.isReturnStatement(node) && node.expression !== undefined,
    );
    const resolution = module.resolveExpression(inside.expression!, 'setup');
    expect(scopeKindOf(module, resolution.reads[0]!.binding)).toBe('class');
    const outside = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expectSourceDiagnostic(outside.diagnostics, 'OEIR_UNRESOLVED_BINDING', source, 'Internal');
  });

  test('a class heritage expression is evaluated in the enclosing scope and is TDZ-provable', () => {
    const { module, sourceFile, source } = fixture(`
      class Loop extends Loop {}
      function C(props) { return <p>{props.ok ? 'x' : 'y'}</p>; }
    `);
    const heritage = findNode(sourceFile, (node): node is ts.HeritageClause =>
      ts.isHeritageClause(node),
    );
    const reference = heritage.types[0]!.expression;
    const resolution = module.resolveExpression(reference, 'setup');
    expect(scopeKindOf(module, resolution.reads[0]!.binding)).toBe('module');
    expectSourceDiagnostic(resolution.diagnostics, 'OEIR_TDZ_READ', source, 'Loop');
  });

  test('class members keep their own this/arguments; a component does not', () => {
    const { module } = fixture(`
      function C(props) {
        class Helper { run() { return this; } }
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    expect(codesOf(module.diagnostics)).not.toContain('OEIR_UNSUPPORTED_THIS');
  });
});
