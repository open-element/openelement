import {
  readPackages,
  releasePublishOrder,
  tarballPath,
  type PackageInfo,
} from '../lib/package-graph.ts';
import { runCaptured } from '../lib/node-command.ts';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createDeterministicTarGz } from '../lib/deterministic-tar.ts';
import { expect, test, vi } from 'vitest';
import {
  assertPackedDryRun,
  cleanPackedSource,
  packedDryRunDigest,
  type PackedCandidate,
  alreadyPublished,
  planPackedPublish,
  registryIntegrity,
  readPackedCandidate,
} from './publish-npm-candidate.ts';
import { NpmViewError } from './npm-release-verifier.ts';
import { publishPackedRelease, type PackedReleaseIo } from './publish-npm-coordinator.ts';
import { qualifyPublishedSubset } from './published-consumer-subset.ts';
import { restorePrepublishEvidence } from './publish-npm-tags.ts';

const version = '1.0.0-alpha.19';
const previous = '1.0.0-alpha.18';
const protocol = '@openelement/protocol';
const router = '@openelement/router';
const integrity = 'sha512-' + 'A'.repeat(86) + '==';
const candidates: PackedCandidate[] = [
  { manifest: { name: router, version, dependencies: { [protocol]: version } }, integrity },
  { manifest: { name: protocol, version }, integrity },
];

test('dependency admission uses the final archive manifest and its compressed bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-test-npm-pack-'));
  try {
    const pkg = { name: router, version, dir };
    const manifest = {
      name: router,
      version,
      peerDependencies: { [protocol]: version, '@openelement/compiler': version },
      peerDependenciesMeta: { '@openelement/compiler': { optional: true } },
    };
    const archive = await createDeterministicTarGz([
      { path: 'package/package.json', data: new TextEncoder().encode(JSON.stringify(manifest)) },
    ]);
    await writeFile(tarballPath(pkg), archive);
    const candidate = await readPackedCandidate(pkg);
    expect(candidate).toEqual({
      manifest,
      integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64'),
    });
    await expect(planPackedPublish([candidate], () => Promise.resolve([]))).rejects.toThrow(
      `${protocol}@${version}`,
    );
    await expect(
      planPackedPublish([candidate], (name) => {
        expect(name).toBe(protocol);
        return Promise.resolve([version]);
      }),
    ).resolves.toEqual(new Map([[router, []]]));
    // The deterministic writer rejects duplicates. Replay its member before the end blocks.
    const tar = gunzipSync(archive);
    await writeFile(tarballPath(pkg), gzipSync(Buffer.concat([tar.subarray(0, 1024), tar])));
    await expect(readPackedCandidate(pkg)).rejects.toThrow('duplicate archive member');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function writeInstalledManifest(cwd: string, name: string): Promise<void> {
  const path = join(cwd, 'node_modules', name, 'package.json');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ name, version }));
}

test('subset qualification installs exact verified versions outside the checkout', async () => {
  await qualifyPublishedSubset(version, ['protocol', 'router'], async (cmd, args, cwd) => {
    expect(cmd).toBe('npm');
    expect(args).toContain('--ignore-scripts');
    expect(cwd?.startsWith(process.cwd())).toBe(false);
    const installedFrom = JSON.parse(await readFile(join(cwd!, 'package.json'), 'utf8'));
    expect(installedFrom.dependencies).toEqual({ [protocol]: version, [router]: version });
    await Promise.all(
      Object.keys(installedFrom.dependencies).map((name) => writeInstalledManifest(cwd!, name)),
    );
    return { success: true, output: '' };
  });
  await expect(
    qualifyPublishedSubset(version, ['protocol'], () =>
      Promise.resolve({ success: false, output: 'missing hard dependency' }),
    ),
  ).rejects.toThrow('missing hard dependency');
});

