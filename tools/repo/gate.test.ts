import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { openNodeTestProjects } from './run-root-tests.ts';
import process from 'node:process';
import {
  parseGateStep,
  runGate,
  GATE_DESCRIPTORS,
  remainingReleaseSteps,
  resolveGateArgv,
} from './gate.ts';
import { expect, test } from 'vitest';
import { runProcess } from '../release/consumer-packaged-process.ts';
import { resolve } from 'node:path';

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
  expect(results.map((r) => r.name)).toEqual(['a', 'b']);
  expect(results.every((r) => r.ok)).toBeTruthy();
  expect(lines.some((l) => l.startsWith('PASS a'))).toBeTruthy();
  expect(lines.some((l) => l.startsWith('PASS b'))).toBeTruthy();
  expect(lines.some((l) => l.includes('gate ok: 2 step(s)'))).toBeTruthy();
});

test('gate: first failure stops the gate fail-closed', async () => {
  const seen: string[] = [];
  const lines: string[] = [];
  const { ok, results } = await runGate(
    ['a', 'failing', 'never'],
    (task) => {
      seen.push(task);
      return Promise.resolve(task === 'failing' ? 3 : 0);
    },
    (line) => lines.push(line),
  );
  expect(!ok).toBeTruthy();
  expect(seen).toEqual(['a', 'failing']);
  expect(results.length).toEqual(2);
  expect(lines.some((l) => l.startsWith('FAIL failing'))).toBeTruthy();
  expect(lines.some((l) => l.includes('gate stopped'))).toBeTruthy();
});

test('gate: parseGateStep accepts a root task', () => {
  const { pkg, task } = parseGateStep('typecheck');
  expect(pkg).toEqual(null);
  expect(task).toEqual('typecheck');
});

test('gate: parseGateStep accepts a package-qualified step', () => {
  const { pkg, task } = parseGateStep('@openelement/www#build');
  expect(pkg).toEqual('@openelement/www');
  expect(task).toEqual('build');
  const unscoped = parseGateStep('fixture#build');
  expect(unscoped.pkg).toEqual('fixture');
  expect(unscoped.task).toEqual('build');
});

test('gate: parseGateStep rejects escapes, shell composition, and path selectors', () => {
  const bad = [
    '',
    '#build',
    'www#',
    '../evil#build',
    'tools/repo/../release/pack.ts',
    'tools/repo/check-seams.ts --write',
    'tools/repo/check-seams.ts && echo x',
    'apps/../evil#build',
    '/abs#build',
    // The dir#task path form silently no-ops under vp run: it is a parse
    // error, never a dispatchable step.
    'tools/repo#generate:all',
    'www/build#task',
    'www#build && rm -rf /',
    'www#build;evil',
    'a b#c',
    'www#',
  ];
  for (const step of bad) {
    let threw = false;
    try {
      parseGateStep(step);
    } catch {
      threw = true;
    }
    expect(threw, `expected parseGateStep to reject '${step}'`).toBeTruthy();
  }
});

/**
 * Verify the gate launcher completes with stdin closed. The full packed
 * consumer proof runs in candidate evidence, not in this unit suite.
 */

const repoRoot = resolve(import.meta.dirname, '../..');

test(
  'permissions: the gate task entry completes with stdin closed (no prompt hang)',
  { timeout: 180_000 },
  async () => {
    // The real launcher chain against the fastest read-only gate step
    // (root fmt:check through vp): the gate itself runs with stdin closed —
    // the condition that used to surface a permission prompt as a hang.
    const run = await runProcess(process.execPath, ['tools/repo/gate.ts', 'fmt:check'], repoRoot, {
      timeoutMs: 150_000,
    });
    expect(
      run.success,
      `gate fmt:check must pass with stdin closed:\n${run.output.slice(-4000)}`,
    ).toBeTruthy();
    expect(run.output, 'the timed-out marker means the chain hung on input').not.toContain(
      'Timed out after',
    );
  },
);

test('gate commands resolve to existing files and package tasks', async () => {
  const { readWorkspaces } = await import('./workspace-tasks.ts');
  const root = new URL('../..', import.meta.url);
  const workspaces = await readWorkspaces(fileURLToPath(root));
  const packages = new Map(workspaces.map((w) => [w.name, w.tasks]));
  packages.set('root', scriptsAt('../../package.json'));
  for (const scripts of packages.values()) {
    for (const command of Object.values(scripts)) {
      if (!/^node (?:\S+\/)?gate\.ts /.test(command)) continue;
      const steps = resolveGateArgv(command.split(/\s+/).slice(2));
      expect(steps, command).toBeDefined();
      for (const step of steps!) {
        const { pkg, task } = parseGateStep(step);
        if (task.startsWith('tools/')) {
          expect(existsSync(new URL(task.split(' ')[0]!, root)), step).toBe(true);
        } else {
          expect(packages.get(pkg ?? 'root')?.[task], step).toBeTruthy();
        }
      }
    }
  }
});

