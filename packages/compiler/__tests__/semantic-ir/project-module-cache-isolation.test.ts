import { describe, expect, test } from 'vitest';
import { createProjectModuleCache } from '../../src/internal/compiler/project-module-cache.ts';

const SOURCE = [
  "import { local } from './local.ts';",
  "import remote from 'remote-pkg';",
  'export const openElement = {};',
  'export default function View() {',
  '  return null;',
  '}',
].join('\n');

function snapshot(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

/**
 * The analyzer hands out one frozen object per (file, source, vocabulary), so
 * the facts can be shared across scanners without a per-reader copy. The old
 * cache copied only `dynamicImportSpecifiers`; a consumer that pushed onto
 * `relativeImports` rewrote the analysis for every later reader (Alpha19
 * review, reproduced cross-scanner counterexample). Freezing makes that
 * mutation impossible instead of merely invisible to the cache.
 */
describe('project module cache fact ownership', () => {
  test('the same source yields one frozen analysis that cannot be mutated', () => {
    const cache = createProjectModuleCache();
    const first = cache.analyzeModuleForGraph(SOURCE, '/app/view.tsx', []);
    const baseline = snapshot(first);

    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.relativeImports)).toBe(true);
    expect(Object.isFrozen(first.dynamicImportSpecifiers)).toBe(true);
    expect(() => (first.relativeImports as string[]).push('dirty')).toThrow();
    expect(() => (first.dynamicImportSpecifiers as string[]).push('dirty')).toThrow();

    const second = cache.analyzeModuleForGraph(SOURCE, '/app/view.tsx', []);
    expect(second).toBe(first);
    expect(snapshot(second)).toEqual(baseline);
  });

  test('a changed source replaces the cached analysis', () => {
    const cache = createProjectModuleCache();
    const first = cache.analyzeModuleForGraph(SOURCE, '/app/view.tsx', []);
    const edited = SOURCE.replace('function View', 'function ViewNext');
    const second = cache.analyzeModuleForGraph(edited, '/app/view.tsx', []);

    expect(second).not.toBe(first);
    expect(second.relativeImports).toEqual(['./local.ts']);
    expect(second.moduleSpecifiers).toEqual(['./local.ts', 'remote-pkg']);
    expect(second.dynamicImportSpecifiers).toEqual([]);
  });
});