test('the manifest dependency must be selected or available from npm', async () => {
  await expect(
    planPackedPublish(candidates.slice(0, 1), () => Promise.resolve([previous])),
  ).rejects.toThrow('must already be published or included');
  await expect(
    planPackedPublish(candidates.slice(0, 1), () => Promise.resolve([version])),
  ).resolves.toEqual(new Map([[router, []]]));
  await expect(planPackedPublish(candidates, () => Promise.resolve([]))).resolves.toEqual(
    new Map([
      [protocol, []],
      [router, [protocol]],
    ]),
  );
});

test('only a registry E404 permits a version upload', async () => {
  await expect(
    registryIntegrity(protocol, version, () =>
      Promise.reject(new NpmViewError('npm error code E404', true)),
    ),
  ).resolves.toBeNull();
  await expect(
    registryIntegrity(protocol, version, () =>
      Promise.reject(new NpmViewError('npm error code E403', false)),
    ),
  ).rejects.toThrow('E403');
  await expect(
    registryIntegrity(protocol, version, () => Promise.resolve('an unexpected response')),
  ).rejects.toThrow('did not return SHA-512 integrity');
});

function fakeRegistry(initial: readonly string[] = []) {
  const uploaded = new Map(initial.map((name) => [name, integrity]));
  const tags: Record<string, Record<string, string>> = Object.fromEntries(
    candidates.map(({ manifest }) => [
      manifest.name,
      { latest: uploaded.has(manifest.name) ? version : previous, alpha: previous },
    ]),
  );
  const writes: string[] = [];
  const packages = candidates.map(({ manifest }) => ({ ...manifest }) as PackageInfo);
  const io: PackedReleaseIo = {
    queryIntegrity: (name) => Promise.resolve(uploaded.get(name) ?? null),
    queryRegistry: (name) =>
      Promise.resolve({
        distTags: { ...tags[name] },
        versions: uploaded.has(name) ? [previous, version] : [previous],
      }),
    query: (specifier, field) => {
      const name = specifier.split('@').slice(0, 2).join('@');
      switch (field) {
        case 'versions':
          return Promise.resolve(
            JSON.stringify([previous, ...(uploaded.has(name) ? [version] : [])]),
          );
        case 'dist.integrity':
          return Promise.resolve(uploaded.get(name) ?? '');
        case 'version':
          return Promise.resolve(uploaded.has(name) ? version : '');
        case 'dist-tags.latest':
          return Promise.resolve(tags[name]!.latest!);
        case 'dist-tags.alpha':
          return Promise.resolve(tags[name]!.alpha!);
        default:
          throw new Error(`unexpected query ${specifier} ${field}`);
      }
    },
    publishedVersions: () => Promise.resolve([previous]),
    upload: (pkg) => {
      uploaded.set(pkg.name, integrity);
      tags[pkg.name]!.latest = version;
      writes.push(`upload ${pkg.name}`);
      return Promise.resolve();
    },
    moveTag: (name, target, tag) => {
      tags[name]![tag] = target;
      writes.push(`${tag} ${name}`);
      return Promise.resolve();
    },
    sha: () => Promise.resolve('candidate-sha'),
    tree: () => Promise.resolve('candidate-tree'),
    tarballHash: () => Promise.resolve('tarball-sha256'),
    writeReceipt: () => Promise.resolve(),
    log: () => {},
    delaysMs: [0],
  };
  return { io, uploaded, writes, tags, packages };
}

test.each([[protocol], [protocol, router]])(
  'resuming verified uploads repairs aliases and re-verifies every selected package (%j)',
  async (...initial) => {
    const { io, writes, packages } = fakeRegistry(initial);
    const receipt = await publishPackedRelease(packages, candidates, io);
    expect(receipt.result).toBe('published');
    expect(receipt.sha).toBe('candidate-sha');
    expect(receipt.packages.map(({ name, verified }) => [name, verified])).toEqual([
      [protocol, true],
      [router, true],
    ]);
    expect(writes).toEqual([
      ...(initial.includes(router) ? [] : [`upload ${router}`]),
      `alpha ${protocol}`,
      `alpha ${router}`,
    ]);
  },
);

