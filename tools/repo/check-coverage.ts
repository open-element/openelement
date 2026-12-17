#!/usr/bin/env node
import process from 'node:process';
import { openNodeTestProjects, vitestProjectArgs } from './run-root-tests.ts';
import { spawnCommand } from '../lib/node-command.ts';
import { gitTrackedPaths } from './check-seams-evidence.ts';
import { emitSummary, reportPathArg } from './checker-io.ts';
import { join, posix, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

const COVERAGE_SCOPES = ['packages/*/src', 'tools/lib', '{www/lib,oros/src/application}'] as const;
const COVERAGE_INCLUDES = COVERAGE_SCOPES.map((scope) => `${scope}/**/*.{ts,tsx}`);
const COVERAGE_EXCLUDES = [
  '**/{.mimosa,node_modules,vendor,dist,__tests__,__fixtures__,fixtures}/**',
  '**/.coverage*/**',
  '**/*.{test,spec}.{ts,tsx}',
  '**/*.d.ts',
] as const;
const COVERAGE_METRICS = ['lines', 'branches', 'functions'] as const;

type Metric = (typeof COVERAGE_METRICS)[number];
type Count = { covered: number; total: number };

export function trackedCoverageFiles(paths: Iterable<string>) {
  const sourcePaths = [...new Set(paths)]
    .filter((path) => !COVERAGE_EXCLUDES.some((pattern) => posix.matchesGlob(path, pattern)))
    .sort();
  const groups = COVERAGE_SCOPES.map((scope, index) => ({
    scope,
    paths: sourcePaths.filter((path) => posix.matchesGlob(path, COVERAGE_INCLUDES[index]!)),
  }));
  for (const { scope, paths } of groups) {
    if (!paths.length) throw new Error(`coverage: no tracked source files in ${scope}`);
  }
  return groups;
}

function readCount(row: unknown, metric: Metric, path: string): Count {
  const value = row && typeof row === 'object' ? (row as Record<string, unknown>)[metric] : null;
  if (value && typeof value === 'object') {
    const { covered, total } = value as Count;
    if (
      Number.isSafeInteger(covered) &&
      Number.isSafeInteger(total) &&
      covered >= 0 &&
      total >= covered
    ) {
      return { covered, total };
    }
  }
  throw new Error(`coverage: invalid native ${metric} counts for ${path}`);
}

/** Sum Vitest's native per-file counts over the tracked source inventory. */
export function summarizeCoverage(
  root: string,
  groups: ReturnType<typeof trackedCoverageFiles>,
  report: unknown,
) {
  if (!report || typeof report !== 'object' || !Object.hasOwn(report, 'total')) {
    throw new Error('coverage: expected the Vitest json-summary report');
  }
  const tracked = new Set(groups.flatMap(({ paths }) => paths));
  const rows = new Map<string, unknown>();
  for (const [filename, row] of Object.entries(report)) {
    if (filename === 'total') continue;
    const path = relative(root, resolve(root, filename)).split(sep).join('/');
    if (!tracked.has(path)) continue;
    if (rows.has(path)) throw new Error(`coverage: duplicate native summary row for ${path}`);
    rows.set(path, row);
  }
  const missing = [...tracked].filter((path) => !rows.has(path));
  if (missing.length) {
    throw new Error(
      `coverage: native summary is missing ${missing.length} tracked source file(s):\n${missing.join('\n')}`,
    );
  }

  return groups.map(({ scope, paths }) => {
    const counts: Record<Metric, Count> = {
      lines: { covered: 0, total: 0 },
      branches: { covered: 0, total: 0 },
      functions: { covered: 0, total: 0 },
    };
    const noCoveredLines: string[] = [];
    for (const path of paths) {
      for (const metric of COVERAGE_METRICS) {
        const { covered, total } = readCount(rows.get(path), metric, path);
        counts[metric].covered += covered;
        counts[metric].total += total;
        if (metric === 'lines' && total > 0 && covered === 0) noCoveredLines.push(path);
      }
    }
    if (!counts.lines.total) throw new Error(`coverage: no executable lines in ${scope}`);
    return { scope, fileCount: paths.length, counts, noCoveredLines };
  });
}

/**
 * Run repository tests and enforce thresholds on Vitest’s native V8 coverage counts.
 *
 * Form: structural derived guard (permanent — no retirement condition). The
 * thresholds are the gate's own contract and the coverage data is derived
 * from the test run; there is no temporary mechanism to retire.
 */

function getNumberArg(flag: string, fallback: number): number {
  const args = process.argv.slice(2);
  const index = args.indexOf(flag);
  const value = Number(index >= 0 ? args[index + 1] : fallback);
  if (!Number.isFinite(value)) throw new Error(`${flag} must be a number`);
  return value;
}

// Issue #1278: the coverage subprocess repeatedly died by
// native crash (observed exit 139 = SIGSEGV, rolldown/workerd class) with no
// test assertion failure. Signal-terminated processes surface as exit code
// 128 + signal number; only those are retryable. Any exit code below the
// floor — including 1, the test assertion-failure code — is a real failure
// and must fail the gate immediately, never retried. The retry harness stays
// on the vitest runner: a runner-level crash remains distinguishable from a
// test failure by the same exit-code class.
const NATIVE_CRASH_FLOOR = 128;

const SIGNAL_NAMES: Record<number, string> = {
  4: 'SIGILL',
  5: 'SIGTRAP',
  6: 'SIGABRT',
  7: 'SIGBUS',
  8: 'SIGFPE',
  11: 'SIGSEGV',
};

type TestExitKind = 'ok' | 'test-failure' | 'native-crash';

export function classifyTestExit(code: number): TestExitKind {
  if (code === 0) return 'ok';
  return code >= NATIVE_CRASH_FLOOR ? 'native-crash' : 'test-failure';
}

export function describeNativeCrash(code: number): string {
  const signal = code - NATIVE_CRASH_FLOOR;
  const name = SIGNAL_NAMES[signal];
  return name ? `signal ${name} (exit code ${code})` : `signal ${signal} (exit code ${code})`;
}

interface CrashRetryEvent {
  attempt: number;
  maxAttempts: number;
  code: number;
}

// Runs the coverage test suite with a bounded, fail-loud native-crash retry:
// every crash is reported through onCrash, real test failures abort without
// retry, and exhausting maxAttempts on crashes alone throws. Returns the
// number of crashes observed so the caller can keep recovered flakes visible.
export async function runTestSuiteWithCrashRetry(
  runner: () => Promise<{ code: number }>,
  options: { maxAttempts: number; onCrash?: (event: CrashRetryEvent) => void },
): Promise<{ crashes: number }> {
  const { maxAttempts, onCrash } = options;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer');
  }
  let crashes = 0;
  for (let attempt = 1; ; attempt++) {
    const { code } = await runner();
    const kind = classifyTestExit(code);
    if (kind === 'ok') return { crashes };
    if (kind === 'test-failure') throw new Error(`tests failed with code ${code}`);
    crashes++;
    onCrash?.({ attempt, maxAttempts, code });
    if (attempt >= maxAttempts) {
      throw new Error(
        `coverage test run crashed natively (${describeNativeCrash(code)}) on all ` +
          `${maxAttempts} attempts; refusing to pass the gate on repeated native ` +
          'crashes (#1278)',
      );
    }
  }
}

