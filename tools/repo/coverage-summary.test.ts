import { expect, test } from 'vitest';
import { resolve } from 'node:path';
import { summarizeCoverage, trackedCoverageFiles } from './coverage-summary.ts';

const root = resolve('coverage-fixture');
const packagePath = 'packages/element/src/entry.ts';
const leafPath = 'packages/compiler/src/generated-leaf/entry.tsx';
const toolsPath = 'tools/lib/package-graph.ts';
const sitePath = 'www/tools/lib/gzip-measure.ts';
const typeOnly = 'www/tools/lib/types.ts';
const paths = [packagePath, leafPath, toolsPath, sitePath, typeOnly];
const localArtifact = 'packages/router/src/.mimosa/ignored.ts';
const fixture = 'packages/router/src/__fixtures__/example.ts';
const declaration = 'packages/element/src/types.d.ts';
const testFile = 'tools/lib/package-graph.test.ts';

function fileSummary(lines: number[], branches: number[], functions: number[]) {
  return {
    lines: { covered: lines[0], total: lines[1] },
    branches: { covered: branches[0], total: branches[1] },
    functions: { covered: functions[0], total: functions[1] },
  };
}

const oneCovered = fileSummary([1, 1], [1, 1], [1, 1]);

function nativeReport() {
  return {
    total: oneCovered,
    [resolve(root, packagePath)]: fileSummary([3, 6], [2, 4], [1, 2]),
    [leafPath]: fileSummary([0, 5], [0, 2], [0, 1]),
    [toolsPath]: oneCovered,
    [sitePath]: oneCovered,
    [typeOnly]: fileSummary([0, 0], [0, 0], [0, 0]),
    [localArtifact]: oneCovered,
    [fixture]: oneCovered,
    [declaration]: oneCovered,
    [testFile]: oneCovered,
    'packages/element/src/untracked.ts': oneCovered,
  };
}

test('counts tracked native rows per scope, including authored generated-element runtime', () => {
  const inventory = trackedCoverageFiles(
    paths.concat(localArtifact, fixture, declaration, testFile),
  );
  const [packages, tools, siteTools] = summarizeCoverage(root, inventory, nativeReport());
  expect(packages).toEqual({
    scope: 'packages/*/src',
    fileCount: 2,
    counts: fileSummary([3, 11], [2, 6], [1, 3]),
    noCoveredLines: [leafPath],
  });
  expect(tools).toMatchObject({ scope: 'tools/lib', fileCount: 1, counts: oneCovered });
  expect(siteTools).toMatchObject({
    scope: 'www/tools/lib',
    fileCount: 2,
    counts: oneCovered,
    noCoveredLines: [],
  });
});

test('a tracked source missing from a native report refuses with its path', () => {
  const report = nativeReport();
  delete (report as Partial<typeof report>)[leafPath];
  expect(() => summarizeCoverage(root, trackedCoverageFiles(paths), report)).toThrow(
    `missing 1 tracked source file(s):\n${leafPath}`,
  );
});

test('an empty tracked scope refuses before starting coverage', () => {
  expect(() => trackedCoverageFiles(paths.filter((path) => !path.startsWith('www/')))).toThrow(
    'no tracked source files in www/tools/lib',
  );
});

test('a scope with zero native lines refuses even when all its files have rows', () => {
  const report = nativeReport();
  report[sitePath] = fileSummary([0, 0], [0, 0], [0, 0]);
  expect(() => summarizeCoverage(root, trackedCoverageFiles(paths), report)).toThrow(
    'no executable lines in www/tools/lib',
  );
});

test('ambiguous or impossible native coverage counters refuse', () => {
  const inventory = trackedCoverageFiles(paths);
  const report = nativeReport();
  expect(() =>
    summarizeCoverage(root, inventory, {
      ...report,
      [packagePath]: report[resolve(root, packagePath)],
    }),
  ).toThrow(`duplicate native summary row for ${packagePath}`);
  report[toolsPath] = fileSummary([2, 1], [0, 0], [0, 0]);
  expect(() => summarizeCoverage(root, inventory, report)).toThrow(
    `invalid native lines counts for ${toolsPath}`,
  );
  expect(() => summarizeCoverage(root, inventory, {})).toThrow('Vitest json-summary report');
});
