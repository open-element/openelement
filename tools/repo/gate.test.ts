import { existsSync, globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { parseGateStep, runGate, GATE_DESCRIPTORS, resolveGateArgv } from './gate.ts';

test('gate: green steps all pass with per-step results', async () => {
  const seen: string[] = [];
  const lines: string[] = [];
  const { ok, results } = await runGate(
    ['a', 'b'],
    (task) => {
      seen.push(task);
      return Promise.resolve(0);
    },
    (line) => lines.push(line),
  );
  expect(ok).toBeTruthy();
  expect(seen).toEqual(['a', 'b']);
  expect(results.map((result) => result.name)).toEqual(['a', 'b']);
  expect(lines.some((line) => line.startsWith('PASS a'))).toBeTruthy();
  expect(lines.some((line) => line.includes('gate ok: 2 step(s)'))).toBeTruthy();
});

test('gate: first failure stops the gate fail-closed', async () => {
  const seen: string[] = [];
  const { ok, results } = await runGate(
    ['a', 'failing', 'never'],
    (task) => {
      seen.push(task);
      return Promise.resolve(task === 'failing' ? 3 : 0);
    },
    () => undefined,
  );
  expect(ok).toBeFalsy();
  expect(seen).toEqual(['a', 'failing']);
  expect(results).toHaveLength(2);
});

test('gate: parseGateStep accepts root and package-qualified tasks', () => {
  expect(parseGateStep('typecheck')).toEqual({ pkg: null, task: 'typecheck' });
  expect(parseGateStep('@openelement/www#build')).toEqual({
    pkg: '@openelement/www',
    task: 'build',
  });
  expect(parseGateStep('tools/repo/check-examples.ts')).toEqual({
    pkg: null,
    task: 'tools/repo/check-examples.ts',
  });
});

test('gate: parseGateStep rejects escapes, shell composition and path selectors', () => {
  for (const step of [
    '',
    '#build',
    '../evil#build',
    'tools/repo/../release/publish-npm.ts',
    'tools/repo/check-seams.ts --write',
    'tools/repo/check-seams.ts && echo x',
    'apps/../evil#build',
    '/abs#build',
    'tools/repo#generate:all',
    'www/build#task',
    'www#build && rm -rf /',
    'a b#c',
  ]) {
    expect(() => parseGateStep(step), step).toThrow();
  }
});

const repoRoot = resolve(import.meta.dirname, '../..');
function scriptsAt(path: string): Record<string, string> {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')).scripts;
}

/** Package scripts for every workspace member the gate can dispatch to. */
function workspaceTasks(): Map<string, Record<string, string>> {
  const packages = new Map<string, Record<string, string>>([
    ['root', scriptsAt('../../package.json')],
  ]);
  const manifests = globSync(
    [
      'packages/*/package.json',
      'tools/*/package.json',
      'www/package.json',
      'oros/package.json',
      'tests/e2e/*/package.json',
      'tests/fixtures/*/package.json',
      'examples/*/package.json',
    ],
    { cwd: repoRoot },
  );
  for (const file of manifests) {
    const manifest = JSON.parse(readFileSync(resolve(repoRoot, file), 'utf8')) as {
      name?: string;
      scripts?: Record<string, string>;
    };
    if (manifest.name) packages.set(manifest.name, manifest.scripts ?? {});
  }
  return packages;
}

test('gate commands resolve to existing files and package tasks', () => {
  const packages = workspaceTasks();
  for (const [pkg, scripts] of packages) {
    for (const command of Object.values(scripts)) {
      if (!/^node (?:\S+\/)?gate\.ts /.test(command)) continue;
      const steps = resolveGateArgv(command.split(/\s+/).slice(2));
      expect(steps, `${pkg}: ${command}`).toBeDefined();
      for (const step of steps ?? []) {
        const { pkg: stepPkg, task } = parseGateStep(step);
        if (task.startsWith('tools/')) {
          expect(existsSync(new URL(task.split(' ')[0]!, new URL('../..', import.meta.url)))).toBe(
            true,
          );
        } else {
          expect(packages.get(stepPkg ?? 'root')?.[task], step).toBeTruthy();
        }
      }
    }
  }
});

test('gate descriptors reference existing tools and unique steps', () => {
  const packages = workspaceTasks();
  for (const [name, plan] of Object.entries(GATE_DESCRIPTORS)) {
    const steps = Object.values(plan).flat();
    expect(new Set(steps).size, name).toBe(steps.length);
    for (const step of steps) {
      const { pkg, task } = parseGateStep(step);
      if (task.startsWith('tools/')) {
        expect(existsSync(new URL(task.split(' ')[0]!, new URL('../..', import.meta.url)))).toBe(
          true,
        );
      } else {
        expect(packages.get(pkg ?? 'root')?.[task], step).toBeTruthy();
      }
    }
  }
});

test('a gate argv resolves descriptor and phase forms', () => {
  expect(resolveGateArgv(['--descriptor', 'source'])).toEqual(
    Object.values(GATE_DESCRIPTORS.source!).flat(),
  );
  expect(resolveGateArgv(['--descriptor', 'source', '--phase', 'snapshot'])).toEqual([
    'tools/repo/check-public-interface-snapshot.ts',
  ]);
  expect(resolveGateArgv(['fmt:check', 'lint'])).toEqual(['fmt:check', 'lint']);
  expect(resolveGateArgv(['--descriptor', 'release', '--print'])).toEqual(
    resolveGateArgv(['--descriptor', 'release']),
  );
  expect(resolveGateArgv(['--descriptor', 'nope'])).toBeUndefined();
  expect(resolveGateArgv(['--descriptor', 'source', '--phase', 'nope'])).toBeUndefined();
});

test('generate:all runs the workspace generators and releases catalog', () => {
  const generate = [...workspaceTasks()]
    .filter(([name]) => name !== 'root')
    .flatMap(([name, tasks]) =>
      Object.keys(tasks)
        .filter((task) => task.startsWith('generate:'))
        .map((task) => name + '#' + task),
    );
  const command = scriptsAt('../../package.json')['generate:all']!;
  const steps = resolveGateArgv(command.split(/\s+/).slice(2))!;
  expect(steps.indexOf('@openelement/ui#generate:ui-manifest')).toBeLessThan(
    steps.indexOf('@openelement/ui#generate:ui-cem'),
  );
  expect(steps.toSorted()).toEqual(
    [...generate, 'tools/release/generate-releases-catalog.ts'].sort(),
  );
});

test('the root verify descriptor covers tracked checks before source checks', () => {
  const tracked = ['@openelement/ui#ui-manifest:check', '@openelement/ui#ui-cem:check'];
  expect(resolveGateArgv(['--descriptor', 'verify'])!.slice(0, 4)).toEqual([
    'check',
    ...tracked,
    'test',
  ]);
  expect(
    readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
  ).toContain('tools/repo/gate.ts --descriptor verify');
});

test('release gate and root check run the release consistency check', () => {
  expect(resolveGateArgv(['--descriptor', 'release'])).toContain(
    'tools/repo/check-release-consistency.ts',
  );
  expect(scriptsAt('../../package.json').check).toContain(
    'tools/repo/check-release-consistency.ts',
  );
});

test('release gate has no retired generated-surfaces phase', () => {
  expect(
    resolveGateArgv(['--descriptor', 'release', '--phase', 'generated-surfaces']),
  ).toBeUndefined();
  expect(resolveGateArgv(['--descriptor', 'release'])).not.toContain(
    '@openelement/www#check:content-data',
  );
});

test('the derived releases catalog is generated and checked by the release consistency guard', () => {
  const scripts = scriptsAt('../../package.json');
  expect(scripts['generate:all']).toContain('tools/release/generate-releases-catalog.ts');
  expect(scripts.check).toContain('tools/repo/check-release-consistency.ts');
  expect(resolveGateArgv(['--descriptor', 'release'])).toContain(
    'tools/repo/check-release-consistency.ts',
  );
});

test('packed gate descriptors stage one producer before the artifact check and consumers', () => {
  for (const [name, producer] of [
    ['packed', '@openelement/tools-release#pack:dry-run'],
    ['packed-publish-dry-run', '@openelement/tools-release#publish:npm:dry-run'],
  ] as const) {
    const steps = resolveGateArgv(['--descriptor', name])!;
    expect(steps[0]).toBe(producer);
    expect(steps[1]).toBe('tools/release/check-package-artifacts.ts --prepacked');
    expect(steps.indexOf('@openelement/e2e-starter-smoke#gate')).toBeGreaterThan(1);
    expect(
      steps.indexOf('@openelement/fixture-third-party-web-components#smoke:packed'),
    ).toBeGreaterThan(1);
  }
});
