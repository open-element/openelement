/**
 * S6-06 guard: the root `test` task's vitest project axis is DERIVED from
 * `vitest.config.ts`.
 *
 * The root `package.json` `test` script used to hand-list the ten node
 * projects — the third copy of the axis (the coverage gate's
 * `COVERAGE_PROJECTS` is the second, guarded by its own drift test) and the
 * only unguarded one. These tests run the derivation against the real config
 * and against configs with a newly added node project, and they refuse the
 * package.json wiring if the hand-list returns.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { VITEST_CONFIG_PATH } from './check-coverage.ts';
import { rootTestProjects, vitestProjectArgs } from './run-root-tests.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

async function realConfig(): Promise<string> {
  return await readFile(join(repoRoot, VITEST_CONFIG_PATH), 'utf8');
}

test('the root test axis is the config node-project set in config order', async () => {
  const projects = rootTestProjects(await realConfig());
  expect(projects).toEqual([
    'element',
    'compiler',
    'router',
    'create',
    'ui',
    'saas',
    'www',
    'tools',
    'tests',
    'benchmarks',
  ]);
  // The browser project is gated by its own package task, never by this axis.
  expect(projects).not.toContain('element-browser');
  expect(new Set(projects).size).toEqual(projects.length);
});

test('a node project added to the config appears without editing a second list', () => {
  const config = [
    'export default defineConfig({',
    '  test: {',
    '    projects: [',
    "      { test: { name: 'alpha', include: ['a/**'] } },",
    "      { test: { name: 'beta', include: ['b/**'] } },",
    "      { test: { name: 'browser', browser: { enabled: true } } },",
    '    ],',
    '  },',
    '});',
  ].join('\n');
  expect(rootTestProjects(config)).toEqual(['alpha', 'beta']);
});

test('an unparseable, empty-node or duplicate axis fails closed', () => {
  expect(() => rootTestProjects('export default {}')).toThrow('silently empty root test axis');
  const browserOnly = [
    '  projects: [',
    "    { test: { name: 'browser', browser: {",
    '      enabled: true,',
    '    } } },',
    '  ],',
  ].join('\n');
  expect(() => rootTestProjects(browserOnly)).toThrow('silently empty root test axis');
  const duplicate = [
    '  projects: [',
    "    { test: { name: 'alpha', include: ['a/**'] } },",
    "    { test: { name: 'alpha', include: ['b/**'] } },",
    '  ],',
  ].join('\n');
  expect(() => rootTestProjects(duplicate)).toThrow('duplicate vitest project name(s): alpha');
});

test('the spawned argv names one --project per derived project', () => {
  expect(vitestProjectArgs(['element', 'saas'])).toEqual([
    'exec',
    'vitest',
    'run',
    '--project',
    'element',
    '--project',
    'saas',
  ]);
  expect(() => vitestProjectArgs([])).toThrow('no vitest project to run');
});

test('the root test script runs the derivation, never a hand-written project list', async () => {
  const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const testScript = packageJson.scripts.test ?? '';
  expect(testScript).toContain('node tools/repo/run-root-tests.ts');
  expect(testScript).not.toMatch(/--project\s/u);
  // The site build stays the first half of the task.
  expect(testScript.startsWith('vp run --no-cache site:build && ')).toEqual(true);
});
