/**
 * S6-06 guard: the root `test` task's vitest project axis is DERIVED from
 * `vitest.config.ts`.
 *
 * The root `package.json` `test` script used to hand-list the Node projects.
 * These tests exercise the derivation with the real config and with an added
 * Node project, and reject a hand-maintained list in package.json.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { openNodeTestProjects } from './vitest-node-projects.ts';
import { focusTests, vitestProjectArgs } from './run-root-tests.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

async function resolvedProjects(root: string): Promise<string[]> {
  const { vitest, projects } = await openNodeTestProjects(root);
  await vitest.close();
  return projects;
}

async function withConfig<T>(source: string, run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'oe-vitest-projects-'));
  try {
    await writeFile(join(root, 'vitest.config.ts'), source);
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('the root test axis is the resolved Node project set in config order', async () => {
  expect(await resolvedProjects(repoRoot)).toEqual([
    'element',
    'compiler',
    'router',
    'create',
    'ui',
    'oros',
    'www',
    'tools',
    'tests',
    'benchmarks',
  ]);
});

test('new Node projects resolve through Vitest without editing a second list', async () => {
  const config =
    "export default { test: { projects: [{ test: { name: 'alpha' } }, { test: { name: 'beta' } }] } }";
  expect(await withConfig(config, resolvedProjects)).toEqual(['alpha', 'beta']);
});

test.each([
  ['default only', "export default { test: { name: 'default' } }", /expected explicit, named Node/],
  [
    'empty list',
    'export default { test: { projects: [] } }',
    /No projects were found|expected explicit, named Node/i,
  ],
  [
    'duplicate names',
    "export default { test: { projects: [{ test: { name: 'alpha' } }, { test: { name: 'alpha' } }] } }",
    /unique|duplicate/,
  ],
  ['malformed config', 'export default { test: { projects: } }', /parse|syntax|expected/i],
])('the resolved Node axis refuses a %s', async (_label, config, failure) => {
  await expect(withConfig(config, resolvedProjects)).rejects.toThrow(failure);
});

test('a browser-only project axis refuses without starting a browser', async () => {
  const provider = fileURLToPath(import.meta.resolve('@vitest/browser-playwright'));
  const config = `
    import { playwright } from ${JSON.stringify(provider)};
    export default { test: { projects: [{ test: {
      name: 'browser',
      browser: { enabled: true, provider: playwright(), instances: [{ browser: 'chromium' }] },
    } }] } };
  `;
  await expect(withConfig(config, resolvedProjects)).rejects.toThrow(
    'expected explicit, named Node test projects',
  );
});

test('the spawned argv names one --project per derived project', () => {
  expect(vitestProjectArgs(['element', 'router'])).toEqual([
    'exec',
    'vitest',
    'run',
    '--project',
    'element',
    '--project',
    'router',
  ]);
  expect(() => vitestProjectArgs([])).toThrow('no vitest project to run');
});

test('the root test script runs the derivation, never a hand-written project list', async () => {
  const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const testScript = packageJson.scripts.test ?? '';
  expect(testScript.endsWith('node tools/repo/run-root-tests.ts')).toBe(true);
  expect(packageJson.scripts['test:focus']).toBe('node tools/repo/run-root-tests.ts --focus');
  expect(testScript).not.toMatch(/--project\s/u);
  // The site build stays the first half of the task.
  expect(testScript.startsWith('vp run --no-cache site:build && ')).toEqual(true);
});

test('focus requires every path to match an exact discovered Node test before execution', () => {
  const file = 'tools/repo/run-root-tests.test.ts';
  const other = 'packages/router/__tests__/router-browser.test.ts';
  const tests = [file, other, 'more/' + file].map((path) => ({
    moduleId: join(repoRoot, path),
    project: { name: 'node' },
  }));
  expect(focusTests(tests, [file, other, file])).toEqual(tests.slice(0, 2));
  const secondProject = { moduleId: join(repoRoot, file), project: { name: 'second' } };
  expect(focusTests([...tests, secondProject], [file])).toEqual([tests[0], secondProject]);
  expect(() => focusTests(tests, [])).toThrow('at least one');
  for (const invalid of ['--update', 'run-root-tests.test.ts', 'ghost.test.ts', '../' + file]) {
    expect(() => focusTests(tests, [file, invalid])).toThrow(invalid);
  }
  const site = { moduleId: join(repoRoot, 'www/build.test.ts'), project: { name: 'www' } };
  expect(() => focusTests([...tests, site], [file, 'www/build.test.ts'])).toThrow('site:build');
});