test('unrelated drift, newer tags and incorrect candidate bytes remain release failures', async () => {
  const { io, uploaded, writes, tags, packages } = fakeRegistry([protocol]);
  uploaded.set(protocol, 'different integrity');
  await expect(publishPackedRelease(packages, candidates, io)).rejects.toThrow('integrity differs');
  uploaded.set(protocol, integrity);
  tags[protocol]!.alpha = '1.0.0-alpha.20';
  await expect(publishPackedRelease(packages, candidates, io)).rejects.toThrow('points to newer');
  expect(writes).toEqual([]);

  await expect(
    restorePrepublishEvidence({
      ...recoveryEvidence(),
      observed: {
        distTags: { latest: version, alpha: previous, next: previous },
        versions: [previous, version],
      },
      verifyCandidate: () => Promise.resolve(true),
    }),
  ).rejects.toThrow('dist-tag next');
});

function recoveryEvidence() {
  return {
    entry: {
      name: protocol,
      status: 'published' as const,
      registry: { latest: previous, alpha: previous },
    },
    observed: {
      distTags: { latest: version, alpha: previous },
      versions: [previous, version],
    },
    version,
    document: {
      commonCompleteVersion: null as string | null,
      latestPrerelease: {
        version,
        distTag: 'latest',
        state: 'partial' as const,
        publishedPackages: [router],
        missingPackages: [protocol],
      },
    },
  };
}

test('a verified partial retry restores own tags and an unrecorded prerelease', async () => {
  const options = recoveryEvidence();
  const verifyCandidate = vi.fn(() =>
    alreadyPublished(candidates[1]!, () => Promise.resolve(integrity)),
  );
  await expect(restorePrepublishEvidence({ ...options, verifyCandidate })).resolves.toEqual({
    distTags: options.entry.registry,
    versions: [previous],
  });
  expect(verifyCandidate).toHaveBeenCalledOnce();
  await expect(
    restorePrepublishEvidence({ ...options, verifyCandidate: () => Promise.resolve(false) }),
  ).rejects.toThrow('no verified candidate tarball');
});

test('historical drift still verifies candidate bytes when tags did not change', async () => {
  const options = recoveryEvidence();
  const distTags = options.entry.registry;
  options.observed = { ...options.observed, distTags };
  const verifyCandidate = vi.fn(() =>
    alreadyPublished(candidates[1]!, () => Promise.resolve(integrity)),
  );
  await expect(restorePrepublishEvidence({ ...options, verifyCandidate })).resolves.toEqual({
    distTags,
    versions: [previous],
  });
  expect(verifyCandidate).toHaveBeenCalledOnce();

  await expect(
    restorePrepublishEvidence({
      ...options,
      verifyCandidate: () =>
        alreadyPublished(candidates[1]!, () => Promise.resolve('different integrity')),
    }),
  ).rejects.toThrow('integrity differs from candidate tarball');
});

test('a verified stable retry preserves the pre-publish stable intersection', async () => {
  const options = recoveryEvidence();
  const nextStable = '1.1.0';
  const olderStable = '1.0.0';
  options.document.commonCompleteVersion = olderStable;
  const distTags = options.entry.registry;
  const versions = [previous, olderStable, nextStable, '1.2.0-alpha.1'];
  const verifyCandidate = vi.fn(() =>
    alreadyPublished({ ...candidates[1]!, manifest: { name: protocol, version: nextStable } }, () =>
      Promise.resolve(integrity),
    ),
  );
  await expect(
    restorePrepublishEvidence({
      ...options,
      version: nextStable,
      observed: { distTags, versions },
      verifyCandidate,
    }),
  ).resolves.toEqual({ distTags, versions: [previous, olderStable, '1.2.0-alpha.1'] });
  expect(verifyCandidate).toHaveBeenCalledOnce();
  expect(versions).toContain(nextStable);
});

