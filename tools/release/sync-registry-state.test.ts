import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  catalogFromReleaseState,
  RELEASE_STATE_PATH,
  RELEASES_CATALOG_PATH,
  renderReleasesCatalog,
} from './generate-releases-catalog.ts';
import {
  checkRegistryState,
  nextRegistryState,
  observeRegistry,
  parseDistTags,
  parseSyncArgs,
  runRegistrySync,
  type NpmRunner,
} from './sync-registry-state.ts';

const ALPHA = '1.0.0-alpha.20';
const BETA = '1.0.0-beta.1';
const DATE = '2026-12-23';
const NAMES = ['protocol', 'element', 'compiler', 'router', 'create', 'ui'].map(
  (name) => `@openelement/${name}`,
);

function observations(make: (name: string) => Record<string, string>) {
  return Object.fromEntries(NAMES.map((name) => [name, make(name)]));
}
const alphaObs = observations(() => ({ alpha: ALPHA, latest: ALPHA }));
const betaObs = observations(() => ({ alpha: ALPHA, beta: BETA, latest: BETA }));

function baseState(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 4,
    sourceVersion: BETA,
    activeTarget: `v${BETA}`,
    nextPlannedTrain: 'not scheduled',
    maturity: 'beta',
    localExtra: { keep: true },
    registry: {
      source: 'registry.npmjs.org',
      verifiedAt: '2026-12-15',
      method: 'read-only npm view versions + dist-tags',
      localRegistryExtra: 'keep',
    },
    packages: NAMES.map((name) => ({
      name,
      status: 'published',
      registry: { alpha: ALPHA, latest: ALPHA },
      localPackageExtra: 'keep',
    })),
    commonCompleteVersion: null,
    commonCompleteVersionNote: 'keep',
    latestPrerelease: {
      version: ALPHA,
      distTag: 'latest',
      state: 'complete',
      publishedPackages: [...NAMES],
      missingPackages: [],
      note: 'old note',
      localLatestExtra: 'keep',
    },
    ...overrides,
  };
}

function fakeRunner(obs: Record<string, unknown>) {
  const calls: string[] = [];
  const runner: NpmRunner = (name) => {
    calls.push(name);
    const tags = obs[name];
    return tags === undefined
      ? Promise.reject(new Error(`npm view ${name} dist-tags failed: E404`))
      : Promise.resolve(JSON.stringify(tags));
  };
  return { runner, calls };
}

