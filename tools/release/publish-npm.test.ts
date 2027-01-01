import type { PackageInfo } from '../lib/package-graph.ts';
import {
  assertVersionConsistency,
  currentDistTag,
  distTagAddArgs,
  ensureAdditionalDistTags,
  extraPublishTags,
  npmPublishArgs,
  parsePublishArgs,
  planTagAdvance,
  publishDistTags,
  selectPackages,
  validatePublishArgs,
} from './publish-npm.ts';
import {
  alreadyPublished,
  assertPackedDryRun,
  parsePublishedVersions,
  planPackedPublish,
  publishedVersions,
  registryIntegrity,
  type PackedCandidate,
} from './publish-npm-candidate.ts';
import { NpmViewError } from './npm-release-verifier.ts';
import { deriveDependencies } from './npm-manifest-dependencies.ts';
import {
  applyPackedDependencyPolicy,
  readPackageSourceManifest,
  rewriteOptionalPeerRuntimeImports,
} from './publish-npm-pack.ts';
import { expect, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function pkg(short: string, version = '1.0.0-alpha.20'): PackageInfo {
  return {
    name: `@openelement/${short}`,
    version,
    dir: `packages/${short}`,
    deps: [],
    exports: {},
    importKeys: new Set(),
    importValues: {},
  };
}

const INTEGRITY = `sha512-${'A'.repeat(86)}==`;
const candidate: PackedCandidate = {
  manifest: { name: '@openelement/router', version: '1.0.0-alpha.20' },
  integrity: INTEGRITY,
};

test('selectPackages keeps dependency order and supports scoped names and duplicates', () => {
  const all = [pkg('protocol'), pkg('element'), pkg('router')];
  expect(selectPackages(all, ['router', 'protocol']).map((item) => item.name)).toEqual([
    '@openelement/protocol',
    '@openelement/router',
  ]);
  expect(selectPackages(all, ['@openelement/element', 'element']).map((item) => item.name)).toEqual(
    ['@openelement/element'],
  );
  expect(() => selectPackages(all, ['nope'])).toThrow('unknown package "nope"');
  expect(() => selectPackages(all, [])).toThrow('at least one package name');
});

test('assertVersionConsistency accepts one shared release version and enumerates mixed versions', () => {
  expect(() =>
    assertVersionConsistency([pkg('protocol'), pkg('router'), pkg('element')]),
  ).not.toThrow();
  expect(() =>
    assertVersionConsistency([pkg('protocol'), pkg('router', '1.0.0-alpha.21')]),
  ).toThrow(/Package versions are not consistent:[\s\S]*@openelement\/router/);
});

test('parsePublishArgs derives dry-run and publish decisions from the command', () => {
  expect(parsePublishArgs(['pack'])).toEqual({
    command: 'pack',
    dryRun: false,
    publish: false,
    packages: undefined,
    recordPacked: false,
    receipt: false,
  });
  expect(parsePublishArgs(['pack:dry-run'])).toMatchObject({
    command: 'pack:dry-run',
    dryRun: true,
    publish: false,
  });
  expect(parsePublishArgs(['publish:npm'])).toMatchObject({
    command: 'publish:npm',
    dryRun: false,
    publish: true,
  });
  expect(parsePublishArgs(['publish:npm:dry-run'])).toMatchObject({
    command: 'publish:npm:dry-run',
    dryRun: true,
    publish: true,
  });
});

test('parsePublishArgs accepts package subsets, vp separators and guarded flags in any order', () => {
  expect(
    parsePublishArgs([
      'publish:npm:dry-run',
      '--',
      '--packages',
      'router,ui',
      '--record-packed',
      '--receipt',
    ]),
  ).toMatchObject({
    command: 'publish:npm:dry-run',
    dryRun: true,
    publish: true,
    packages: ['router', 'ui'],
    recordPacked: true,
    receipt: true,
  });
  expect(parsePublishArgs(['publish:npm', '--packages=router,ui']).packages).toEqual([
    'router',
    'ui',
  ]);
});

test('parsePublishArgs rejects missing values, duplicate subsets and mistyped options', () => {
  for (const argv of [
    ['publish'],
    ['pack', '--packages'],
    ['pack', '--packages='],
    ['pack', '--packages', '--record-packed'],
    ['publish:npm', '--packages', 'router', '--packages', 'ui'],
  ]) {
    expect(() => parsePublishArgs(argv)).toThrow();
  }
  expect(() => parsePublishArgs(['publish:npm', '--dry-run'])).toThrow(
    "unknown argument '--dry-run'",
  );
  expect(() => parsePublishArgs(['publish:npm:dry-run', '--recrod-packed'])).toThrow(
    "unknown argument '--recrod-packed'",
  );
});

test('validatePublishArgs allows --record-packed only for a full dry-run with GITHUB_OUTPUT', () => {
  const fullDryRun = parsePublishArgs(['publish:npm:dry-run', '--record-packed', '--receipt']);
  expect(() => validatePublishArgs(fullDryRun, '/tmp/github-output')).not.toThrow();

  for (const argv of [
    ['pack', '--record-packed'],
    ['pack:dry-run', '--record-packed'],
    ['publish:npm', '--record-packed'],
    ['publish:npm:dry-run', '--packages', 'router', '--record-packed'],
  ]) {
    expect(() => validatePublishArgs(parsePublishArgs(argv), '/tmp/github-output')).toThrow(
      '--record-packed needs a full publish:npm:dry-run and GITHUB_OUTPUT',
    );
  }
  expect(() => validatePublishArgs(fullDryRun, undefined)).toThrow(
    '--record-packed needs a full publish:npm:dry-run and GITHUB_OUTPUT',
  );
});

test('validatePublishArgs allows --receipt only on a publish command', () => {
  for (const argv of [
    ['publish:npm', '--receipt'],
    ['publish:npm:dry-run', '--receipt'],
  ]) {
    expect(() => validatePublishArgs(parsePublishArgs(argv), undefined)).not.toThrow();
  }
  for (const argv of [
    ['pack', '--receipt'],
    ['pack:dry-run', '--receipt'],
  ]) {
    expect(() => validatePublishArgs(parsePublishArgs(argv), undefined)).toThrow(
      '--receipt is only valid with publish:npm or publish:npm:dry-run',
    );
  }
});

test('npmPublishArgs separates dry-run, trusted-provenance and local publish invocations', () => {
  const tarball = 'packages/router/openelement-router-1.0.0-alpha.20.tgz';
  expect(npmPublishArgs(tarball, '1.0.0-alpha.20', { dryRun: true, githubActions: true })).toEqual([
    'publish',
    tarball,
    '--access',
    'public',
    '--dry-run',
    '--tag',
    'latest',
  ]);
  expect(npmPublishArgs(tarball, '1.0.0-alpha.20', { dryRun: false, githubActions: true })).toEqual(
    ['publish', tarball, '--access', 'public', '--provenance', '--tag', 'latest'],
  );
  expect(
    npmPublishArgs(tarball, '1.0.0-alpha.20', { dryRun: false, githubActions: false }),
  ).toEqual(['publish', tarball, '--access', 'public', '--tag', 'latest']);
  expect(npmPublishArgs(tarball, '0.41.0-alpha.1', { dryRun: false })).toEqual([
    'publish',
    tarball,
    '--access',
    'public',
    '--tag',
    'alpha',
  ]);
  expect(npmPublishArgs(tarball, '1.0.0', { dryRun: false })).toEqual([
    'publish',
    tarball,
    '--access',
    'public',
  ]);
  expect(npmPublishArgs(tarball, '1.0.0-beta.1', { dryRun: false, githubActions: true })).toEqual([
    'publish',
    tarball,
    '--access',
    'public',
    '--provenance',
    '--tag',
    'latest',
  ]);
});

test('alreadyPublished skips only an exact integrity match and errors on a mismatch', async () => {
  expect(await alreadyPublished(candidate, () => Promise.resolve(null))).toBe(false);
  expect(await alreadyPublished(candidate, () => Promise.resolve(INTEGRITY))).toBe(true);
  await expect(
    alreadyPublished(candidate, (): Promise<string> =>
      Promise.resolve(`sha512-${'B'.repeat(86)}==`),
    ),
  ).rejects.toThrow('registry integrity differs from candidate tarball for @openelement/router');
});

test('registryIntegrity treats only an explicit E404 as absence', async () => {
  expect(
    await registryIntegrity('@openelement/router', '1.0.0-alpha.20', () =>
      Promise.resolve(INTEGRITY),
    ),
  ).toBe(INTEGRITY);
  expect(
    await registryIntegrity('@openelement/router', '1.0.0-alpha.20', () =>
      Promise.reject(new NpmViewError('npm view failed: E404 Not Found', false)),
    ),
  ).toBeNull();
  await expect(
    registryIntegrity('@openelement/router', '1.0.0-alpha.20', () =>
      Promise.reject(new NpmViewError('npm view failed: E401 Unauthorized', false)),
    ),
  ).rejects.toThrow('E401');
  await expect(
    registryIntegrity('@openelement/router', '1.0.0-alpha.20', () =>
      Promise.resolve('sha1-not-sha512'),
    ),
  ).rejects.toThrow('registry did not return SHA-512 integrity');
});

test('assertPackedDryRun rejects a missing or malformed digest before touching the checkout', async () => {
  await expect(assertPackedDryRun('/nonexistent-rehearsal-checkout', 'missing')).rejects.toThrow(
    'Missing or invalid same-job publish dry-run digest',
  );
});

test('publishDistTags advances latest plus the 1.0 prerelease channel and keeps other lines single', () => {
  expect(publishDistTags('1.0.0-alpha.20')).toEqual(['latest', 'alpha']);
  expect(publishDistTags('1.0.0-beta.1')).toEqual(['latest', 'beta']);
  expect(publishDistTags('1.0.0-rc.1')).toEqual(['latest', 'rc']);
  expect(publishDistTags('0.41.0-alpha.1')).toEqual(['alpha']);
  expect(publishDistTags('0.41.0-beta.1')).toEqual(['beta']);
  expect(publishDistTags('0.41.0-rc.1')).toEqual(['rc']);
  expect(publishDistTags('1.0.0')).toEqual(['latest']);
  expect(extraPublishTags('1.0.0-alpha.20')).toEqual(['alpha']);
  expect(extraPublishTags('1.0.0-beta.1')).toEqual(['beta']);
  expect(extraPublishTags('1.0.0-rc.1')).toEqual(['rc']);
  expect(extraPublishTags('0.41.0-beta.1')).toEqual([]);
  expect(extraPublishTags('1.0.0')).toEqual([]);
});

test('distTagAddArgs builds the npm dist-tag add invocation for an additional tag', () => {
  expect(distTagAddArgs('@openelement/router', '1.0.0-alpha.20', 'alpha')).toEqual([
    'dist-tag',
    'add',
    '@openelement/router@1.0.0-alpha.20',
    'alpha',
  ]);
});

test('ensureAdditionalDistTags never reads or writes in dry-run and advances alpha when absent', async () => {
  const calls: string[] = [];
  const reads: string[] = [];
  const move = (name: string, version: string, tag: string): Promise<void> => {
    calls.push(`${name}@${version} ${tag}`);
    return Promise.resolve();
  };
  const read = (name: string, tag: string): Promise<string | undefined> => {
    reads.push(`${name} ${tag}`);
    return Promise.resolve(undefined);
  };
  expect(
    await ensureAdditionalDistTags(
      { name: '@openelement/router', version: '1.0.0-alpha.20' },
      { dryRun: true, read, move },
    ),
  ).toEqual([]);
  expect(calls).toEqual([]);
  expect(reads).toEqual([]);
  expect(
    await ensureAdditionalDistTags(
      { name: '@openelement/router', version: '1.0.0-alpha.20' },
      { dryRun: false, read, move },
    ),
  ).toEqual(['alpha']);
  expect(reads).toEqual(['@openelement/router alpha']);
  expect(calls).toEqual(['@openelement/router@1.0.0-alpha.20 alpha']);
  calls.length = 0;
  reads.length = 0;
  expect(
    await ensureAdditionalDistTags(
      { name: '@example/legacy-ui', version: '0.41.0-beta.1' },
      { dryRun: false, read, move },
    ),
  ).toEqual([]);
  expect(reads).toEqual([]);
  expect(calls).toEqual([]);
});

test('ensureAdditionalDistTags advances 1.0 beta and guards against a newer beta tag', async () => {
  const calls: string[] = [];
  const move = (name: string, version: string, tag: string): Promise<void> => {
    calls.push(`${name}@${version} ${tag}`);
    return Promise.resolve();
  };
  const pkg = { name: '@openelement/router', version: '1.0.0-beta.1' };
  expect(
    await ensureAdditionalDistTags(pkg, {
      dryRun: true,
      read: () => Promise.reject(new Error('dry-run must not read dist-tags')),
      move,
    }),
  ).toEqual([]);
  expect(calls).toEqual([]);
  expect(
    await ensureAdditionalDistTags(pkg, {
      dryRun: false,
      read: () => Promise.resolve(undefined),
      move,
    }),
  ).toEqual(['beta']);
  expect(calls).toEqual(['@openelement/router@1.0.0-beta.1 beta']);
  calls.length = 0;
  expect(
    await ensureAdditionalDistTags(pkg, {
      dryRun: false,
      read: () => Promise.resolve('1.0.0-beta.1'),
      move,
    }),
  ).toEqual([]);
  expect(calls).toEqual([]);
  await expect(
    ensureAdditionalDistTags(pkg, {
      dryRun: false,
      read: () => Promise.resolve('1.0.0-beta.2'),
      move,
    }),
  ).rejects.toThrow(
    '@openelement/router dist-tag beta points to newer 1.0.0-beta.2; refusing to move it back to 1.0.0-beta.1',
  );
  expect(calls).toEqual([]);
  expect(
    await ensureAdditionalDistTags(pkg, {
      dryRun: false,
      read: () => Promise.resolve('1.0.0-beta.0'),
      move,
    }),
  ).toEqual(['beta']);
  expect(calls).toEqual(['@openelement/router@1.0.0-beta.1 beta']);
});

test('planTagAdvance skips an equal tag and refuses to move a newer tag back', async () => {
  expect(planTagAdvance('@openelement/router', 'alpha', undefined, '1.0.0-alpha.20')).toBe('add');
  expect(planTagAdvance('@openelement/router', 'alpha', '1.0.0-alpha.19', '1.0.0-alpha.20')).toBe(
    'add',
  );
  expect(planTagAdvance('@openelement/router', 'alpha', '1.0.0-alpha.20', '1.0.0-alpha.20')).toBe(
    'skip',
  );
  expect(() =>
    planTagAdvance('@openelement/router', 'alpha', '1.0.0-alpha.21', '1.0.0-alpha.20'),
  ).toThrow(
    '@openelement/router dist-tag alpha points to newer 1.0.0-alpha.21; refusing to move it back to 1.0.0-alpha.20',
  );

  const calls: string[] = [];
  const move = (name: string, version: string, tag: string): Promise<void> => {
    calls.push(`${name}@${version} ${tag}`);
    return Promise.resolve();
  };
  const pkg = { name: '@openelement/router', version: '1.0.0-alpha.20' };
  expect(
    await ensureAdditionalDistTags(pkg, {
      dryRun: false,
      read: () => Promise.resolve('1.0.0-alpha.20'),
      move,
    }),
  ).toEqual([]);
  expect(calls).toEqual([]);
  await expect(
    ensureAdditionalDistTags(pkg, {
      dryRun: false,
      read: () => Promise.resolve('1.0.0-alpha.21'),
      move,
    }),
  ).rejects.toThrow('points to newer 1.0.0-alpha.21; refusing to move it back');
  expect(calls).toEqual([]);
  expect(
    await ensureAdditionalDistTags(pkg, {
      dryRun: false,
      read: () => Promise.resolve('1.0.0-alpha.19'),
      move,
    }),
  ).toEqual(['alpha']);
  expect(calls).toEqual(['@openelement/router@1.0.0-alpha.20 alpha']);
});

test('currentDistTag reads npm view name@tag and treats only E404 as absent', async () => {
  const seen: string[] = [];
  expect(
    await currentDistTag('@openelement/router', 'alpha', (specifier, field) => {
      seen.push(`${specifier} ${field}`);
      return Promise.resolve('1.0.0-alpha.19');
    }),
  ).toBe('1.0.0-alpha.19');
  expect(seen).toEqual(['@openelement/router@alpha version']);
  expect(
    await currentDistTag('@openelement/router', 'beta', (specifier, field) => {
      seen.push(`${specifier} ${field}`);
      return Promise.resolve('1.0.0-beta.1');
    }),
  ).toBe('1.0.0-beta.1');
  expect(seen).toEqual(['@openelement/router@alpha version', '@openelement/router@beta version']);
  expect(
    await currentDistTag('@openelement/router', 'alpha', () =>
      Promise.reject(new NpmViewError('npm view failed: E404 Not Found', false)),
    ),
  ).toBeUndefined();
  await expect(
    currentDistTag('@openelement/router', 'alpha', () =>
      Promise.reject(new NpmViewError('npm view failed: E403 Forbidden', false)),
    ),
  ).rejects.toThrow('E403');
});

test('planPackedPublish requires a subset dependency to be selected or already published', async () => {
  // The subset dependency is a retained package (ADR-0205 three-package
  // line): router hard-depends on element, so publishing router alone
  // requires that exact element version to already be on the registry.
  const element = '@openelement/element';
  const version = '1.0.0-alpha.20';
  const elementCandidate: PackedCandidate = {
    manifest: { name: element, version },
    integrity: INTEGRITY,
  };
  const routerCandidate: PackedCandidate = {
    manifest: { name: '@openelement/router', version, dependencies: { [element]: version } },
    integrity: INTEGRITY,
  };
  await expect(
    planPackedPublish([routerCandidate], () => Promise.resolve(['1.0.0-alpha.19'])),
  ).rejects.toThrow('must already be published or included in the publish selection');
  await expect(
    planPackedPublish([routerCandidate], () => Promise.resolve([version])),
  ).resolves.toEqual(new Map([['@openelement/router', []]]));
  await expect(
    planPackedPublish([routerCandidate, elementCandidate], () => Promise.resolve([])),
  ).resolves.toEqual(
    new Map([
      [element, []],
      ['@openelement/router', [element]],
    ]),
  );
});

test('planPackedPublish ignores optional peers and rejects an invalid hard dependency range', async () => {
  const routerCandidate: PackedCandidate = {
    manifest: {
      name: '@openelement/router',
      version: '1.0.0-alpha.20',
      peerDependencies: { lit: '3.3.3' },
      peerDependenciesMeta: { lit: { optional: true } },
    },
    integrity: INTEGRITY,
  };
  await expect(
    planPackedPublish([routerCandidate], () =>
      Promise.reject(new Error('unexpected registry query')),
    ),
  ).resolves.toEqual(new Map([['@openelement/router', []]]));
  const invalid: PackedCandidate = {
    manifest: {
      name: '@openelement/router',
      version: '1.0.0-alpha.20',
      dependencies: { '@openelement/element': 'not a range' },
    },
    integrity: INTEGRITY,
  };
  await expect(planPackedPublish([invalid], () => Promise.resolve([]))).rejects.toThrow(
    'invalid packed dependency @openelement/element@not a range',
  );
  // ADR-0205 closure: a private workspace package in a packed manifest is
  // rejected outright, even as an optional peer — it is inlined, never a
  // published dependency. This is not the subset rule above: no registry
  // state or selection can make it publishable.
  const privateDep: PackedCandidate = {
    manifest: {
      name: '@openelement/router',
      version: '1.0.0-alpha.20',
      peerDependencies: { '@openelement/compiler': '1.0.0-alpha.20' },
      peerDependenciesMeta: { '@openelement/compiler': { optional: true } },
    },
    integrity: INTEGRITY,
  };
  await expect(planPackedPublish([privateDep], () => Promise.resolve([]))).rejects.toThrow(
    'must not depend on private package @openelement/compiler',
  );
  // The same closure through an `npm:` alias: the key is innocuous, the
  // installed target is the private package.
  const privateAlias: PackedCandidate = {
    manifest: {
      name: '@openelement/router',
      version: '1.0.0-alpha.20',
      dependencies: { compiler: 'npm:@openelement/compiler@1.0.0-alpha.20' },
    },
    integrity: INTEGRITY,
  };
  await expect(planPackedPublish([privateAlias], () => Promise.resolve([]))).rejects.toThrow(
    'must not depend on private package @openelement/compiler',
  );
});

test('publishedVersions parses npm version lists and treats only E404 as absence', async () => {
  expect(
    parsePublishedVersions('["1.0.0-alpha.19","1.0.0-alpha.20"]', '@openelement/router'),
  ).toEqual(['1.0.0-alpha.19', '1.0.0-alpha.20']);
  expect(parsePublishedVersions('1.0.0-alpha.20', '@openelement/router')).toEqual([
    '1.0.0-alpha.20',
  ]);
  expect(() => parsePublishedVersions('["1.0.0-alpha.20", 2]', '@openelement/router')).toThrow(
    'registry did not return a list of versions for @openelement/router',
  );
  expect(
    await publishedVersions('@openelement/router', () => Promise.resolve('["1.0.0-alpha.20"]')),
  ).toEqual(['1.0.0-alpha.20']);
  expect(
    await publishedVersions('@openelement/router', () =>
      Promise.reject(new NpmViewError('npm view failed: E404 Not Found', false)),
    ),
  ).toEqual([]);
  await expect(
    publishedVersions('@openelement/router', () =>
      Promise.reject(new NpmViewError('npm view failed: E403 Forbidden', false)),
    ),
  ).rejects.toThrow('E403');
});

test('deriveDependencies materializes external packages imported via bare subpaths', () => {
  const router = pkg('router', '1.0.0-beta.1');
  const deps = deriveDependencies(router, [router], {
    readPkgJson: () => ({ imports: {} }),
    readRootJson: () => ({
      imports: {
        srvx: 'npm:srvx@1.0.11',
        '@scope/adapter': 'npm:@scope/adapter@^2.3.0',
        hono: 'npm:hono@5.0.0',
      },
    }),
    readSrcFiles: () => [
      "import { NodeRequest } from 'srvx/node';",
      "import { run } from '@scope/adapter/edge/handler';",
      "import { cors } from 'hono/cors';",
      "import { readFile } from 'node:fs/promises';",
      "import { local } from './local.ts';",
    ],
  });
  expect(deps).toEqual({
    srvx: '>=1.0.11',
    '@scope/adapter': '>=2.3.0',
    hono: '>=5.0.0',
  });
});

test('packed Router keeps @openelement/element hard and Vite as an optional peer', () => {
  const router = pkg('router', '1.0.0-beta.3');
  const element = pkg('element', '1.0.0-beta.3');
  const dependencies = deriveDependencies(router, [element, router], {
    readPkgJson: () => ({ imports: {} }),
    readRootJson: () => ({
      imports: {
        srvx: 'npm:srvx@1.0.11',
        vite: 'npm:vite@8.1.7',
      },
    }),
    readSrcFiles: () => [
      "import { signal } from '@openelement/element';",
      "import { NodeRequest } from 'srvx/node';",
      "import { defineConfig } from 'vite';",
    ],
  });
  // Source imports derive the workspace runtime dependency; private packages
  // (compiler/protocol) are inlined into Element and never become Router deps.
  expect(dependencies['@openelement/element']).toEqual('>=1.0.0-beta.3');
  // Router imports Vite only in build/dev tooling; its optional peer metadata
  // supplies the consumer-side install instead of a hard runtime dependency.
  expect(dependencies.vite).toBeUndefined();
  expect(dependencies['@openelement/compiler']).toBeUndefined();
  expect(dependencies['@openelement/protocol']).toBeUndefined();

  const sourceManifest = readPackageSourceManifest(
    fileURLToPath(new URL('../../packages/router', import.meta.url)),
  );
  // Vite is an optional peer of Router; `oe start` reads the recorded
  // corsOriginConfigured flag from the build manifest instead of loading the
  // app config through Vite.
  expect(sourceManifest.dependencies?.vite).toBeUndefined();
  expect(sourceManifest.peerDependencies?.vite).toEqual('>=8.1.7');
  expect(sourceManifest.peerDependenciesMeta?.vite?.optional).toEqual(true);
  const packed: Record<string, unknown> = { name: '@openelement/router' };
  applyPackedDependencyPolicy(packed, dependencies, sourceManifest);
  const manifest = packed as {
    dependencies: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  };

  // Router's runtime import of Element (./vite builds, root authoring helpers,
  // theme/Error classes) means Element must be installed by npm automatically.
  expect(manifest.dependencies['@openelement/element']).toEqual('>=1.0.0-beta.3');
  expect(manifest.peerDependencies?.['@openelement/element']).toBeUndefined();
  expect(manifest.peerDependenciesMeta?.['@openelement/element']).toBeUndefined();
  expect(manifest.dependencies['@openelement/compiler']).toBeUndefined();
  expect(manifest.dependencies['@openelement/protocol']).toBeUndefined();

  // Vite is an optional peer: the packed manifest keeps it out of
  // dependencies so a production-only install can `oe start` static output
  // without Vite, while build/dev consumers still declare it alongside Router.
  expect(manifest.dependencies.vite).toBeUndefined();
  expect(manifest.peerDependencies?.vite).toEqual('>=8.1.7');
  expect(manifest.peerDependenciesMeta?.vite?.optional).toEqual(true);
  // Source-declared optional peers that are not explicit runtime dependencies
  // are still pruned from hard dependencies and remain optional peer metadata.
  expect(manifest.peerDependenciesMeta?.lit?.optional).toEqual(true);
  expect(manifest.dependencies.lit).toBeUndefined();
});

test('packed dependency policy keeps an explicit source dependency over optional-peer metadata', () => {
  const packed: Record<string, unknown> = {};
  applyPackedDependencyPolicy(
    packed,
    { vite: '>=8.1.7', lit: '>=3.2.0', srvx: '>=1.0.11' },
    {
      dependencies: { vite: '8.1.7' },
      peerDependencies: { vite: '>=8.1.7', lit: '>=3.2.0' },
      peerDependenciesMeta: { vite: { optional: true }, lit: { optional: true } },
    },
  );
  const manifest = packed as {
    dependencies: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  };
  // An explicit runtime dependency is never pruned by optional-peer metadata;
  // a peer-only optional dependency still is.
  expect(manifest.dependencies).toEqual({ vite: '>=8.1.7', srvx: '>=1.0.11' });
  expect(manifest.peerDependenciesMeta?.lit?.optional).toEqual(true);
});

test('packed Element moves TypeScript and PostCSS from hard dependencies to optional peers', () => {
  const element = pkg('element', '1.0.0-beta.3');
  const dependencies = deriveDependencies(element, [element], {
    readPkgJson: () => ({ imports: {} }),
    readRootJson: () => ({
      imports: {
        '@preact/signals-core': 'npm:@preact/signals-core@^1.12.1',
        postcss: 'npm:postcss@^8.5.34',
        typescript: 'npm:typescript@6.0.3',
      },
    }),
    readSrcFiles: () => [
      "import { signal } from '@preact/signals-core';",
      "import ts from 'typescript';",
      "import postcss from 'postcss';",
    ],
  });
  // The compiler capability is carried by Element, but its build-time peers
  // are optional: derived hard dependencies keep only runtime packages.
  expect(dependencies).toEqual({ '@preact/signals-core': '>=1.12.1' });

  const sourceManifest = readPackageSourceManifest(
    fileURLToPath(new URL('../../packages/element', import.meta.url)),
  );
  expect(sourceManifest.dependencies?.typescript).toBeUndefined();
  expect(sourceManifest.dependencies?.postcss).toBeUndefined();
  expect(sourceManifest.peerDependencies?.typescript).toEqual('>=6.0.2');
  expect(sourceManifest.peerDependencies?.postcss).toEqual('>=8.5.34');
  expect(sourceManifest.peerDependenciesMeta?.typescript?.optional).toEqual(true);
  expect(sourceManifest.peerDependenciesMeta?.postcss?.optional).toEqual(true);

  const packed: Record<string, unknown> = {};
  applyPackedDependencyPolicy(
    packed,
    {
      '@preact/signals-core': '>=1.12.1',
      postcss: '>=8.5.34',
      typescript: 'npm:@typescript/typescript6@>=6.0.2',
    },
    sourceManifest,
  );
  const manifest = packed as {
    dependencies: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  };
  expect(manifest.dependencies).toEqual({ '@preact/signals-core': '>=1.12.1' });
  expect(manifest.peerDependencies?.typescript).toEqual('>=6.0.2');
  expect(manifest.peerDependencies?.postcss).toEqual('>=8.5.34');
  expect(manifest.peerDependenciesMeta?.typescript?.optional).toEqual(true);
  expect(manifest.peerDependenciesMeta?.postcss?.optional).toEqual(true);
});

test('packed Element compiler internals load TypeScript and PostCSS through lazy adapters', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-packed-peer-rewrite-'));
  try {
    const internal = join(root, 'src/_compiler/internal');
    const compiler = join(internal, 'compiler');
    await mkdir(compiler, { recursive: true });
    await writeFile(
      join(internal, 'typescript.js'),
      'import ts from "typescript";\nexport default ts;\n',
    );
    await writeFile(join(internal, 'optional-typescript.js'), 'export default {};\n');
    await writeFile(
      join(internal, 'postcss.js'),
      'import postcss from "postcss";\nexport { postcss };\n',
    );
    await writeFile(
      join(compiler, 'module.js'),
      'import ts from "typescript";\nexport const make = () => ts.createSourceFile("a", "b", 0);\n',
    );
    const count = rewriteOptionalPeerRuntimeImports(root);
    expect(count).toBe(2);
    expect(await readFile(join(compiler, 'module.js'), 'utf8')).toContain(
      'import ts from "../optional-typescript.js";',
    );
    expect(await readFile(join(internal, 'postcss.js'), 'utf8')).toContain(
      'import postcss from "postcss";',
    );
    expect(await readFile(join(internal, 'typescript.js'), 'utf8')).toBe(
      'export { default } from "./optional-typescript.js";\n',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
