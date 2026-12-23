import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import {
  catalogFromReleaseState,
  RELEASES_CATALOG_PATH,
  RELEASE_STATE_PATH,
  renderReleasesCatalog,
} from './generate-releases-catalog.ts';

const GENERATOR = fileURLToPath(new URL('./generate-releases-catalog.ts', import.meta.url));

function state(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    registry: { verifiedAt: '2026-12-15' },
    packages: [
      {
        name: '@openelement/protocol',
        status: 'published',
        registry: { latest: '1.0.0-beta.1', alpha: '1.0.0-alpha.20' },
      },
      {
        name: '@openelement/element',
        status: 'published',
        registry: { latest: '1.0.0-beta.1', alpha: '1.0.0-alpha.20' },
      },
      { name: '@openelement/unpublished', status: 'unpublished' },
    ],
    latestPrerelease: { version: '1.0.0-beta.1' },
    commonCompleteVersion: null,
    ...overrides,
  };
}

test('projects release-state tags, verifiedAt, latest and unpublished packages', () => {
  const catalog = catalogFromReleaseState(state());
  expect(catalog).toEqual({
    verifiedAt: '2026-12-15',
    packages: {
      '@openelement/protocol': { alpha: '1.0.0-alpha.20', latest: '1.0.0-beta.1' },
      '@openelement/element': { alpha: '1.0.0-alpha.20', latest: '1.0.0-beta.1' },
      '@openelement/unpublished': null,
    },
    latest: '1.0.0-beta.1',
    commonCompleteVersion: null,
  });
  expect(renderReleasesCatalog(state())).toBe(`${JSON.stringify(catalog, null, 2)}\n`);
});

test('rejects a published package whose latest disagrees with the shared latest', () => {
  const broken = state({
    packages: [
      { name: '@openelement/protocol', status: 'published', registry: { latest: '1.0.0-beta.1' } },
      { name: '@openelement/element', status: 'published', registry: { latest: '1.0.0-alpha.20' } },
    ],
  });
  expect(() => catalogFromReleaseState(broken)).toThrow(/disagrees with latestPrerelease/);
});

test('rejects duplicate packages and missing registry identity', () => {
  const duplicate = state({
    packages: [
      { name: '@openelement/a', status: 'published', registry: { latest: '1.0.0-beta.1' } },
      { name: '@openelement/a', status: 'unpublished' },
    ],
  });
  expect(() => catalogFromReleaseState(duplicate)).toThrow(/duplicate package/);
  expect(() => catalogFromReleaseState(state({ registry: {} }))).toThrow(/registry\.verifiedAt/);
});

async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'oe-releases-catalog-'));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('CLI --check accepts a matching catalog and rejects a stale one; writes on default', async () => {
  await withRoot(async (root) => {
    await mkdir(join(root, 'docs/release'), { recursive: true });
    await mkdir(join(root, 'www/content'), { recursive: true });
    await writeFile(join(root, RELEASE_STATE_PATH), `${JSON.stringify(state(), null, 2)}\n`);
    const args = [GENERATOR, '--root=' + root];
    execFileSync(process.execPath, args);
    const written = await readFile(join(root, RELEASES_CATALOG_PATH), 'utf8');
    expect(written).toBe(renderReleasesCatalog(state()));
    expect(execFileSync(process.execPath, [...args, '--check'], { encoding: 'utf8' })).toContain(
      'matches',
    );
    const stale = JSON.parse(written) as { latest: string };
    stale.latest = '1.0.0-alpha.20';
    await writeFile(join(root, RELEASES_CATALOG_PATH), `${JSON.stringify(stale, null, 2)}\n`);
    expect(() => execFileSync(process.execPath, [...args, '--check'], { stdio: 'pipe' })).toThrow(
      /is stale/,
    );
  });
});
