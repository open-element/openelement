import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gateStepLists } from './check-generator-gates.ts';
import { expect, test } from 'vitest';
import { openNodeTestProjects } from './vitest-node-projects.ts';
import { parseGateStep } from './gate.ts';
import {
  GATE_DESCRIPTORS,
  descriptorPhase,
  descriptorSteps,
  resolveGateArgv,
} from './gate-descriptors.ts';

test('every descriptor step is a dispatchable gate step', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    for (const phase of descriptor.phases) {
      for (const step of phase.steps) {
        expect(
          () => parseGateStep(step),
          `${descriptor.name}/${phase.name}: ${step}`,
        ).not.toThrow();
      }
    }
  }
});

test('phases are contiguous named slices that cover the list exactly once', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    const names = descriptor.phases.map((phase) => phase.name);
    expect(new Set(names).size, `${descriptor.name} phase names`).toBe(names.length);
    const flattened = descriptor.phases.flatMap((phase) => [...phase.steps]);
    expect(flattened, `${descriptor.name} flattened phases`).toEqual(descriptorSteps(descriptor));
    expect(descriptor.phases.every((phase) => phase.steps.length > 0)).toBeTruthy();
    // A phase lookup resolves every declared name and nothing else.
    for (const phase of descriptor.phases) {
      expect(descriptorPhase(descriptor, phase.name)).toBe(phase);
    }
    expect(descriptorPhase(descriptor, 'no-such-phase')).toBeUndefined();
  }
});

test('the gate list has no duplicate step (a duplicate would run twice)', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    const steps = descriptorSteps(descriptor);
    expect(new Set(steps).size, descriptor.name).toBe(steps.length);
  }
});

test('a gate argv resolves to the steps the coordinator executes, descriptor form included', () => {
  // Descriptor form: the path every workspace gate uses since the migration.
  expect(resolveGateArgv(['--descriptor', 'source'])).toEqual(
    descriptorSteps(GATE_DESCRIPTORS.source!),
  );
  // Phase form: one contiguous slice, exactly as `gate.ts --phase` runs it.
  expect(resolveGateArgv(['--descriptor', 'source', '--phase', 'snapshot'])).toEqual([
    '@openelement/tools-repo#interface:snapshot',
  ]);
  // Explicit step lists pass through unchanged (the historical gate argv).
  expect(resolveGateArgv(['fmt:check', 'lint', 'typecheck'])).toEqual([
    'fmt:check',
    'lint',
    'typecheck',
  ]);
  // `--print` runs nothing at all: the coordinator prints the steps and exits.
  expect(resolveGateArgv(['--descriptor', 'release', '--print'])).toEqual([]);
  // Unresolvable references are undefined, never a literal-argv guess: gate.ts
  // exits 2 on them, so a reader must not report the flag tokens as steps.
  expect(resolveGateArgv(['--descriptor', 'no-such-descriptor'])).toBeUndefined();
  expect(resolveGateArgv(['--descriptor', 'source', '--phase', 'no-such-phase'])).toBeUndefined();
  expect(resolveGateArgv(['--descriptor'])).toBeUndefined();
});

function scriptsAt(path: string): Record<string, string> {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')).scripts;
}

test('verify checks tracked outputs before the site build and retains standalone coverage', async () => {
  const scripts = scriptsAt('../../package.json');
  const root = gateStepLists(scripts, ['check', 'verify', 'saas:verify', 'site:build']);
  const source = gateStepLists(scriptsAt('./package.json'), ['gate:source']).get('gate:source')!;
  const standalone = [...source, ...root.get('saas:verify')!];
  const { vitest, projects } = await openNodeTestProjects(
    fileURLToPath(new URL('../..', import.meta.url)),
  );
  await vitest.close();
  expect(scripts.test).toBe('vp run --no-cache site:build && node tools/repo/run-root-tests.ts');
  expect(root.get('site:build')).toEqual(['@openelement/www#build']);
  const build = gateStepLists(scriptsAt('../../www/package.json'), ['build']).get('build')!;
  const generate = '@openelement/tools-repo#generate:all';
  expect(build[0]).toBe(generate);
  const theme = '@openelement/www#check:theme-init';
  expect(source.slice(0, 2)).toEqual([theme, generate]);
  const covered = ['element', 'router', 'saas'].map((name) => {
    const dir = name === 'saas' ? 'apps' : 'packages';
    expect(scriptsAt(`../../${dir}/${name}/package.json`).test).toBe(
      `vitest run --root ../.. --project ${name}`,
    );
    expect(projects).toContain(name);
    const step = `@openelement/${name}#test`;
    expect(standalone).toContain(step);
    return step;
  });
  const markdown = '@openelement/tools-repo#lint:markdown';
  expect(root.get('check')).toContain(markdown);
  covered.push(theme, generate, markdown);
  expect(root.get('verify')).toEqual([
    'check',
    '@openelement/ui#ui-manifest:check',
    '@openelement/ui#ui-cem:check',
    theme,
    'test',
    ...standalone.filter((step) => !covered.includes(step)),
    'saas:workers',
    '@openelement/tools-release#gate:packed',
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
      '@openelement/tools-repo#generate:all',
      '@openelement/tools-release#typecheck',
    ]);
    const checks = steps.slice(steps.indexOf(producer) + 1);
    expect(checks.slice(0, 3), name).toEqual([
      '@openelement/tools-release#package-artifacts:check:prepacked',
      '@openelement/tools-release#pack-surface:check',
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
