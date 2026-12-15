/**
 * S4-12 guard: generator ordering is ONE declared dependency graph, validated
 * against discovery, not a hand-maintained second-wave set beside a comment
 * claiming there is no list.
 *
 * Round 2 of review found the declaration incomplete: the Site's content,
 * article-route and nav generators read `packages/ui/src/generated-manifest.json`
 * at module evaluation (through `www/lib/content.ts`) yet were planned in wave 1
 * beside the writer. The guards below therefore match a declared marker against
 * the dependent's ENTRY SCRIPT AND relative-import closure, and a separate
 * scan reds when any generator's closure reads another declared generator's
 * file artifact without declaring the ordering edge.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { generatorEntries, type ScriptEntry, readWorkspaces } from './workspace-tasks.ts';
import {
  GENERATOR_DEPENDENCIES,
  type GeneratorDependency,
  generatorTaskId,
  planGeneratorWaves,
  prerequisiteTasks,
  readGeneratorScript,
  readGeneratorSourceClosure,
  undeclaredGeneratorReads,
  validateGeneratorDependencies,
} from './generator-waves.ts';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

function entry(workspace: string, taskKey: string, script = 'tools/generate.ts'): ScriptEntry {
  return { workspace, taskKey, script };
}

/** Waves as task ids. */
const waveNames = (waves: readonly ScriptEntry[][]): string[][] =>
  waves.map((wave) => wave.map(generatorTaskId));

const waveIndex = (names: readonly string[][], task: string): number => {
  const index = names.findIndex((wave) => wave.includes(task));
  expect(index, `expected ${task} in the real repository plan`).toBeGreaterThanOrEqual(0);
  return index;
};

const DEPENDENT = 'pkg#generate:second';
const PROVIDER = 'pkg#generate:first';

test('declaration validation: unknown tasks and prerequisites fail closed', () => {
  const entries = [entry('pkg', 'generate:first'), entry('pkg', 'generate:second')];
  expect(validateGeneratorDependencies(entries, [])).toEqual([]);
  expect(
    validateGeneratorDependencies(entries, [
      { task: DEPENDENT, reads: { 'pkg#generate:first': [] } },
    ]),
  ).toEqual([]);
  expect(
    validateGeneratorDependencies(entries, [{ task: 'pkg#generate:retired', reads: {} }]),
  ).toEqual(['pkg#generate:retired: declared dependency for a generator discovery did not find']);
  const missingPrerequisite = validateGeneratorDependencies(entries, [
    { task: DEPENDENT, reads: { 'pkg#generate:not-a-generator': [] } },
  ]);
  expect(missingPrerequisite).toHaveLength(1);
  expect(missingPrerequisite[0]).toContain('is not a discovered generator');
});

test('declaration validation: duplicate, self and cyclic declarations fail closed', () => {
  const entries = [entry('pkg', 'generate:first'), entry('pkg', 'generate:second')];
  expect(
    validateGeneratorDependencies(entries, [
      { task: DEPENDENT, reads: {} },
      { task: DEPENDENT, reads: {} },
    ]),
  ).toEqual([`${DEPENDENT}: declared more than once`]);
  expect(
    validateGeneratorDependencies(entries, [{ task: DEPENDENT, reads: { [DEPENDENT]: [] } }]),
  ).toEqual([`${DEPENDENT}: depends on itself`]);
  const cycle = validateGeneratorDependencies(entries, [
    { task: PROVIDER, reads: { [DEPENDENT]: [] } },
    { task: DEPENDENT, reads: { [PROVIDER]: [] } },
  ]);
  expect(cycle).toHaveLength(1);
  expect(cycle[0]).toContain('generator dependency cycle');
});

test('planner: topologically orders arbitrary depth (not a two-wave special case)', () => {
  const entries = [
    entry('pkg', 'generate:a'),
    entry('pkg', 'generate:b'),
    entry('pkg', 'generate:c'),
    entry('pkg', 'generate:d'),
  ];
  const waves = planGeneratorWaves(entries, [
    { task: 'pkg#generate:b', reads: { 'pkg#generate:a': [] } },
    { task: 'pkg#generate:c', reads: { 'pkg#generate:b': [] } },
  ]);
  expect(waveNames(waves)).toEqual([
    ['pkg#generate:a', 'pkg#generate:d'],
    ['pkg#generate:b'],
    ['pkg#generate:c'],
  ]);
});

test('planner: refuses an invalid declaration instead of ordering by a stale truth', () => {
  const entries = [entry('pkg', 'generate:first'), entry('pkg', 'generate:second')];
  expect(() =>
    planGeneratorWaves(entries, [
      { task: 'pkg#generate:first', reads: { 'pkg#generate:second': [] } },
      { task: 'pkg#generate:second', reads: { 'pkg#generate:first': [] } },
    ]),
  ).toThrow(/generator dependency cycle/);
  expect(() => planGeneratorWaves(entries, [{ task: 'pkg#generate:missing', reads: {} }])).toThrow(
    /invalid/,
  );
});

test('real repository: the declaration validates against the discovered generators', async () => {
  const entries = generatorEntries(await readWorkspaces(repoRoot));
  expect(entries.length).toBeGreaterThan(0);
  expect(validateGeneratorDependencies(entries)).toEqual([]);
});

