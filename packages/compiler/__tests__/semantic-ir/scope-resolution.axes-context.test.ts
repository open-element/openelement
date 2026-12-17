/**
 * §4 destructuring snapshots, §5 four independent axes and §4.1 TDZ runtime
 * state (scope resolution, Node).
 *
 * Split from `scope-resolution.test.ts` (Alpha18 wave 3b): the describe areas
 * keep their original names and their tests are moved verbatim, so the
 * registered test ids are unchanged. Shared helpers live in
 * `scope-resolution-testlib.ts`.
 */

import {
  codesOf,
  declarationInitializer,
  expectSourceDiagnostic,
  findNode,
} from './testlib/semantic-fixture.ts';
import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { ScopeResolver } from '../../src/internal/compiler/semantic-core/scope-resolution-core.ts';
import { isValueIdentifier } from '../../src/internal/compiler/semantic-core/expression-refusals.ts';
import {
  bindingNames,
  bindingsNamed,
  classifierWith,
  fixture,
  jsxSlots,
  onlyBinding,
  runtimeClassifier,
} from './scope-resolution-testlib.ts';

describe('§4 destructuring is JavaScript snapshot semantics (option A)', () => {
  test('object destructuring declares distinct local snapshot bindings', () => {
    const { module } = fixture(`
      function C(props) {
        const { a, b: renamed, c = 1, ...rest } = props;
        return <p>{a}{renamed}{c}{rest}</p>;
      }
    `);
    for (const name of ['a', 'renamed', 'c', 'rest']) {
      const binding = onlyBinding(module, name);
      expect(binding.origin.form).toBe('local');
      expect(binding.value).toBe('plain');
    }
  });

  test('array destructuring declares distinct bindings (holes skipped)', () => {
    const { module } = fixture(`
      function C(props) {
        const [first, , third] = props.items;
        return <p>{first}{third}</p>;
      }
    `);
    expect(onlyBinding(module, 'first').id.declarationOrder).toBe(0);
    expect(onlyBinding(module, 'third').id.declarationOrder).toBe(0);
    expect(onlyBinding(module, 'first').origin.form).toBe('local');
  });

  test('a destructured props parameter member is a live prop read (A18-06 / #1820)', () => {
    const { sourceFile, module } = fixture(`
      function C({ a }) {
        return <p>{a}</p>;
      }
    `);
    const binding = onlyBinding(module, 'a');
    expect(binding.origin.form).toBe('prop-param-member');
    expect(binding.value).toBe('prop');
    expect(bindingsNamed(module, 'props')).toHaveLength(0);
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expect(bindingNames(module, resolution.dependencies)).toEqual(['a']);
  });

  test('the props parameter is prop-param; props.a is a tracked prop read, a snapshot is not', () => {
    const { sourceFile, module } = fixture(`
      function C(props) {
        const { a } = props;
        return <p>{a}{props.b}</p>;
      }
    `);
    const props = onlyBinding(module, 'props');
    expect(props.origin.form).toBe('prop-param');
    expect(props.value).toBe('prop');
    const snapshots = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    const propRead = module.resolveExpression(jsxSlots(sourceFile)[1]!, 'inline');
    expect(bindingNames(module, snapshots.dependencies)).toEqual([]);
    expect(bindingNames(module, propRead.dependencies)).toEqual(['props']);
  });

  test('parameter + var of the same name merge into one binding', () => {
    const { module } = fixture(`
      function C(props) {
        var props;
        return <p>{props.a}</p>;
      }
    `);
    const binding = onlyBinding(module, 'props');
    expect(binding.declarations.map((record) => record.kind).sort()).toEqual(['param', 'var']);
  });
});