async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'oe-sync-registry-'));
  try {
    await mkdir(join(root, 'docs/release'), { recursive: true });
    await mkdir(join(root, 'www/content'), { recursive: true });
    await writeFile(join(root, RELEASE_STATE_PATH), `${JSON.stringify(baseState(), null, 2)}\n`);
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('nextRegistryState preserves identity/unknown fields and writes beta registry + latestPrerelease', () => {
  const input = baseState();
  const snapshot = JSON.parse(JSON.stringify(input)) as unknown;
  const alpha = nextRegistryState(input, alphaObs, DATE);
  expect(alpha.latestPrerelease).toMatchObject({
    version: ALPHA,
    distTag: 'latest',
    state: 'complete',
    publishedPackages: NAMES,
    missingPackages: [],
  });
  expect(alpha.registry).toMatchObject({ verifiedAt: DATE, localRegistryExtra: 'keep' });
  expect(input).toEqual(snapshot);

  const next = nextRegistryState(input, betaObs, DATE);
  expect(next.sourceVersion).toBe(BETA);
  expect(next.activeTarget).toBe(`v${BETA}`);
  expect(next.maturity).toBe('beta');
  expect(next.localExtra).toEqual({ keep: true });
  expect(next.commonCompleteVersion).toBeNull();
  expect(next.commonCompleteVersionNote).toBe('keep');
  expect(next.registry).toMatchObject({
    source: 'registry.npmjs.org',
    verifiedAt: DATE,
    method: 'read-only npm view versions + dist-tags',
    localRegistryExtra: 'keep',
  });
  const entries = next.packages as Array<Record<string, unknown>>;
  for (const [index, name] of NAMES.entries()) {
    expect(entries[index]).toMatchObject({ name, status: 'published', localPackageExtra: 'keep' });
    expect(entries[index]?.registry).toEqual({ alpha: ALPHA, beta: BETA, latest: BETA });
    expect(Object.keys(entries[index]?.registry as object)).toEqual(['alpha', 'beta', 'latest']);
  }
  expect(next.latestPrerelease).toMatchObject({
    version: BETA,
    distTag: 'latest',
    state: 'complete',
    publishedPackages: NAMES,
    missingPackages: [],
    localLatestExtra: 'keep',
  });
  expect(String((next.latestPrerelease as Record<string, unknown>).note)).toContain(
    `Registry read-back on ${DATE}`,
  );
  const catalog = {
    verifiedAt: DATE,
    packages: Object.fromEntries(
      NAMES.map((name) => [name, { alpha: ALPHA, beta: BETA, latest: BETA }]),
    ),
    latest: BETA,
    commonCompleteVersion: null,
  };
  expect(renderReleasesCatalog(next)).toBe(`${JSON.stringify(catalog, null, 2)}\n`);
});

test('nextRegistryState derives package partitions from status and skips unpublished npm queries', async () => {
  const last = NAMES.at(-1)!;
  const packages = (baseState().packages as Array<Record<string, unknown>>).map((entry) =>
    entry.name === last ? { name: last, status: 'unpublished', localPackageExtra: 'keep' } : entry,
  );
  const state = baseState({ packages });
  const obs = { ...alphaObs };
  delete obs[last];
  const calls: string[] = [];
  const observed = await observeRegistry(state, (name) => {
    calls.push(name);
    return Promise.resolve(JSON.stringify(alphaObs[name]));
  });
  expect(calls).toEqual(NAMES.slice(0, -1));
  expect(observed[last]).toBeNull();
  const next = nextRegistryState(state, observed, DATE);
  expect(next.latestPrerelease).toMatchObject({
    state: 'partial',
    publishedPackages: NAMES.slice(0, -1),
    missingPackages: [last],
  });
  expect((next.packages as Array<Record<string, unknown>>).at(-1)).toEqual({
    name: last,
    status: 'unpublished',
    localPackageExtra: 'keep',
  });
  expect(catalogFromReleaseState(next).packages[last]).toBeNull();
});

test('commonCompleteVersion must be served by every published package and is preserved', () => {
  const state = baseState({ commonCompleteVersion: '1.0.0', commonCompleteVersionNote: 'keep' });
  expect(() => nextRegistryState(state, betaObs, DATE)).toThrow(/commonCompleteVersion 1\.0\.0/);
  const withCommon = observations(() => ({
    alpha: ALPHA,
    beta: BETA,
    latest: BETA,
    stable: '1.0.0',
  }));
  const next = nextRegistryState(state, withCommon, DATE);
  expect(next.commonCompleteVersion).toBe('1.0.0');
  expect(next.commonCompleteVersionNote).toBe('keep');
  expect(next.latestPrerelease).toMatchObject({ version: BETA });
});

test('checkRegistryState matches current observations and reports per-package/ledger drift', () => {
  const state = baseState();
  expect(checkRegistryState(state, alphaObs)).toMatchObject({
    drifts: [],
    latest: ALPHA,
    verifiedAt: '2026-12-15',
    publishedCount: NAMES.length,
  });
  const betaCheck = checkRegistryState(state, betaObs);
  expect(betaCheck.drifts).toContain(
    '@openelement/protocol: registry.latest 1.0.0-alpha.20 != npm 1.0.0-beta.1',
  );
  expect(betaCheck.drifts).toContain(
    '@openelement/protocol: registry.beta is missing; npm serves 1.0.0-beta.1',
  );
  expect(betaCheck.drifts).toContain(
    'latestPrerelease.version "1.0.0-alpha.20" != npm shared latest 1.0.0-beta.1',
  );
  const missingBlock = baseState();
  delete (missingBlock.packages as Array<Record<string, unknown>>)[0]!.registry;
  expect(checkRegistryState(missingBlock, alphaObs).drifts[0]).toBe(
    '@openelement/protocol: registry block is missing; npm serves alpha=1.0.0-alpha.20, latest=1.0.0-alpha.20',
  );
  const staleAlpha = observations(() => ({ alpha: '1.0.0-alpha.19', latest: ALPHA }));
  expect(checkRegistryState(state, staleAlpha).drifts).toContain(
    '@openelement/protocol: registry.alpha 1.0.0-alpha.20 != npm 1.0.0-alpha.19',
  );
});

test('missing or inconsistent latest tags and invalid dates fail closed', () => {
  const state = baseState();
  const missingLatest = { ...alphaObs, [NAMES[0]!]: { alpha: ALPHA } };
  expect(() => nextRegistryState(state, missingLatest, DATE)).toThrow('serves no latest dist-tag');
  expect(() => checkRegistryState(state, missingLatest)).toThrow('serves no latest dist-tag');
  const inconsistent = { ...alphaObs, [NAMES[0]!]: { alpha: ALPHA, latest: BETA } };
  expect(() => nextRegistryState(state, inconsistent, DATE)).toThrow(/disagree on npm latest/);
  expect(() => checkRegistryState(state, inconsistent)).toThrow(/disagree on npm latest/);
  expect(() => nextRegistryState(state, alphaObs, '2026-02-31')).toThrow(
    'date is not a real calendar date',
  );
  expect(() => nextRegistryState(state, alphaObs, '23-12-2026')).toThrow('YYYY-MM-DD');
});

test('parseDistTags validates npm output and sorts dist-tags', () => {
  expect(
    parseDistTags(
      '{"latest":"1.0.0-beta.1","alpha":"1.0.0-alpha.20","beta":"1.0.0-beta.1"}',
      '@openelement/router',
    ),
  ).toEqual({ alpha: ALPHA, beta: BETA, latest: BETA });
  expect(Object.keys(parseDistTags('{"latest":"1.0.0-beta.1"}', '@x'))).toEqual(['latest']);
  expect(parseDistTags('[{"latest":"1.0.0-beta.1"}]', '@x')).toEqual({ latest: BETA });
  expect(() => parseDistTags('not json', '@x')).toThrow('invalid JSON');
  expect(() => parseDistTags('{"latest":1}', '@x')).toThrow('must be a non-empty version string');
  expect(() => parseDistTags('[]', '@x')).toThrow('returned a non-object');
});

test('parseSyncArgs requires one mode and accepts --root/--date values', () => {
  expect(parseSyncArgs(['--write', '--date=2026-12-23', '--root=/tmp/x'])).toEqual({
    mode: 'write',
    root: '/tmp/x',
    date: '2026-12-23',
  });
  expect(parseSyncArgs(['--check'])).toMatchObject({ mode: 'check', root: undefined });
  expect(() => parseSyncArgs([])).toThrow(/usage/);
  expect(() => parseSyncArgs(['--check', '--write'])).toThrow('exactly one');
  expect(() => parseSyncArgs(['--write', '--bogus'])).toThrow('unknown argument');
  expect(() => parseSyncArgs(['--write', '--date=2026-02-31'])).toThrow('real calendar date');
  expect(() => parseSyncArgs(['--write', '--date=23-12-2026'])).toThrow('YYYY-MM-DD');
});

test('runRegistrySync writes alpha prep then beta.1 registry + catalog; --check never writes', async () => {
  await withRoot(async (root) => {
    const statePath = join(root, RELEASE_STATE_PATH);
    const catalogPath = join(root, RELEASES_CATALOG_PATH);
    const alphaRun = fakeRunner(alphaObs);
    const alphaWrite = await runRegistrySync({
      root,
      mode: 'write',
      date: '2026-12-23',
      runner: alphaRun.runner,
    });
    expect(alphaRun.calls).toEqual(NAMES);
    expect(alphaWrite).toMatchObject({
      mode: 'write',
      drifts: [],
      latest: ALPHA,
      verifiedAt: '2026-12-23',
      publishedCount: NAMES.length,
    });
    let state = JSON.parse(await readFile(statePath, 'utf8')) as Record<string, unknown>;
    expect((state.registry as Record<string, unknown>).verifiedAt).toBe('2026-12-23');
    expect((state.latestPrerelease as Record<string, unknown>).version).toBe(ALPHA);
    expect(await readFile(catalogPath, 'utf8')).toBe(renderReleasesCatalog(state));

    const betaRun = fakeRunner(betaObs);
    const betaWrite = await runRegistrySync({
      root,
      mode: 'write',
      date: '2026-12-24',
      runner: betaRun.runner,
    });
    expect(betaRun.calls).toEqual(NAMES);
    expect(betaWrite).toMatchObject({
      latest: BETA,
      verifiedAt: '2026-12-24',
      publishedCount: NAMES.length,
    });
    const stateText = await readFile(statePath, 'utf8');
    const catalogText = await readFile(catalogPath, 'utf8');
    expect(stateText.endsWith('\n')).toBe(true);
    expect(catalogText.endsWith('\n')).toBe(true);
    state = JSON.parse(stateText) as Record<string, unknown>;
    expect(stateText).toBe(`${JSON.stringify(state, null, 2)}\n`);
    expect(catalogText).toBe(`${JSON.stringify(JSON.parse(catalogText), null, 2)}\n`);
    expect((state.registry as Record<string, unknown>).verifiedAt).toBe('2026-12-24');
    for (const entry of state.packages as Array<Record<string, unknown>>) {
      expect(entry.registry).toEqual({ alpha: ALPHA, beta: BETA, latest: BETA });
    }
    expect(state.latestPrerelease).toMatchObject({
      version: BETA,
      distTag: 'latest',
      state: 'complete',
      publishedPackages: NAMES,
      missingPackages: [],
    });
    expect(state.sourceVersion).toBe(BETA);
    expect(state.activeTarget).toBe(`v${BETA}`);
    expect(state.maturity).toBe('beta');
    expect(state.commonCompleteVersion).toBeNull();
    expect(state.localExtra).toEqual({ keep: true });
    expect(catalogText).toBe(renderReleasesCatalog(state));
    expect(JSON.parse(catalogText)).toEqual({
      verifiedAt: '2026-12-24',
      packages: Object.fromEntries(
        NAMES.map((name) => [name, { alpha: ALPHA, beta: BETA, latest: BETA }]),
      ),
      latest: BETA,
      commonCompleteVersion: null,
    });

    const match = await runRegistrySync({
      root,
      mode: 'check',
      date: '2026-12-31',
      runner: fakeRunner(betaObs).runner,
    });
    expect(match.drifts).toEqual([]);
    expect(await readFile(statePath, 'utf8')).toBe(stateText);
    expect(await readFile(catalogPath, 'utf8')).toBe(catalogText);
    const drift = await runRegistrySync({
      root,
      mode: 'check',
      date: '2026-12-31',
      runner: fakeRunner(alphaObs).runner,
    });
    expect(drift.drifts.length).toBeGreaterThan(0);
    expect(await readFile(statePath, 'utf8')).toBe(stateText);
    expect(await readFile(catalogPath, 'utf8')).toBe(catalogText);
  });
});

test('runRegistrySync fails closed on npm errors / inconsistent latest without writing', async () => {
  await withRoot(async (root) => {
    const statePath = join(root, RELEASE_STATE_PATH);
    const catalogPath = join(root, RELEASES_CATALOG_PATH);
    const before = await readFile(statePath, 'utf8');
    const failing: NpmRunner = (name) =>
      name === NAMES[2]
        ? Promise.reject(new Error(`npm view ${name} dist-tags failed: E403`))
        : Promise.resolve(JSON.stringify(alphaObs[name]));
    await expect(
      runRegistrySync({ root, mode: 'write', date: DATE, runner: failing }),
    ).rejects.toThrow('E403');
    expect(await readFile(statePath, 'utf8')).toBe(before);
    await expect(readFile(catalogPath, 'utf8')).rejects.toThrow();
    const inconsistent = { ...alphaObs, [NAMES[0]!]: { alpha: ALPHA, latest: BETA } };
    await expect(
      runRegistrySync({ root, mode: 'write', date: DATE, runner: fakeRunner(inconsistent).runner }),
    ).rejects.toThrow(/disagree on npm latest/);
    expect(await readFile(statePath, 'utf8')).toBe(before);
    await expect(readFile(catalogPath, 'utf8')).rejects.toThrow();
  });
});
