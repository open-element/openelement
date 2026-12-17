import {
  classifyTestExit,
  describeNativeCrash,
  runTestSuiteWithCrashRetry,
} from './check-coverage.ts';
import { assertRejectsIncludes } from '../../tests/lib/vitest-asserts.ts';
import { expect, test } from 'vitest';
import { summarizeCoverage, trackedCoverageFiles } from './check-coverage.ts';
import { resolve } from 'node:path';

function scriptedRunner(codes: number[]): {
  runner: () => Promise<{ code: number }>;
  calls: () => number;
} {
  let calls = 0;
  return {
    runner: () => {
      const code = codes[Math.min(calls, codes.length - 1)];
      calls++;
      return Promise.resolve({ code });
    },
    calls: () => calls,
  };
}

test('classifyTestExit separates real failures from native crashes (#1278)', () => {
  expect(classifyTestExit(0)).toEqual('ok');
  // vitest reports assertion failures as exit code 1; usage and spawn
  // errors stay below the 128 + signal floor. None of these may be retried.
  expect(classifyTestExit(1)).toEqual('test-failure');
  expect(classifyTestExit(2)).toEqual('test-failure');
  expect(classifyTestExit(127)).toEqual('test-failure');
  // Signal-terminated processes surface as 128 + signal number.
  expect(classifyTestExit(128)).toEqual('native-crash');
  expect(classifyTestExit(132)).toEqual('native-crash'); // SIGILL
  expect(classifyTestExit(134)).toEqual('native-crash'); // SIGABRT
  expect(classifyTestExit(139)).toEqual('native-crash'); // SIGSEGV
});

test('describeNativeCrash names known signals and stays explicit for unknown ones', () => {
  expect(describeNativeCrash(139)).toContain('SIGSEGV');
  expect(describeNativeCrash(139)).toContain('139');
  expect(describeNativeCrash(134)).toContain('SIGABRT');
  expect(describeNativeCrash(200)).toContain('signal 72');
  expect(describeNativeCrash(200)).toContain('200');
});

test('a crash without any assertion failure is retried and can recover', async () => {
  const { runner, calls } = scriptedRunner([139, 139, 0]);
  const crashes: number[] = [];

  const result = await runTestSuiteWithCrashRetry(runner, {
    maxAttempts: 3,
    onCrash: ({ attempt }) => crashes.push(attempt),
  });

  expect(result).toEqual({ crashes: 2 });
  expect(calls()).toEqual(3);
  // Every crash is reported loudly, in order, so flakes stay countable.
  expect(crashes).toEqual([1, 2]);
});

test('a real assertion failure fails immediately without any retry', async () => {
  const { runner, calls } = scriptedRunner([1, 0]);
  let crashes = 0;

  const error = await assertRejectsIncludes(
    () => runTestSuiteWithCrashRetry(runner, { maxAttempts: 3, onCrash: () => crashes++ }),
    Error,
  );

  expect(error.message).toContain('tests failed with code 1');
  expect(calls()).toEqual(1);
  expect(crashes).toEqual(0);
});

test('crash exhaustion fails loudly after the bounded attempt count', async () => {
  const { runner, calls } = scriptedRunner([139]);
  const crashes: Array<{ attempt: number; maxAttempts: number; code: number }> = [];

  const error = await assertRejectsIncludes(
    () =>
      runTestSuiteWithCrashRetry(runner, {
        maxAttempts: 3,
        onCrash: (event) => crashes.push(event),
      }),
    Error,
  );

  expect(calls()).toEqual(3);
  expect(error.message).toContain('crashed natively');
  expect(error.message).toContain('SIGSEGV');
  expect(error.message).toContain('3');
  expect(crashes).toEqual([
    { attempt: 1, maxAttempts: 3, code: 139 },
    { attempt: 2, maxAttempts: 3, code: 139 },
    { attempt: 3, maxAttempts: 3, code: 139 },
  ]);
});

test('different crash signals across attempts still count toward the same bound', async () => {
  const { runner, calls } = scriptedRunner([134, 139, 0]);

  const result = await runTestSuiteWithCrashRetry(runner, { maxAttempts: 3 });

  expect(result).toEqual({ crashes: 2 });
  expect(calls()).toEqual(3);
});

test('maxAttempts must be a positive integer', async () => {
  const { runner, calls } = scriptedRunner([0]);
  await assertRejectsIncludes(
    () => runTestSuiteWithCrashRetry(runner, { maxAttempts: 0 }),
    Error,
    'positive integer',
  );
  await assertRejectsIncludes(
    () => runTestSuiteWithCrashRetry(runner, { maxAttempts: 1.5 }),
    Error,
    'positive integer',
  );
  expect(calls()).toEqual(0);
});

const root = resolve('coverage-fixture');
const packagePath = 'packages/element/src/entry.ts';
const leafPath = 'packages/compiler/src/generated-leaf/entry.tsx';
const toolsPath = 'tools/lib/package-graph.ts';
const sitePath = 'www/lib/route-path.ts';
const typeOnly = 'www/lib/types.ts';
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
    scope: '{www/lib,oros/src/application}',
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
    'no tracked source files in {www/lib,oros/src/application}',
  );
});

test('a scope with zero native lines refuses even when all its files have rows', () => {
  const report = nativeReport();
  report[sitePath] = fileSummary([0, 0], [0, 0], [0, 0]);
  expect(() => summarizeCoverage(root, trackedCoverageFiles(paths), report)).toThrow(
    'no executable lines in {www/lib,oros/src/application}',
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