test('gate plans contain no duplicate steps', () => {
  for (const [name, plan] of Object.entries(GATE_DESCRIPTORS)) {
    const steps = Object.values(plan).flat();
    expect(new Set(steps).size, name).toBe(steps.length);
  }
});

test('a gate argv resolves to the steps the coordinator executes, descriptor form included', () => {
  // Descriptor form: the path every workspace gate uses since the migration.
  expect(resolveGateArgv(['--descriptor', 'source'])).toEqual(
    Object.values(GATE_DESCRIPTORS.source!).flat(),
  );
  // Phase form: one contiguous slice, exactly as `gate.ts --phase` runs it.
  expect(resolveGateArgv(['--descriptor', 'source', '--phase', 'snapshot'])).toEqual([
    'tools/repo/check-public-interface-snapshot.ts',
  ]);
  // Explicit step lists pass through unchanged (the historical gate argv).
  expect(resolveGateArgv(['fmt:check', 'lint', 'typecheck'])).toEqual([
    'fmt:check',
    'lint',
    'typecheck',
  ]);
  // Printing and running expand the same plan.
  expect(resolveGateArgv(['--descriptor', 'release', '--print'])).toEqual(
    resolveGateArgv(['--descriptor', 'release']),
  );
  // Unresolvable references are undefined, never a literal-argv guess: gate.ts
  // exits 2 on them, so a reader must not report the flag tokens as steps.
  expect(resolveGateArgv(['--descriptor', 'no-such-descriptor'])).toBeUndefined();
  expect(resolveGateArgv(['--descriptor', 'source', '--phase', 'no-such-phase'])).toBeUndefined();
  expect(resolveGateArgv(['--descriptor'])).toBeUndefined();
});

function gateStepLists(tasks: Record<string, string>, names: string[]) {
  return new Map(names.map((name) => [name, resolveGateArgv(tasks[name]!.split(/\s+/).slice(2))!]));
}

test('generate:all runs each workspace generator with the manifest before CEM', async () => {
  const { readWorkspaces } = await import('./workspace-tasks.ts');
  const workspaces = await readWorkspaces(fileURLToPath(new URL('../..', import.meta.url)));
  const tasks = workspaces.flatMap((w) =>
    Object.keys(w.tasks)
      .filter((k) => k.startsWith('generate:'))
      .map((k) => w.name + '#' + k),
  );
  const steps = gateStepLists(scriptsAt('../../package.json'), ['generate:all']).get(
    'generate:all',
  )!;
  expect(steps.indexOf('@openelement/ui#generate:ui-manifest')).toBeLessThan(
    steps.indexOf('@openelement/ui#generate:ui-cem'),
  );
  expect(steps.toSorted()).toEqual(
    [...tasks, 'tools/repo/generate-theme-init.ts', 'tools/repo/generate-reference.ts'].sort(),
  );
});
function scriptsAt(path: string): Record<string, string> {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')).scripts;
}

test('verify checks tracked outputs before the site build and retains standalone coverage', async () => {
  const scripts = scriptsAt('../../package.json');
  const root = gateStepLists(scripts, ['check', 'verify', 'site:build']);
  const source = gateStepLists(scriptsAt('./package.json'), ['gate:source']).get('gate:source')!;
  const { vitest, projects } = await openNodeTestProjects(
    fileURLToPath(new URL('../..', import.meta.url)),
  );
  await vitest.close();
  expect(scripts.test).toBe('vp run --no-cache site:build && node tools/repo/run-root-tests.ts');
  const generate = 'generate:all';
  expect(root.get('site:build')).toEqual([
    'tools/repo/generate-reference.ts',
    '@openelement/www#build',
  ]);
  expect(scriptsAt('../../www/package.json').build).not.toContain('../tools/');
  const theme = 'tools/repo/generate-theme-init.ts --check';
  const tracked = ['@openelement/ui#ui-manifest:check', '@openelement/ui#ui-cem:check', theme];
  expect(source.slice(0, 4)).toEqual([...tracked, generate]);
  const covered = ['element', 'router'].map((name) => {
    expect(scriptsAt(`../../packages/${name}/package.json`).test).toBe(
      `vitest run --root ../.. --project ${name}`,
    );
    expect(projects).toContain(name);
    const step = `@openelement/${name}#test`;
    expect(source).toContain(step);
    return step;
  });
  const markdown = '@openelement/tools-repo#lint:markdown';
  expect(root.get('check')).toContain(markdown);
  covered.push(...tracked, generate, markdown);
  expect(root.get('verify')).toEqual([
    'check',
    '@openelement/ui#ui-manifest:check',
    '@openelement/ui#ui-cem:check',
    theme,
    'test',
    ...source.filter((step) => !covered.includes(step)),
    '@openelement/fixture-router-nitro#proof:workers',
    '@openelement/tools-release#gate:packed',
    'tools/release/consumer-packaged-site.ts',
  ]);
});

