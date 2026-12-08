/**
 * Drift guard for the fixture typecheck inventory (#1615).
 *
 * The scanner's pure logic is pinned on synthetic trees; the live-tree test
 * is the drift guard the issue asks for: a new application-shaped fixture
 * without a standing `typecheck` task fails here (CI runs the tools project),
 * a fixture that loses coverage fails, and a waiver that no longer matches
 * the tree fails.
 */

import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  COVERAGE_WAIVERS,
  isApplicationShaped,
  scanFixtureTypecheckCoverage,
  type DirentShape,
} from './check-fixture-typecheck-coverage.ts';

describe('application-shape detection', () => {
  const file = (name: string): DirentShape => ({
    name,
    isFile: () => true,
    isDirectory: () => false,
  });
  const dir = (name: string): DirentShape => ({
    name,
    isFile: () => false,
    isDirectory: () => true,
  });

  test('an app/, server/ or e2e/ directory marks the fixture application-shaped', () => {
    expect(isApplicationShaped([dir('app'), file('package.json')])).toBe(true);
    expect(isApplicationShaped([dir('server'), file('proof.ts')])).toBe(true);
    expect(isApplicationShaped([dir('e2e'), file('package.json')])).toBe(true);
  });

  test('top-level TypeScript drivers mark a driver-only fixture', () => {
    expect(isApplicationShaped([file('qualify.ts'), file('package.json')])).toBe(true);
    expect(isApplicationShaped([file('proof.ts')])).toBe(true);
  });

  test('a lockfile-only or config-only fixture is not application-shaped', () => {
    expect(isApplicationShaped([file('package-lock.json'), file('package.json')])).toBe(false);
    expect(isApplicationShaped([file('README.md'), file('package.json')])).toBe(false);
    expect(isApplicationShaped([file('tsconfig.json')])).toBe(false);
    expect(isApplicationShaped([dir('dist'), dir('node_modules')])).toBe(false);
  });
});

describe('coverage scanner on synthetic trees', () => {
  let root = '';

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'oe-typecheck-coverage-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function scaffold(fixture: string, files: string[]): Promise<void> {
    for (const file of files) {
      const path = join(root, 'tests/fixtures', fixture, file);
      await mkdir(join(path, '..'), { recursive: true });
      if (file === 'package.json') {
        await writeFile(path, JSON.stringify({ name: fixture, private: true }));
      } else {
        await writeFile(path, '// fixture source\n');
      }
    }
  }

  test('a fixture app without coverage is uncovered; with the task and tsconfig it is covered', async () => {
    await scaffold('probe-a', ['app/routes/page.tsx', 'package.json']);
    await scaffold('probe-b', ['app/routes/page.tsx', 'package.json', 'tsconfig.json']);
    await writeFile(
      join(root, 'tests/fixtures/probe-b/package.json'),
      JSON.stringify({ scripts: { typecheck: 'tsc --noEmit -p tsconfig.json' } }),
    );
    const report = await scanFixtureTypecheckCoverage(root);
    expect(report.uncovered).toContain('probe-a');
    expect(report.covered).toContain('probe-b');
  });

  test('an e2e payload package without coverage is uncovered', async () => {
    await mkdir(join(root, 'tests/e2e/smoke-payload'), { recursive: true });
    await writeFile(
      join(root, 'tests/e2e/smoke-payload/smoke.spec.ts'),
      'import { test } from "@playwright/test";\n',
    );
    await writeFile(
      join(root, 'tests/e2e/smoke-payload/package.json'),
      JSON.stringify({ name: 'smoke-payload', private: true }),
    );
    const report = await scanFixtureTypecheckCoverage(root);
    expect(report.uncovered).toContain('smoke-payload');
  });
});

/**
 * The guard executes the DECLARED standing task, not a copy of today's command
 * line: argv is derived from `scripts.typecheck`, so a future flag or
 * tsconfig-path change in the script moves the spawned command with it.
 */
function standingTypecheckArgv(name: string, command: string, tsc: string): string[] {
  const [bin, ...args] = command.trim().split(/\s+/u);
  if (bin !== 'tsc' || args.length === 0) {
    throw new Error(
      `${name}: scripts.typecheck is "${command}"; this guard only executes plain ` +
        '"tsc <flags>" declarations. Extend the guard instead of letting the declared ' +
        'task go unexecuted.',
    );
  }
  return [tsc, ...args];
}

