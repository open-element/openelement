import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createDeterministicTarGz } from '../lib/deterministic-tar.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { readPackages, releasePublishOrder } from '../lib/package-graph.ts';
import { runCaptured } from '../lib/node-command.ts';
import { assertPackedDryRun, cleanPackedSource, packedDryRunDigest } from './packed-dry-run.ts';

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
    await rm(root, { recursive: true, force: true });
  }
});