async function runCoverage(root: string, crashRetries: number): Promise<unknown> {
  const { vitest, projects } = await openNodeTestProjects(root);
  await vitest.close();
  const projectArgs = vitestProjectArgs(projects);
  const includeArgs = COVERAGE_INCLUDES.map((pattern) => `--coverage.include=${pattern}`);
  const excludeArgs = COVERAGE_EXCLUDES.map((pattern) => `--coverage.exclude=${pattern}`);
  const coverageDir = await mkdtemp(join(tmpdir(), 'oe-coverage-'));
  try {
    const { crashes } = await runTestSuiteWithCrashRetry(
      async () => {
        // A crashed attempt can leave partial coverage profiles behind; each
        // attempt starts from a clean dir.
        await rm(coverageDir, { recursive: true }).catch(() => undefined);
        return await spawnCommand('pnpm', {
          args: [
            ...projectArgs,
            '--coverage',
            '--coverage.provider=v8',
            '--coverage.reporter=json-summary',
            `--coverage.reportsDirectory=${coverageDir}`,
            ...includeArgs,
            ...excludeArgs,
          ],
          cwd: root,
          stdout: 'inherit',
          stderr: 'inherit',
        });
      },
      {
        maxAttempts: crashRetries + 1,
        onCrash: ({ attempt, maxAttempts, code }) => {
          console.error(
            `\n[check-coverage] NATIVE CRASH: the coverage run terminated by ${describeNativeCrash(
              code,
            )} ` +
              `on attempt ${attempt}/${maxAttempts} with no test assertion failure (#1278). ` +
              (attempt < maxAttempts ? 'Retrying.' : 'No attempts left.'),
          );
        },
      },
    );
    if (crashes > 0) {
      console.error(
        `\n[check-coverage] WARNING: coverage run recovered after ${crashes} native ` +
          `crash(es) (#1278). The gate passed, but the flake stays visible — count ` +
          'these lines in CI logs when trending the crash rate.',
      );
    }

    return JSON.parse(await readFile(join(coverageDir, 'coverage-summary.json'), 'utf8'));
  } finally {
    await rm(coverageDir, { recursive: true }).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const crashRetries = getNumberArg('--crash-retries', 2);
  const reportPath = reportPathArg(process.argv.slice(2));
  const root = process.cwd();
  const tracked = gitTrackedPaths(root);
  if (!tracked) throw new Error('coverage: cannot read tracked source files');
  const groups = trackedCoverageFiles(tracked);
  const thresholds = {
    'packages/*/src': {
      lines: getNumberArg('--threshold', 81),
      branches: getNumberArg('--branch-threshold', 74),
      functions: getNumberArg('--function-threshold', 81),
    },
    'tools/lib': {
      lines: getNumberArg('--tools-threshold', 77),
      branches: getNumberArg('--tools-branch-threshold', 61),
      functions: getNumberArg('--tools-function-threshold', 74),
    },
    '{www/lib,oros/src/application}': {
      lines: getNumberArg('--site-tools-threshold', 59),
      branches: getNumberArg('--site-tools-branch-threshold', 69),
      functions: getNumberArg('--site-tools-function-threshold', 59),
    },
  };

  const results = summarizeCoverage(root, groups, await runCoverage(root, crashRetries));
  const failures: string[] = [];
  const reportLines: string[] = [];
  const scopeResults: string[] = [];
  for (const { scope, fileCount, counts, noCoveredLines } of results) {
    if (reportLines.length > 0) reportLines.push('');
    reportLines.push(
      `Coverage scope: ${scope}`,
      `Denominator: ${fileCount} tracked source files (${noCoveredLines.length} with no covered lines).`,
    );
    for (const path of noCoveredLines) reportLines.push(`  no covered lines: ${path}`);
    const measured: string[] = [];
    for (const name of COVERAGE_METRICS) {
      const { covered, total } = counts[name];
      const threshold = thresholds[scope][name];
      const percentage = total ? (covered / total) * 100 : 0;
      const percent = `${percentage.toFixed(2)}%`;
      reportLines.push(`${name}: ${covered}/${total} ${percent} (minimum ${threshold}%)`);
      measured.push(`${name} ${percent}`);
      if (percentage < threshold) {
        failures.push(`${scope} ${name} ${percent} < minimum ${threshold}%`);
      }
    }
    scopeResults.push(`${scope} ${measured.join(', ')}`);
  }

  if (reportPath !== undefined) {
    await writeFile(reportPath, `${reportLines.join('\n')}\n`, 'utf8');
  }
  if (failures.length) throw new Error(`coverage threshold failed: ${failures.join(', ')}`);
  emitSummary(
    `coverage: gate passed — ${scopeResults.join('; ')} ` +
      '(per-scope denominators and floors in the --report artifact).',
  );
}

if (import.meta.main) await main();
