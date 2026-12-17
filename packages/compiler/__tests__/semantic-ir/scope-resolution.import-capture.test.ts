/**
 * §6 import classification, context-sensitive fail-closed constructs, capture
 * contract invariants and the pinned TypeScript version (scope resolution,
 * Node).
 *
 * Split from `scope-resolution.test.ts` (Alpha18 wave 3b): the describe areas
 * and the top-level pinned-version test keep their original names and are moved
 * verbatim, so the registered test ids are unchanged. Shared helpers live in
 * `scope-resolution-testlib.ts`.
 */

import {
  codesOf,
  declarationInitializer,
  expectSourceDiagnostic,
} from './testlib/semantic-fixture.ts';
import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import {
  bindingKey,
  type ExpressionResolution,
} from '../../src/internal/compiler/semantic-core/scope-resolution.ts';
import {
  classifierWith,
  type Fixture,
  fixture,
  jsxSlots,
  onlyBinding,
  runtimeClassifier,
} from './scope-resolution-testlib.ts';

describe('§6 import classification through the host classifier', () => {
  test('a factory import is SymbolRole factory and is NOT ValueKind signal', () => {
    const { module } = fixture(
      `
      import { signal } from 'runtime';
      function C(props) { return <p>{props.ok ? signal : null}</p>; }
    `,
      { importClassifier: runtimeClassifier() },
    );
    const binding = onlyBinding(module, 'signal');
    expect(binding.role).toBe('factory');
    expect(binding.value).not.toBe('signal');
    expect(binding.value).toBe('plain');
  });

  test('a call result whose factory is known becomes the binding ValueKind', () => {
    const { module } = fixture(
      `
      import { signal } from 'runtime';
      const count = signal(0);
      function C(props) { return <p>{count.value}</p>; }
    `,
      { importClassifier: runtimeClassifier() },
    );
    const binding = onlyBinding(module, 'count');
    expect(binding.value).toBe('signal');
    expect(binding.classifiedBy).toBe('host-classifier');
  });

  test('a host-classified value import carries its ValueKind', () => {
    const { module } = fixture(
      `
      import { count } from 'runtime';
      function C(props) { return <p>{count.value}</p>; }
    `,
      { importClassifier: runtimeClassifier() },
    );
    const binding = onlyBinding(module, 'count');
    expect(binding.value).toBe('signal');
    expect(binding.classifiedBy).toBe('host-classifier');
  });

  test('namespace member chain: classifySymbol → classifyMember → classifyCall', () => {
    const { module } = fixture(
      `
      import * as Runtime from 'runtime';
      const count = Runtime.signal(0);
      function C(props) { return <p>{count.value}</p>; }
    `,
      { importClassifier: runtimeClassifier() },
    );
    expect(onlyBinding(module, 'Runtime').role).toBe('namespace');
    expect(onlyBinding(module, 'count').value).toBe('signal');
  });

  test('namespace member without a member classifier stays unknown and fails closed in a tracked slot', () => {
    const { sourceFile, module, source } = fixture(
      `
      import * as Runtime from 'runtime';
      const count = Runtime.signal(0);
      function C(props) { return <p>{count.value}</p>; }
    `,
      {
        importClassifier: classifierWith({
          classifySymbol: () => 'namespace',
          classifyCall: () => ({ call: 'signal' }),
        }),
      },
    );
    expect(onlyBinding(module, 'count').value).toBe('unknown');
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expectSourceDiagnostic(resolution.diagnostics, 'OEIR_UNCLASSIFIED_BINDING', source, 'count');
  });

  test('import alias: the local name is bound, the classifier sees the original name', () => {
    const { module } = fixture(
      `
      import { signal as makeSignal } from 'runtime';
      const count = makeSignal(0);
      function C(props) { return <p>{count.value}</p>; }
    `,
      { importClassifier: runtimeClassifier() },
    );
    const binding = onlyBinding(module, 'makeSignal');
    expect(binding.origin).toEqual({
      form: 'import',
      specifier: 'runtime',
      importedName: 'signal',
    });
    expect(onlyBinding(module, 'count').value).toBe('signal');
  });

  test('default import is importedName null', () => {
    const classifier = runtimeClassifier();
    const { module } = fixture(
      `
      import runtimeDefault from 'runtime';
      function C(props) { return <p>{props.ok ? runtimeDefault : null}</p>; }
    `,
      { importClassifier: classifier },
    );
    const binding = onlyBinding(module, 'runtimeDefault');
    expect(binding.origin).toEqual({
      form: 'import',
      specifier: 'runtime',
      importedName: null,
    });
    expect(
      classifier.calls.some(([specifier, name]) => specifier === 'runtime' && name === null),
    ).toBe(true);
  });

  test('a type-only import read as a value is OEIR_TYPE_ONLY_VALUE_READ', () => {
    const { sourceFile, module, source } = fixture(`
      import type { Widget } from 'runtime';
      function C(props) { return <p>{Widget}</p>; }
    `);
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expectSourceDiagnostic(resolution.diagnostics, 'OEIR_TYPE_ONLY_VALUE_READ', source, 'Widget');
  });

  test('a host type role on a runtime import is also a value-read diagnostic', () => {
    const { sourceFile, module } = fixture(
      `
      import { Widget } from 'runtime';
      function C(props) { return <p>{Widget}</p>; }
    `,
      { importClassifier: classifierWith({ classifySymbol: () => 'type' }) },
    );
    const resolution = module.resolveExpression(jsxSlots(sourceFile)[0]!, 'inline');
    expect(codesOf(resolution.diagnostics)).toContain('OEIR_TYPE_ONLY_VALUE_READ');
  });

  test('an unresolved external import is unknown + unresolved', () => {
    const { module } = fixture(`
      import { mystery } from 'unknown-pkg';
      function C(props) { return <p>{props.ok ? mystery : null}</p>; }
    `);
    const binding = onlyBinding(module, 'mystery');
    expect(binding.value).toBe('unknown');
    expect(binding.classifiedBy).toBe('unresolved');
  });

  test('the resolver never guesses a factory from an unclassified local callee', () => {
    const { module } = fixture(`
      function C(props) {
        const signal = (value: number) => value;
        const count = signal(0);
        return <p>{count}</p>;
      }
    `);
    const binding = onlyBinding(module, 'count');
    expect(binding.value).toBe('plain');
    expect(binding.classifiedBy).toBe('syntax');
  });

  test('a local alias of a factory import keeps the import provenance for the call chain', () => {
    const { module } = fixture(
      `
      import { signal } from 'runtime';
      const makeSignal = signal;
      const count = makeSignal(0);
      function C(props) { return <p>{count.value}</p>; }
    `,
      { importClassifier: runtimeClassifier() },
    );
    expect(onlyBinding(module, 'count').value).toBe('signal');
  });

  test('a factory call whose result the host reports unknown is unknown (host-classified)', () => {
    const { module } = fixture(
      `
      import { make } from 'runtime';
      const thing = make();
      function C(props) { return <p>{thing}</p>; }
    `,
      {
        importClassifier: classifierWith({
          classifySymbol: () => 'factory',
          classifyCall: () => ({ call: 'unknown' }),
        }),
      },
    );
    const binding = onlyBinding(module, 'thing');
    expect(binding.value).toBe('unknown');
    expect(binding.classifiedBy).toBe('host-classifier');
  });
});