test('the root release gates differ only in the single producer before all packed checks', () => {
  const release = gateStepLists(scriptsAt('./package.json'), ['gate:release']);
  const packed = gateStepLists(scriptsAt('../release/package.json'), [
    'gate:packed',
    'gate:packed:publish-dry-run',
  ]);
  const nested = new Map([
    ['@openelement/tools-repo#gate:release', release.get('gate:release')!],
    ['@openelement/tools-release#gate:packed', packed.get('gate:packed')!],
    [
      '@openelement/tools-release#gate:packed:publish-dry-run',
      packed.get('gate:packed:publish-dry-run')!,
    ],
  ]);
  const root = gateStepLists(scriptsAt('../../package.json'), ['gate:release', 'release:check']);
  const pack = '@openelement/tools-release#pack:dry-run';
  const publish = '@openelement/tools-release#publish:npm:dry-run';
  const stock = '@openelement/tools-repo#component-abi:stock-consumer:check';

  function expand(name: string, producer: string) {
    const steps = root.get(name)!.flatMap((step) => nested.get(step) ?? [step]);
    expect(
      steps.filter((step) => step === pack || step === publish),
      name,
    ).toEqual([producer]);
    expect(steps.slice(0, steps.indexOf(producer)), name).toEqual([
      ...release.get('gate:release')!,
      'generate:all',
      '@openelement/tools-repo#typecheck',
    ]);
    expect(steps.at(-1)).toBe('tools/release/consumer-packaged-site.ts');
    const checks = steps.slice(steps.indexOf(producer) + 1);
    expect(checks.slice(0, 2), name).toEqual([
      'tools/release/check-package-artifacts.ts --prepacked',
      stock,
    ]);
    expect(
      steps.filter((step) => step === stock),
      name,
    ).toHaveLength(1);
    return steps;
  }

  const ordinary = expand('gate:release', pack);
  expect(expand('release:check', publish)).toEqual(
    ordinary.map((step) => (step === pack ? publish : step)),
  );
});

test('only exact main dispatches reuse full CI browser and packed consumer proofs', () => {
  const sha = 'b'.repeat(40);
  const env = {
    QUALIFIED_CI_SHA: sha,
    GITHUB_SHA: sha,
    RELEASE_CANDIDATE_SHA: sha,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main',
  };
  const all = [
    ...resolveGateArgv(['--descriptor', 'release'])!,
    ...resolveGateArgv(['--descriptor', 'packed'])!,
  ];
  expect(remainingReleaseSteps(all, {})).toEqual(all);
  for (const key of Object.keys(env)) {
    expect(() => remainingReleaseSteps(all, { ...env, [key]: 'missing' })).toThrow('evidence');
  }
  const rest = remainingReleaseSteps(all, env);
  const covered = all.filter((s) => !rest.includes(s));
  expect(covered).toHaveLength(14);
  const workflow = readFileSync(
    new URL('../../.github/workflows/autoflow-ci.yml', import.meta.url),
    'utf8',
  );
  const full = workflow.slice(workflow.indexOf('  e2e-full:'), workflow.indexOf('  bfcache:'));
  const packed = workflow.slice(
    workflow.indexOf('  packed-consumer-matrix:'),
    workflow.indexOf('  fresh-install:'),
  );
  for (const s of covered) {
    const job =
      s.startsWith('tools/release/') || s.startsWith('@openelement/tools-release#') ? packed : full;
    expect(job.split('\n').map((line) => line.trim().replace(/^run: /u, ''))).toContain(
      s.startsWith('tools/')
        ? 'node ' + s
        : 'vp run --no-cache --fail-if-no-match --filter ' + s.replace('#', ' '),
    );
  }
  expect(rest).toContain('@openelement/tools-repo#component-abi:stock-consumer:check');
  expect(rest).toContain('@openelement/tools-release#pack:dry-run');
  expect(rest).toContain('@openelement/e2e-starter-smoke#gate');
});
