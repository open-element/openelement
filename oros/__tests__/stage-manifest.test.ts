import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { parseTarGz } from '../../tools/lib/tarball-inspect.ts';
import {
  PUBLISHED_DEPENDENCY_FIELDS,
  assertNoWorkspaceProtocol,
  readWorkspacePackageVersions,
  rewriteWorkspaceProtocol,
} from '../scripts/stage-manifest.js';

const repoRoot = resolve(import.meta.dirname, '../..');
const orosRoot = join(repoRoot, 'oros');

const VERSIONS = new Map([
  ['@openelement/element', '1.2.3'],
  ['@openelement/router', '4.5.6'],
  ['@openelement/icon', '7.8.9'],
]);

test('workspace protocol dependencies become published ranges over workspace versions', () => {
  const manifest = {
    name: '@openelement/oros',
    version: '0.2.2',
    dependencies: { '@openelement/element': 'workspace:*', external: '^1.0.0' },
    optionalDependencies: { '@openelement/router': 'workspace:^' },
    peerDependencies: { '@openelement/icon': 'workspace:~' },
  };
  const published = rewriteWorkspaceProtocol(manifest, VERSIONS);
  expect(published).toEqual({
    name: '@openelement/oros',
    version: '0.2.2',
    dependencies: { '@openelement/element': '>=1.2.3', external: '^1.0.0' },
    optionalDependencies: { '@openelement/router': '^4.5.6' },
    peerDependencies: { '@openelement/icon': '~7.8.9' },
  });
  expect(PUBLISHED_DEPENDENCY_FIELDS).toEqual([
    'dependencies',
    'optionalDependencies',
    'peerDependencies',
  ]);
  expect(JSON.stringify(published)).not.toContain('workspace:');
  expect(JSON.stringify(manifest)).toContain('workspace:*');
});

test('unknown packages, unsupported ranges and stray workspace fields fail closed', () => {
  expect(() =>
    rewriteWorkspaceProtocol({ dependencies: { '@openelement/missing': 'workspace:*' } }, VERSIONS),
  ).toThrow(/@openelement\/missing.*no valid workspace package version/);
  expect(() =>
    rewriteWorkspaceProtocol(
      { dependencies: { '@openelement/element': 'workspace:>=1.0.0' } },
      VERSIONS,
    ),
  ).toThrow(/unsupported workspace range/);
  expect(() =>
    rewriteWorkspaceProtocol(
      {
        dependencies: { '@openelement/element': 'workspace:*' },
        devDependencies: { stray: 'workspace:*' },
      },
      VERSIONS,
    ),
  ).toThrow(/still contains a workspace protocol/);
  expect(() => assertNoWorkspaceProtocol({ dependencies: { x: 'workspace:*' } })).toThrow(
    /still contains a workspace protocol/,
  );
  expect(() => assertNoWorkspaceProtocol({ dependencies: { x: '>=1.0.0' } })).not.toThrow();
});

test('workspace package versions are read from package roots and workspace groups', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-workspace-versions-'));
  try {
    await mkdir(join(root, 'packages', 'element'), { recursive: true });
    await writeFile(
      join(root, 'packages', 'element', 'package.json'),
      JSON.stringify({ name: '@openelement/element', version: '1.2.3' }),
    );
    await mkdir(join(root, 'oros'), { recursive: true });
    await writeFile(
      join(root, 'oros', 'package.json'),
      JSON.stringify({ name: '@openelement/oros', version: '0.2.2' }),
    );
    await mkdir(join(root, 'tools', 'release'), { recursive: true });
    await writeFile(
      join(root, 'tools', 'release', 'package.json'),
      JSON.stringify({
        name: '@openelement/tools-release',
        version: '1.0.0-beta.3',
        private: true,
      }),
    );
    const versions = await readWorkspacePackageVersions(root);
    expect(versions.get('@openelement/element')).toBe('1.2.3');
    expect(versions.get('@openelement/oros')).toBe('0.2.2');
    expect(versions.get('@openelement/tools-release')).toBe('1.0.0-beta.3');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the real workspace exposes the current element version', async () => {
  const element = JSON.parse(
    await readFile(join(repoRoot, 'packages', 'element', 'package.json'), 'utf8'),
  ) as { version: string };
  const versions = await readWorkspacePackageVersions(repoRoot);
  expect(versions.get('@openelement/element')).toBe(element.version);
});

test('stage.js packs an Oros tarball whose manifest has no workspace protocol', async () => {
  const destination = await mkdtemp(join(tmpdir(), 'oros-stage-pack-'));
  try {
    execFileSync(process.execPath, [join(orosRoot, 'scripts', 'stage.js'), destination], {
      cwd: repoRoot,
      stdio: 'pipe',
      timeout: 120_000,
    });
    const archives = (await readdir(destination)).filter((name) => name.endsWith('.tgz'));
    expect(archives).toHaveLength(1);
    const orosManifest = JSON.parse(await readFile(join(orosRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(archives[0]).toBe(`openelement-oros-${orosManifest.version}.tgz`);

    const entries = await parseTarGz(await readFile(join(destination, archives[0]!)));
    const metadata = entries.find((entry) => entry.path === 'package/package.json');
    expect(metadata).toBeDefined();
    const published = JSON.parse(new TextDecoder().decode(metadata!.data)) as {
      dependencies?: Record<string, string>;
      devDependencies?: unknown;
      scripts?: unknown;
    };
    const element = JSON.parse(
      await readFile(join(repoRoot, 'packages', 'element', 'package.json'), 'utf8'),
    ) as { version: string };
    expect(published.dependencies?.['@openelement/element']).toBe(`>=${element.version}`);
    expect(JSON.stringify(published)).not.toContain('workspace:');
    expect(published.devDependencies).toBeUndefined();
    expect(published.scripts).toBeUndefined();
    expect(entries.some((entry) => entry.path === 'package/dist/theme/theme.css')).toBe(true);
    expect(
      entries.some((entry) => entry.path === 'package/dist/starter-templates/oros.config.mjs'),
    ).toBe(true);
  } finally {
    await rm(destination, { recursive: true, force: true });
  }
}, 180_000);