describe('§5 four independent axes', () => {
  const SOURCE = `
    import { signal } from 'runtime';
    function C(props) {
      const s = signal(0);
      const x = s.value;
      return (
        <div onClick={() => { s.value++; }}>
          {s.value}
        </div>
      );
    }
  `;

  test('setup read is a snapshot: reads the signal, captures nothing, subscribes to nothing', () => {
    const { sourceFile, module } = fixture(SOURCE, { importClassifier: runtimeClassifier() });
    const resolution = module.resolveExpression(declarationInitializer(sourceFile, 'x'), 'setup');
    expect(
      bindingNames(
        module,
        resolution.reads.map((read) => read.binding),
      ),
    ).toEqual(['s']);
    expect(resolution.captures).toHaveLength(0);
    expect(resolution.dependencies).toHaveLength(0);
  });

  test('inline tracked read: reads and subscribes, but does not capture', () => {
    const { sourceFile, module } = fixture(SOURCE, { importClassifier: runtimeClassifier() });
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[1]!, 'inline');
    expect(
      bindingNames(
        module,
        resolution.reads.map((read) => read.binding),
      ),
    ).toEqual(['s']);
    expect(bindingNames(module, resolution.dependencies)).toEqual(['s']);
    expect(resolution.captures).toHaveLength(0);
  });

  test('handler: captures a signal without subscribing to it', () => {
    const { sourceFile, module } = fixture(SOURCE, { importClassifier: runtimeClassifier() });
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'handler');
    expect(bindingNames(module, resolution.captures)).toEqual(['s']);
    expect(resolution.dependencies).toHaveLength(0);
  });

  test('derived (computed body): capture and dependency both', () => {
    const { sourceFile, module } = fixture(
      `
      import { signal, computed } from 'runtime';
      function C(props) {
        const s = signal(0);
        const d = computed(() => s.value * 2);
        return <p>{d.value}</p>;
      }
    `,
      { importClassifier: runtimeClassifier() },
    );
    const arrow = declarationInitializer(sourceFile, 'd');
    const body = (arrow as ts.CallExpression).arguments[0]!;
    const resolution = module.resolveExpression(body, 'derived');
    expect(bindingNames(module, resolution.dependencies)).toEqual(['s']);
    expect(bindingNames(module, resolution.captures)).toEqual(['s']);
  });

  test('per-entry list: items read outside the arrow, item bound by the arrow', () => {
    const { sourceFile, module } = fixture(
      `
      import { signal } from 'runtime';
      function Row(props) { return <li>{props.name}</li>; }
      function C(props) {
        const items = signal([{ id: 1 }]);
        return <ul>{items.map((item) => <Row name={item.id} />)}</ul>;
      }
    `,
      { importClassifier: runtimeClassifier() },
    );
    const call = findNode(
      sourceFile,
      (node): node is ts.CallExpression =>
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'map',
    );
    const resolution = module.resolveExpression(call, 'per-entry');
    expect(bindingNames(module, resolution.dependencies)).toEqual(['items']);
    const captures = bindingNames(module, resolution.captures);
    expect(captures).not.toContain('items');
    expect(captures).not.toContain('item');
    // `<Row/>` is a value read inside the mapper closure, so it is a capture.
    expect(captures).toContain('Row');
  });

  test('key mode: reads but neither captures nor subscribes', () => {
    const { sourceFile, module } = fixture(`
      function Row(props) { return <li key={props.id}>{props.id}</li>; }
      function C(props) {
        const item = props;
        return <ul>{item.id}</ul>;
      }
    `);
    const slot = jsxSlots(sourceFile)[0]!;
    const resolution = module.resolveExpression(slot, 'key');
    expect(resolution.dependencies).toHaveLength(0);
    expect(resolution.reads.length).toBeGreaterThan(0);
  });

  test('unresolved identifier in a tracked slot is OEIR_UNRESOLVED_BINDING with its span', () => {
    const { sourceFile, module, source } = fixture(`
      function C(props) {
        return <p>{missing}</p>;
      }
    `);
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expectSourceDiagnostic(resolution.diagnostics, 'OEIR_UNRESOLVED_BINDING', source, 'missing');
    expect(resolution.unresolvedReads).toHaveLength(1);
    expect(resolution.reads).toHaveLength(0);
  });

  test('an unclassified binding is fatal only in a tracked slot', () => {
    const { sourceFile, module, source } = fixture(
      `
      import { data } from 'runtime';
      function C(props) {
        return <p>{data}</p>;
      }
    `,
      {
        importClassifier: classifierWith({
          classifySymbol: () => 'value',
        }),
      },
    );
    const inline = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    const diagnostic = expectSourceDiagnostic(
      inline.diagnostics,
      'OEIR_UNCLASSIFIED_BINDING',
      source,
      'data',
    );
    expect(diagnostic.message).toContain('runtime');
    const setup = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'setup');
    expect(codesOf(setup.diagnostics)).not.toContain('OEIR_UNCLASSIFIED_BINDING');
  });

  test('builtin globals resolve without capture and without subscriptions', () => {
    const { sourceFile, module } = fixture(`
      function C(props) {
        return <p>{Math.PI}</p>;
      }
    `);
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expect(
      bindingNames(
        module,
        resolution.reads.map((read) => read.binding),
      ),
    ).toEqual(['Math']);
    expect(resolution.captures).toHaveLength(0);
    expect(resolution.dependencies).toHaveLength(0);
  });
});

