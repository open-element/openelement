import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { inc } from 'semver';
import { expect, test } from 'vitest';
import { OROS_DIR, PACKAGE_VERSION } from '../lib/release-roster.ts';
import { dryRunOros } from './oros-dry-run.ts';

test('Oros prepares a patch and a coincident version without a framework checkout', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-release-'));
  const source = resolve(import.meta.dirname, '../..', OROS_DIR);
  const dir = join(root, OROS_DIR);
  try {
    await cp(source, dir, {
      recursive: true,
      filter: (path) => basename(path) !== 'node_modules' && !path.endsWith('.tgz'),
    });
    await symlink(join(source, 'node_modules'), join(dir, 'node_modules'), 'junction');
    const manifest = join(dir, 'package.json');
    const pkg = JSON.parse(await readFile(manifest, 'utf8'));
    for (const version of [inc(pkg.version.split('-')[0], 'patch'), PACKAGE_VERSION]) {
      await writeFile(manifest, JSON.stringify({ ...pkg, version }));
      await writeFile(join(dir, 'CHANGELOG.md'), '## ' + version);
      const receipt = await dryRunOros(root);
      expect(receipt).toMatchObject({
        name: pkg.name,
        version,
        integrity: expect.stringMatching(/^sha512-/),
      });
      if (version !== PACKAGE_VERSION) expect(receipt.tag).toBe('latest');
      if (version?.startsWith('1.0.0-alpha.')) expect(receipt.tag).toBe('alpha');
    }
    await writeFile(join(dir, 'CHANGELOG.md'), '');
    await expect(dryRunOros(root)).rejects.toThrow('CHANGELOG.md');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
