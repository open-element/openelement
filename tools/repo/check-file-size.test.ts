import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  discoverScannedFiles,
  evaluateFileSizes,
  renderReport,
  type ScannedFile,
} from './check-file-size.ts';
import { classifyPath, countLines } from './file-size-policy.ts';

test('countLines counts physical lines and does not add one for the trailing newline', () => {
  expect(countLines('')).toBe(0);
  expect(countLines('a')).toBe(1);
  expect(countLines('a\nb')).toBe(2);
  expect(countLines('a\nb\n')).toBe(2);
  expect(countLines('\n')).toBe(1);
  // A CRLF file counts the same number of lines as its LF twin.
  expect(countLines('a\r\nb\r\nc\r\n')).toBe(3);
});

describe('path classification', () => {
  test('both categories are recognized by their policy roots', () => {
    expect(classifyPath('packages/compiler/src/internal/a.ts')).toBe('source');
    expect(classifyPath('oros/generator.mjs')).toBe('source');
    expect(classifyPath('apps/example/app/a.ts')).toBe('source');
    expect(classifyPath('tools/repo/check-a.ts')).toBe('source');
    expect(classifyPath('www/tools/generate-a.ts')).toBe('source');
    expect(classifyPath('tools/repo/check-a.test.ts')).toBe('test');
    expect(classifyPath('packages/router/__tests__/a.test.ts')).toBe('test');
    expect(classifyPath('tests/fixtures/abi-package/run-stock-consumer.ts')).toBe('test');
  });

  test('files outside the policy roots are not scanned', () => {
    expect(classifyPath('www/app/routes/reference.tsx')).toBeUndefined();
    expect(classifyPath('www/e2e/a.spec.ts')).toBe('test');
    expect(classifyPath('benchmarks/micro/a.ts')).toBeUndefined();
    expect(classifyPath('tools/repo/package.json')).toBeUndefined();
    expect(classifyPath('README.md')).toBeUndefined();
  });

  test.each([
    'docs/architecture/alpha20-plan.md',
    'docs/architecture/a.zh.md',
    'docs/adr/decision.md',
    'www/content/blog/article.md',
    'www/content/blog/article.mdx',
  ])('leaves long-form content outside the line ceilings for %s', (path) => {
    expect(classifyPath(path)).toBeUndefined();
  });
});

test('only the two generated prefixes exclude otherwise eligible tests', () => {
  expect(classifyPath('www/app/data/_generated-a.test.ts')).toBeUndefined();
  expect(classifyPath('packages/element/__wtr__/generated/a.test.js')).toBeUndefined();
  expect(classifyPath('packages/element/__wtr__/generatedx/a.test.js')).toBe('test');
  expect(classifyPath('tools/_generated-api.ts')).toBe('source');
  expect(classifyPath('www/app/data/x_generated-a.test.ts')).toBe('test');
});

test.each([
  ['packages/compiler/src/a.ts', 'source', 600],
  ['tests/a.ts', 'test', 1000],
] as const)('enforces the exact ceiling for %s', (path, category, lines) => {
  expect(evaluateFileSizes([{ path, category, lines }])).toEqual([]);
  expect(evaluateFileSizes([{ path, category, lines: lines + 1 }])).toEqual([
    `FAIL file-size/over-threshold: ${path}: ${lines + 1} lines exceed the ${category} ceiling (${lines})`,
  ]);
});

test('an empty scan fails closed', () => {
  expect(evaluateFileSizes([])).toEqual([expect.stringContaining('file-size/vacuous')]);
});

test('reports violations, largest files first and generated paths', () => {
  const files: ScannedFile[] = [
    { path: 'tools/a.ts', lines: 20, category: 'source' },
    { path: 'tests/a.ts', lines: 1001, category: 'test' },
  ];
  const report = renderReport(files, evaluateFileSizes(files));
  expect(report).toContain('Scanned 2 file(s), 1 violation(s).');
  expect(report).toContain('Ceilings: source 600, test 1000.');
  expect(report).toContain('FAIL file-size/over-threshold: tests/a.ts');
  expect(report).toContain('| 1001 | 1000 | `tests/a.ts` |\n| 20 | 600 | `tools/a.ts` |');
  expect(report).toContain('`www/app/data/_generated-`');
  expect(report).toContain('`packages/element/__wtr__/generated/`');
});

test('the real working tree fits every ceiling', async () => {
  const files = await discoverScannedFiles(fileURLToPath(new URL('../..', import.meta.url)));
  expect(evaluateFileSizes(files)).toEqual([]);
});