test('real repository: every declared edge is observed in the dependent generator closure', async () => {
  const entries = generatorEntries(await readWorkspaces(repoRoot));
  const byId = new Map(entries.map((candidate) => [generatorTaskId(candidate), candidate]));
  for (const dependency of GENERATOR_DEPENDENCIES) {
    const dependent = byId.get(dependency.task);
    expect(
      dependent,
      `declared dependency task ${dependency.task} must be discovered`,
    ).toBeDefined();
    // The read may live in a helper the entry script imports (www/lib/content.ts
    // reads the ui manifest during article generation), so match the closure.
    const source = await readGeneratorSourceClosure(repoRoot, dependent!);
    expect(source, `generator script for ${dependency.task} must be readable`).toBeDefined();
    const prerequisites = prerequisiteTasks(dependency);
    expect(prerequisites.length).toBeGreaterThan(0);
    for (const prerequisite of prerequisites) {
      expect(byId.has(prerequisite), `${dependency.task} prerequisite ${prerequisite}`).toBe(true);
      for (const marker of dependency.reads[prerequisite]!) {
        expect(
          source,
          `${dependency.task} no longer reads '${marker}' — the declared prerequisite ` +
            `${prerequisite} is stale`,
        ).toContain(marker);
      }
    }
  }
});

test('real repository: read order matches the declared data dependencies', async () => {
  const entries = generatorEntries(await readWorkspaces(repoRoot));
  const names = waveNames(planGeneratorWaves(entries));
  // The ui manifest writer is the provider the Site's content lane reads: it
  // must be ordered strictly before every reader (audit S4-12 round 2 added
  // content/article-routes/nav; the old two-wave plan put all four in wave 1).
  const manifestWave = waveIndex(names, 'packages/ui#generate:ui-manifest');
  for (const reader of [
    'www#generate:content',
    'www#generate:article-routes',
    'www#generate:nav',
    'www#generate:api-reference',
    'packages/ui#generate:ui-cem',
  ]) {
    expect(waveIndex(names, reader), `${reader} must run after the ui manifest`).toBeGreaterThan(
      manifestWave,
    );
  }
  expect(waveIndex(names, 'www#generate:article-routes')).toBeGreaterThan(
    waveIndex(names, 'www#generate:content'),
  );
  // Navigation scans the route modules the article-routes generator writes.
  expect(waveIndex(names, 'www#generate:nav')).toBeGreaterThan(
    waveIndex(names, 'www#generate:article-routes'),
  );
  // Every declared edge is honored in the real plan, not just in synthetic ones.
  const indexById = new Map<string, number>();
  for (const [wave, tasks] of names.entries()) for (const task of tasks) indexById.set(task, wave);
  for (const dependency of GENERATOR_DEPENDENCIES) {
    const dependentWave = indexById.get(dependency.task);
    expect(dependentWave, `${dependency.task} must be planned`).toBeDefined();
    for (const prerequisite of prerequisiteTasks(dependency)) {
      const prerequisiteWave = indexById.get(prerequisite);
      expect(prerequisiteWave, `${dependency.task} prerequisite ${prerequisite}`).toBeDefined();
      expect(
        dependentWave!,
        `${dependency.task} must run after its prerequisite ${prerequisite}`,
      ).toBeGreaterThan(prerequisiteWave!);
    }
  }
});

test('real repository: no generator reads another declared artifact undeclared', async () => {
  // Anti-missing-edge guard: without it, the round-2 gap (three Site generators
  // reading the ui manifest from a helper module) stayed invisible while the
  // declared edges themselves kept passing.
  const entries = generatorEntries(await readWorkspaces(repoRoot));
  expect(await undeclaredGeneratorReads(repoRoot, entries)).toEqual([]);
});

test('closure guard: an artifact read in a helper module is attributed to the dependent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-generator-waves-'));
  try {
    await mkdir(join(root, 'pkg', 'tools'), { recursive: true });
    await writeFile(join(root, 'pkg', 'tools', 'generate-provider.ts'), 'export {};\n');
    await writeFile(
      join(root, 'pkg', 'tools', 'generate-consumer.ts'),
      "import './consumer-helper.ts';\nexport {};\n",
    );
    // The read is in a helper, not the entry script: the entry-only matcher the
    // first guard revision used could not see it.
    await writeFile(
      join(root, 'pkg', 'tools', 'consumer-helper.ts'),
      "export const ARTIFACT = 'pkg/artifacts/generated.json';\n",
    );
    await writeFile(join(root, 'pkg', 'tools', 'generate-other.ts'), 'export {};\n');
    const entries = [
      entry('pkg', 'generate:provider', 'tools/generate-provider.ts'),
      entry('pkg', 'generate:consumer', 'tools/generate-consumer.ts'),
      entry('pkg', 'generate:other', 'tools/generate-other.ts'),
    ];
    // `other` declares the artifact marker, so it names the provider; the
    // consumer's closure contains the marker without declaring the edge.
    const dependencies: GeneratorDependency[] = [
      { task: 'pkg#generate:consumer', reads: {} },
      {
        task: 'pkg#generate:other',
        reads: { 'pkg#generate:provider': ['pkg/artifacts/generated.json'] },
      },
    ];
    const consumer = entries[1]!;
    expect(await readGeneratorSourceClosure(root, consumer)).toContain(
      'pkg/artifacts/generated.json',
    );
    expect(await undeclaredGeneratorReads(root, entries, dependencies)).toEqual([
      "pkg#generate:consumer reads pkg#generate:provider's artifact marker " +
        "'pkg/artifacts/generated.json' but does not declare pkg#generate:provider as a " +
        'prerequisite',
    ]);
    // Declaring the edge clears the finding — the guard is about the missing
    // declaration, not about the read.
    expect(
      await undeclaredGeneratorReads(root, entries, [
        {
          task: 'pkg#generate:consumer',
          reads: { 'pkg#generate:provider': [] },
        },
        ...dependencies.slice(1),
      ]),
    ).toEqual([]);
    // The entry-script reader is still exported for the declared-edge guard.
    expect(await readGeneratorScript(root, entries[1]!)).toContain('./consumer-helper.ts');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