describe('§4.1 TDZ is a runtime state, not a source-order rule', () => {
  test('direct same-block read before initialization is OEIR_TDZ_READ', () => {
    const { sourceFile, module, source } = fixture(`
      function C(props) {
        value;
        let value = 1;
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    const statement = findNode(
      sourceFile,
      (node): node is ts.ExpressionStatement =>
        ts.isExpressionStatement(node) && ts.isIdentifier(node.expression),
    );
    const resolution = module.resolveExpression(statement.expression, 'setup');
    expectSourceDiagnostic(resolution.diagnostics, 'OEIR_TDZ_READ', source, 'value');
  });

  test('a self-referencing initializer is provably TDZ', () => {
    const { sourceFile, module, source } = fixture(`
      function C(props) {
        let value = value + 1;
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    const resolution = module.resolveExpression(
      declarationInitializer(sourceFile, 'value'),
      'setup',
    );
    expectSourceDiagnostic(resolution.diagnostics, 'OEIR_TDZ_READ', source, 'value');
  });

  test.each([
    'const {[later]: value = 0} = props;',
    'let value; ({[later]: value = 0} = props);',
    '({later = 0} = props);',
    '({b: later = 0} = props);',
    '[later = 0] = props;',
    'let value; [value = later];',
    'let value; ({x: value = later});',
    'const {value = 0} = later;',
  ])('an unconditional read or assignment still checks the TDZ in %s', (statement) => {
    const { sourceFile, module, source } = fixture(`function C(props) {
      return <p>{(() => { ${statement} let later = 'x'; return later; })()}</p>;
    }`);
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expectSourceDiagnostic(resolution.diagnostics, 'OEIR_TDZ_READ', source, 'later');
  });

  test('a closure created before initialization is legal and binds lexically', () => {
    const { sourceFile, module, source } = fixture(`
      function C(props) {
        const read = () => value;
        let value = 42;
        return <p>{read()}</p>;
      }
    `);
    const resolution = module.resolveExpression(
      declarationInitializer(sourceFile, 'read'),
      'derived',
    );
    expect(
      bindingNames(
        module,
        resolution.reads.map((read) => read.binding),
      ),
    ).toEqual(['value']);
    expect(codesOf(resolution.diagnostics)).not.toContain('OEIR_TDZ_READ');
    expect(source.slice(resolution.reads[0]!.span.start, resolution.reads[0]!.span.end)).toBe(
      'value',
    );
  });

  test('a closure invoked before initialization compiles; the error stays runtime', () => {
    const { sourceFile, module } = fixture(`
      function C(props) {
        const read = () => value;
        read();
        let value = 42;
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    const resolution = module.resolveExpression(
      declarationInitializer(sourceFile, 'read'),
      'derived',
    );
    expect(codesOf(resolution.diagnostics)).not.toContain('OEIR_TDZ_READ');
  });

  test('a read in a nested block is not in the provable straight-line bound', () => {
    const { sourceFile, module } = fixture(`
      function C(props) {
        if (props.ok) { value; }
        let value = 1;
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    const read = findNode(
      sourceFile,
      (node): node is ts.Identifier =>
        ts.isIdentifier(node) && node.text === 'value' && ts.isExpressionStatement(node.parent),
    );
    const resolution = module.resolveExpression(read, 'setup');
    expect(codesOf(resolution.diagnostics)).not.toContain('OEIR_TDZ_READ');
  });

  test('var reads before their declaration have no TDZ', () => {
    const { sourceFile, module } = fixture(`
      function C(props) {
        value;
        var value = 1;
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    const statement = findNode(
      sourceFile,
      (node): node is ts.ExpressionStatement =>
        ts.isExpressionStatement(node) && ts.isIdentifier(node.expression),
    );
    const resolution = module.resolveExpression(statement.expression, 'setup');
    expect(codesOf(resolution.diagnostics)).not.toContain('OEIR_TDZ_READ');
  });
});

test('read predicates preserve their scope, lowering and escape-check boundaries', () => {
  const source = 'class C<T> { value = seed } const { field = fallback } = input;';
  const sf = ts.createSourceFile('read.tsx', source, ts.ScriptTarget.ESNext, true);
  const resolver = new ScopeResolver(sf, {});
  const actual: Record<string, boolean[]> = {};
  function visit(node: ts.Node): void {
    if (ts.isIdentifier(node)) {
      actual[node.text] = [resolver.isValueReference(node), isValueIdentifier(node)];
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  visit(ts.factory.createIdentifier('detached'));
  expect(actual).toEqual({
    C: [false, false],
    T: [false, true],
    value: [false, false],
    seed: [false, true],
    field: [false, false],
    fallback: [true, true],
    input: [true, true],
    detached: [false, true],
  });
});