test('a retry preserves versions already recorded by the ledger', async () => {
  const options = recoveryEvidence();
  const verifyCandidate = vi.fn(() => Promise.resolve(true));
  const prior = {
    ...options,
    entry: { ...options.entry, registry: { latest: version, alpha: previous } },
    verifyCandidate,
  };
  await expect(restorePrepublishEvidence(prior)).resolves.toBe(prior.observed);
  expect(verifyCandidate).not.toHaveBeenCalled();

  options.document.latestPrerelease.publishedPackages.push(protocol);
  options.document.latestPrerelease.missingPackages = [];
  await expect(restorePrepublishEvidence({ ...options, verifyCandidate })).resolves.toEqual({
    distTags: options.entry.registry,
    versions: [previous, version],
  });
  expect(verifyCandidate).toHaveBeenCalledOnce();
  verifyCandidate.mockClear();

  const stable = '1.1.0';
  options.document.commonCompleteVersion = stable;
  const stableEvidence = { distTags: options.entry.registry, versions: [previous, stable] };
  await expect(
    restorePrepublishEvidence({
      ...options,
      version: stable,
      observed: stableEvidence,
      verifyCandidate,
    }),
  ).resolves.toBe(stableEvidence);
  expect(verifyCandidate).not.toHaveBeenCalled();
});

function archive(name: string, version: string, body: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return createDeterministicTarGz([
    { path: 'package/package.json', data: encoder.encode(JSON.stringify({ name, version })) },
    { path: 'package/index.js', data: encoder.encode(body) },
  ]);
}

test('a prepacked consumer accepts only the exact archives, order, selection and clean HEAD', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openelement-packed-dry-run-'));
  const git = (...args: string[]): Promise<string> => runCaptured(['git', ...args], { cwd: root });
  try {
    // A scratch repository must use its own index and object store.
    for (const key of Object.keys(process.env))
      if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
    const packagesDir = join(root, 'packages');
    await git('init', '--quiet');
    await writeFile(join(root, '.gitignore'), '*.tgz\n');
    const version = '1.0.0-alpha.19';
    for (const pkg of ['protocol', 'compiler']) {
      const dir = join(packagesDir, pkg);
      const name = `@openelement/${pkg}`;
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name, version }));
      await writeFile(tarballPath({ dir, name, version }), await archive(name, version, pkg));
    }
    await git('add', '.');
    const commit = (...args: string[]) =>
      git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--no-gpg-sign',
        '--no-verify',
        ...args,
      );
    await commit('-qm', 'Pack source');
    const source = await cleanPackedSource(root);
    const packages = releasePublishOrder(await readPackages(packagesDir));
    const digest = await packedDryRunDigest(source, packages);
    await expect(assertPackedDryRun(root, digest)).resolves.toBeUndefined();

    await expect(assertPackedDryRun(root, '')).rejects.toThrow('Missing or invalid');
    for (const differentSelection of [packages.slice(1), packages.toReversed()]) {
      const differentDigest = await packedDryRunDigest(source, differentSelection);
      await expect(assertPackedDryRun(root, differentDigest)).rejects.toThrow('digest differs');
    }

    const pkg = packages[0]!;
    const tarball = tarballPath(pkg);
    const original = await readFile(tarball);
    await rm(tarball);
    await expect(assertPackedDryRun(root, digest)).rejects.toThrow('ENOENT');
    await writeFile(tarball, await archive(pkg.name, version, 'tampered body'));
    await expect(assertPackedDryRun(root, digest)).rejects.toThrow('digest differs');
    await writeFile(tarball, await archive('@openelement/wrong', version, 'tampered name'));
    await expect(assertPackedDryRun(root, digest)).rejects.toThrow(
      'packed manifest does not identify',
    );
    await writeFile(tarball, await archive(pkg.name, '1.0.0-alpha.18', 'tampered version'));
    await expect(assertPackedDryRun(root, digest)).rejects.toThrow(
      'packed manifest does not identify',
    );
    await writeFile(tarball, original);

    const sourceFile = join(root, 'source.js');
    await writeFile(sourceFile, 'tracked by the next checkout');
    await expect(assertPackedDryRun(root, digest)).rejects.toThrow('requires a clean checkout');
    await git('add', 'source.js');
    await commit('-qm', 'New source with same package versions');
    await expect(assertPackedDryRun(root, digest)).rejects.toThrow('digest differs');
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
