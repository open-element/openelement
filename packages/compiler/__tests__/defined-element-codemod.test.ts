import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { migratableGlobalThisAccesses } from '../src/internal/compiler/defined-element-codemod.ts';

function accesses(source: string): string[] {
  const sourceFile = ts.createSourceFile(
    '/app/counter.ts',
    source,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  return migratableGlobalThisAccesses(sourceFile, { clientOnly: true }).map(
    (access) => access.name,
  );
}

describe('migratableGlobalThisAccesses assignment-target screening', () => {
  test('comparisons, logical operands and unary negation stay migratable', () => {
    expect(accesses('const ok = globalThis.window === undefined;')).toEqual(['window']);
    expect(accesses('const ok = globalThis.window !== undefined;')).toEqual(['window']);
    expect(accesses('const ok = globalThis.location && globalThis.location.href;')).toEqual([
      'location',
      'location',
    ]);
    expect(accesses('const ok = !globalThis.window;')).toEqual(['window']);
    expect(accesses('const ok = globalThis.window ? 1 : 2;')).toEqual(['window']);
  });

  test.each([
    '=',
    '+=',
    '-=',
    '*=',
    '/=',
    '%=',
    '**=',
    '<<=',
    '>>=',
    '>>>=',
    '&=',
    '^=',
    '|=',
    '&&=',
    '||=',
    '??=',
  ])('binary assignment operator %s is not a migratable access', (operator) => {
    expect(accesses(`globalThis.window ${operator} 1;`)).toEqual([]);
  });

  test('increment, decrement and delete targets are not migratable', () => {
    expect(accesses('globalThis.window++;')).toEqual([]);
    expect(accesses('++globalThis.window;')).toEqual([]);
    expect(accesses('globalThis.window--;')).toEqual([]);
    expect(accesses('--globalThis.window;')).toEqual([]);
    expect(accesses('delete globalThis.window;')).toEqual([]);
  });
});