describe('§4 context-sensitive constructs fail closed with coded diagnostics', () => {
  test('this in a function component', () => {
    const { module } = fixture(`
      function C(props) { return <p>{this}</p>; }
    `);
    expect(codesOf(module.diagnostics)).toContain('OEIR_UNSUPPORTED_THIS');
  });

  test('arguments in a function component', () => {
    const { module, source } = fixture(`
      function C(props) { return <p>{arguments.length}</p>; }
    `);
    expectSourceDiagnostic(module.diagnostics, 'OEIR_UNSUPPORTED_ARGUMENTS', source, 'arguments');
  });

  test('super in a function component', () => {
    const { module } = fixture(`
      function C(props) { return <p>{super}</p>; }
    `);
    expect(codesOf(module.diagnostics)).toContain('OEIR_UNSUPPORTED_SUPER');
  });

  test('new.target in a function component', () => {
    const { module } = fixture(`
      function C(props) {
        const probe = () => new.target;
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    expect(codesOf(module.diagnostics)).toContain('OEIR_UNSUPPORTED_NEW_TARGET');
  });

  test('eval is OEIR_DYNAMIC_SCOPE', () => {
    const { module, source } = fixture(`
      function C(props) { const value = eval('1'); return <p>{value}</p>; }
    `);
    expectSourceDiagnostic(module.diagnostics, 'OEIR_DYNAMIC_SCOPE', source, 'eval');
  });

  test('with is OEIR_DYNAMIC_SCOPE', () => {
    const { module } = fixture(`
      function C(props) { with (props) { } return <p>{props.ok ? 'x' : 'y'}</p>; }
    `);
    expect(codesOf(module.diagnostics)).toContain('OEIR_DYNAMIC_SCOPE');
  });

  test('labels are OEIR_UNSUPPORTED_LABEL', () => {
    const { module } = fixture(`
      function C(props) {
        loop: for (;;) { break loop; }
        return <p>{props.ok ? 'x' : 'y'}</p>;
      }
    `);
    expect(codesOf(module.diagnostics)).toContain('OEIR_UNSUPPORTED_LABEL');
  });

  test('enum and namespace declarations fail closed', () => {
    const { module } = fixture(`
      enum E { A }
      namespace N { export const x = 1; }
      function C(props) { return <p>{props.ok ? 'x' : 'y'}</p>; }
    `);
    expect(
      codesOf(module.diagnostics).filter((code) => code === 'OEIR_UNSUPPORTED_DECLARATION'),
    ).toHaveLength(2);
  });
});

describe('capture/dependency contract invariants', () => {
  const SOURCE = `
    import { signal, computed } from 'runtime';
    const moduleCount = signal(0);
    function Row(props) { return <li>{props.name}</li>; }
    function C(props) {
      const s = signal(0);
      const d = computed(() => s.value + moduleCount.value);
      const { a } = props;
      return (
        <div onClick={() => { s.value++; }} key={a}>
          {s.value}
          {d.value}
        </div>
      );
    }
  `;

  test('captures and dependencies are subsets of reads; modes stay legal', () => {
    const { sourceFile, module } = fixture(SOURCE, { importClassifier: runtimeClassifier() });
    const slots = jsxSlots(sourceFile);
    const modes = ['inline', 'inline', 'inline', 'handler', 'key'] as const;
    const resolutions = [
      module.resolveExpression(declarationInitializer(sourceFile, 'd'), 'setup'),
      ...slots.map((slot, index) => module.resolveExpression(slot, modes[index] ?? 'inline')),
    ];
    const readKeys = (resolution: ExpressionResolution): Set<string> =>
      new Set(resolution.reads.map((read) => bindingKey(read.binding)));
    for (const resolution of resolutions) {
      const keys = readKeys(resolution);
      for (const id of [...resolution.captures, ...resolution.dependencies]) {
        expect(keys.has(bindingKey(id))).toBe(true);
      }
      if (!['inline', 'derived', 'per-entry'].includes(resolution.mode)) {
        expect(resolution.dependencies).toHaveLength(0);
      }
    }
  });

  test('every authored binding is declared, owned by one scope, and keeps a canonical span', () => {
    const { module } = fixture(SOURCE, { importClassifier: runtimeClassifier() });
    const scopePaths = new Set(module.scopes.map((scope) => scope.id.path));
    const bindingKeys = new Set<string>();
    const declarationSpans = new Set<string>();
    for (const binding of module.bindings) {
      expect(binding.declarations.length).toBeGreaterThan(0);
      expect(binding.declarationSpan).toEqual(binding.declarations[0]!.span);
      expect(scopePaths.has(binding.id.scope.path)).toBe(true);
      const key = bindingKey(binding.id);
      expect(bindingKeys.has(key), `duplicate binding identity ${key}`).toBe(false);
      bindingKeys.add(key);
      for (const declaration of binding.declarations) {
        const spanKey = `${declaration.span.start}:${declaration.span.end}`;
        expect(
          declarationSpans.has(spanKey),
          `declaration span ${spanKey} is owned by two bindings`,
        ).toBe(false);
        declarationSpans.add(spanKey);
      }
    }
  });

  test('resolution is deterministic across two runs', () => {
    const first = fixture(SOURCE, { importClassifier: runtimeClassifier() });
    const second = fixture(SOURCE, { importClassifier: runtimeClassifier() });
    const summarize = (value: Fixture): unknown =>
      value.module.bindings.map((binding) => ({
        id: bindingKey(binding.id),
        value: binding.value,
        origin: binding.origin,
        declarations: binding.declarations.map((declaration) => declaration.kind),
      }));
    expect(summarize(first)).toEqual(summarize(second));
  });

  test('every module diagnostic is source-located', () => {
    const { module, source } = fixture(`
      enum E { A }
      function C(props) { return <p>{this}{missing}</p>; }
    `);
    const resolution = module.resolveExpression(
      jsxSlots(module.sourceFile).find((slot) => ts.isIdentifier(slot))!,
      'inline',
    );
    for (const diagnostic of [...module.diagnostics, ...resolution.diagnostics]) {
      expect(diagnostic.origin).toBe('source');
      expect(diagnostic.span.start).toBeGreaterThanOrEqual(0);
      expect(diagnostic.span.end).toBeLessThanOrEqual(source.length);
      expect(source.slice(diagnostic.span.start, diagnostic.span.end).length).toBeGreaterThan(0);
    }
    expect(codesOf(module.diagnostics)).toContain('OEIR_UNSUPPORTED_DECLARATION');
    expect(codesOf(module.diagnostics)).toContain('OEIR_UNSUPPORTED_THIS');
    expect(codesOf(resolution.diagnostics)).toContain('OEIR_UNRESOLVED_BINDING');
  });
});

test('the pinned TypeScript version is recorded', async () => {
  const { readFileSync } = await import('node:fs');
  const manifest = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { dependencies?: Record<string, string> };
  expect(ts.version).toBe(manifest.dependencies?.typescript);
});