describe('standing typecheck executor fidelity', () => {
  test('the spawned argv follows the declared task (changed flags included)', () => {
    expect(standingTypecheckArgv('probe', 'tsc --noEmit -p tsconfig.json', '/tsc')).toEqual([
      '/tsc',
      '--noEmit',
      '-p',
      'tsconfig.json',
    ]);
    // The drift this test exists for: a tsconfig rename in the script must be
    // the argv that runs, never silently the old hard-coded one.
    expect(standingTypecheckArgv('probe', 'tsc --noEmit -p tsconfig.build.json', '/tsc')).toContain(
      'tsconfig.build.json',
    );
  });

  test('a declaration the guard cannot execute fails closed', () => {
    expect(() => standingTypecheckArgv('probe', 'pnpm exec tsc --noEmit', '/tsc')).toThrow(
      /only executes plain "tsc <flags>" declarations/u,
    );
  });
});

describe('live-tree drift guard', () => {
  /** Every application-shaped surface that must keep its standing task. */
  const EXPECTED_COVERED = [
    'router-native-framework',
    'router-nitro',
    'router-request-time',
    'router-static-only',
    'router-ui-dogfood',
    'site-light-probe',
    'starter-smoke',
    'third-party-web-components',
    'web-component-interop',
  ];

  test('every inventoried application-shaped surface carries a typecheck task', async () => {
    const repoRoot = join(import.meta.dirname!, '..', '..');
    const report = await scanFixtureTypecheckCoverage(repoRoot);
    expect(
      report.uncovered,
      'new application-shaped fixtures need a typecheck task (or a reasoned waiver)',
    ).toEqual([]);
    expect(report.staleWaivers, 'coverage waivers must match the tree').toEqual([]);
    for (const expected of EXPECTED_COVERED) {
      expect(report.covered).toContain(expected);
    }
  });

  test('every recorded waiver names a live carve-out reason', () => {
    for (const [name, waiver] of Object.entries(COVERAGE_WAIVERS)) {
      expect(waiver.directory, `${name} waiver names a directory`).toBeTruthy();
      expect(waiver.reason.length, `${name} waiver carries a reason`).toBeGreaterThan(20);
    }
  });

  /**
   * The inventory check above reads PRESENCE only. A fixture excluded from the
   * pnpm workspace (`!`-entries in `pnpm-workspace.yaml`) has no package task
   * dispatcher — no `vp run --filter` can reach it — so its standing
   * `typecheck` script is the only statement that the tree compiles, and until
   * this test nothing executed it: abi-package's task was red (ES2024
   * `Promise.withResolvers` typed against an ES2023 lib) while every gate
   * stayed green. This live-tree test runs the standing task for every
   * workspace-EXCLUDED fixture, so the declaration cannot drift away from the
   * sources again.
   *
   * Membership is derived from the `pnpm-lock.yaml` importer entries (excluded
   * fixtures have none), never from a second hand-written list.
   */
  test('workspace-excluded fixtures keep their standing typecheck compiling', async () => {
    const repoRoot = join(import.meta.dirname!, '..', '..');
    const fixtureRoot = join(repoRoot, 'tests/fixtures');
    const lockfile = await readFile(join(repoRoot, 'pnpm-lock.yaml'), 'utf8');
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    const excluded: Array<{ name: string; command: string }> = [];
    for (const entry of await readdir(fixtureRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      let manifest: { scripts?: Record<string, string> };
      try {
        manifest = JSON.parse(
          await readFile(join(fixtureRoot, entry.name, 'package.json'), 'utf8'),
        ) as { scripts?: Record<string, string> };
      } catch {
        continue;
      }
      const command = manifest.scripts?.typecheck;
      if (command === undefined) continue;
      if (new RegExp(`^  tests/fixtures/${entry.name}:`, 'mu').test(lockfile)) continue;
      excluded.push({ name: entry.name, command });
    }
    // Fail closed on an empty set: a lockfile shape change must not turn the
    // only executor of these tasks into a silent no-op.
    expect(
      excluded.map(({ name }) => name),
      'the pnpm-lock importer parse found no workspace-excluded fixture',
    ).toContain('abi-package');
    for (const { name, command } of excluded) {
      const result = spawnSync(process.execPath, standingTypecheckArgv(name, command, tsc), {
        cwd: join(fixtureRoot, name),
        encoding: 'utf8',
        timeout: 120_000,
      });
      expect(
        result.status,
        `${name}: workspace-excluded fixture typecheck failed\n${result.stdout}${result.stderr}`,
      ).toBe(0);
    }
  });
});
