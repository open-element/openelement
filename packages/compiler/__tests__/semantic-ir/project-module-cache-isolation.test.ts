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
 * The graph facts cross a scanner boundary, so every array they carry is a
 * caller-visible value. The cache used to copy only `dynamicImportSpecifiers`;
 * a consumer that pushed onto `relativeImports` or `moduleSpecifiers` rewrote
 * the cached analysis for every later reader (Alpha19 review, reproduced
 * cross-scanner counterexample).
 */
describe('project module cache fact isolation', () => {
  test('mutating one returned analysis cannot poison a later cache hit', () => {
    const cache = createProjectModuleCache();
    const first = cache.analyzeModuleForGraph(SOURCE, '/app/view.tsx', []);
    const baseline = snapshot(first);

    first.relativeImports.push('dirty-relative');
    first.moduleSpecifiers?.push('dirty-specifier');
    first.serverFunctionComponents.push('dirty-server');
    first.definedCustomElementTags.push('dirty-defined');
    first.referencedCustomElementTags.push('dirty-reference');
    first.compilerInteractionEvents.push('dirty-event');
    first.dynamicImportSpecifiers.push('dirty-dynamic');

    const second = cache.analyzeModuleForGraph(SOURCE, '/app/view.tsx', []);
    expect(snapshot(second)).toEqual(baseline);
    expect(second).not.toBe(first);
    expect(second.relativeImports).not.toBe(first.relativeImports);
    expect(second.dynamicImportSpecifiers).not.toBe(first.dynamicImportSpecifiers);
  });

  test('the first analyzed result does not share arrays with the stored entry', () => {
    const cache = createProjectModuleCache();
    const first = cache.analyzeModuleForGraph(SOURCE, '/app/other.tsx', []);
    first.relativeImports.push('dirty-before-hit');
    const hit = cache.analyzeModuleForGraph(SOURCE, '/app/other.tsx', []);
    expect(hit.relativeImports).not.toContain('dirty-before-hit');
  });
});
