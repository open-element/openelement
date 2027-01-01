import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import {
  checkReleaseConsistency,
  RELEASES_CATALOG_PATH,
} from '../repo/check-release-consistency.ts';
import {
  CREATE_VERSION_PATH,
  maturityFor,
  PACKAGE_MANIFEST_PATHS,
  parseStampArgs,
  PRIVATE_PACKAGE_MANIFEST_PATHS,
  PRIVATE_MANIFEST_PATHS,
  README_PATHS,
  RELEASE_STATE_PATH,
  stampReleaseVersion,
} from './stamp-release-version.ts';
import { renderReleasesCatalog } from './generate-releases-catalog.ts';

const CURRENT = '1.0.0-beta.1';
const TARGET = '1.0.0-beta.2';
const UNTOUCHED = ['CHANGELOG.md', 'www/content/releases.json'];
const repoRoot = resolve(import.meta.dirname, '../..');
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots.length = 0;
});

/** Minimal fixture tree; only the mechanical stamps and untouched probes. */
function fixtureFiles(current = CURRENT): Record<string, string> {
  const files: Record<string, string> = {
    [RELEASE_STATE_PATH]: `${JSON.stringify(
      {
        schemaVersion: 4,
        sourceVersion: current,
        activeTarget: `v${current}`,
        maturity: maturityFor(current),
        registry: { source: 'registry.npmjs.org', verifiedAt: '2026-12-15' },
        packages: RETAINED_PACKAGE_NAMES.map((name) => ({
          name,
          status: 'published',
          registry: { alpha: '1.0.0-alpha.20', latest: '1.0.0-alpha.20' },
        })),
        latestPrerelease: { version: '1.0.0-alpha.20', state: 'complete' },
      },
      null,
      2,
    )}\n`,
    [CREATE_VERSION_PATH]: `/** fixture */\nexport const CREATE_VERSION = '${current}';\nexport const OTHER = 'keep';\n`,
    [README_PATHS.en]:
      '# OpenElement\n\n## Preview the source checkout\n\n' +
      `This checkout previews \`${current}\` from source. Keep this text.\n`,
    [README_PATHS.zh]:
      '# OpenElement\n\n## 预览当前源码\n\n' + `当前源码预览的是 \`${current}\`。保留这段文字。\n`,
    'CHANGELOG.md': `# Changelog\n\n## ${current}\n\nAuthored notes stay.\n`,
    'www/content/releases.json': `${JSON.stringify({ latest: '1.0.0-alpha.20', packages: {} }, null, 2)}\n`,
  };
  for (const path of PACKAGE_MANIFEST_PATHS) {
    files[path] = `${JSON.stringify({ name: path, private: false, version: current }, null, 2)}\n`;
  }
  for (const path of PRIVATE_PACKAGE_MANIFEST_PATHS) {
    files[path] = `${JSON.stringify({ name: path, private: true, version: current }, null, 2)}\n`;
  }
  for (const path of PRIVATE_MANIFEST_PATHS) {
    files[path] = `${JSON.stringify({ name: path, private: true, version: current }, null, 2)}\n`;
  }
  return files;
}

async function makeRoot(overrides: Record<string, string | undefined> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-release-stamp-'));
  roots.push(root);
  for (const [path, content] of Object.entries({ ...fixtureFiles(), ...overrides })) {
    if (content === undefined) continue;
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content, 'utf8');
  }
  return root;
}

async function snapshot(root: string): Promise<Record<string, string>> {
  const paths = [...Object.keys(fixtureFiles()), ...UNTOUCHED];
  return Object.fromEntries(
    await Promise.all(paths.map(async (path) => [path, await readFile(join(root, path), 'utf8')])),
  );
}

async function readJson(root: string, path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(root, path), 'utf8')) as Record<string, unknown>;
}

describe('maturityFor', () => {
  test.each([
    ['1.0.0-alpha.20', 'alpha'],
    ['1.0.0-beta.1', 'beta'],
    ['1.0.0-rc.1', 'rc'],
    ['1.0.0', 'stable'],
  ] as const)('%s -> %s', (version, maturity) => {
    expect(maturityFor(version)).toBe(maturity);
  });

  test.each(['v1.0.0-beta.1', '1.0.0-beta.1+build.1', '1.0.0-next.1', ' 1.0.0-beta.1'])(
    'rejects %j',
    (version) => {
      expect(() => maturityFor(version)).toThrow(/Invalid semver version|Unsupported prerelease/);
    },
  );
});

describe('parseStampArgs', () => {
  test('defaults to dry-run and accepts --write and --root=', () => {
    expect(parseStampArgs(['1.0.0-beta.2', '--root=/tmp/x'], '/default')).toEqual({
      version: '1.0.0-beta.2',
      write: false,
      root: '/tmp/x',
    });
    expect(parseStampArgs(['--write', '1.0.0-beta.2'], '/default')).toEqual({
      version: '1.0.0-beta.2',
      write: true,
      root: '/default',
    });
    expect(() => parseStampArgs([], '/default')).toThrow(/missing <version>/);
    expect(() => parseStampArgs(['1.0.0-beta.2', '--bogus'], '/default')).toThrow(/unknown option/);
    expect(() => parseStampArgs(['1.0.0-beta.2', 'extra'], '/default')).toThrow(
      /unexpected extra argument/,
    );
    expect(() => parseStampArgs(['1.0.0-beta.2', '--root='], '/default')).toThrow(
      /--root requires a directory/,
    );
  });
});

describe('dry-run and write', () => {
  test('dry-run is the default and writes nothing', async () => {
    const root = await makeRoot();
    const before = await snapshot(root);
    const result = await stampReleaseVersion(root, TARGET);
    expect(result).toMatchObject({
      version: TARGET,
      maturity: 'beta',
      written: [],
    });
    expect(result.changes).toHaveLength(13);
    expect(new Set(result.changes.map((change) => change.path)).size).toBe(12);
    expect(await snapshot(root)).toEqual(before);
  });

  test('--write updates only the mechanical stamps and preserves everything else', async () => {
    const root = await makeRoot();
    const before = await snapshot(root);
    const result = await stampReleaseVersion(root, TARGET, { write: true });
    expect(result.written).toHaveLength(12);

    for (const path of [
      ...PACKAGE_MANIFEST_PATHS,
      ...PRIVATE_PACKAGE_MANIFEST_PATHS,
      ...PRIVATE_MANIFEST_PATHS,
    ]) {
      const manifest = await readJson(root, path);
      expect(manifest.version, path).toBe(TARGET);
      expect(manifest.name, path).toBe(path);
    }
    expect(await readFile(join(root, CREATE_VERSION_PATH), 'utf8')).toBe(
      `/** fixture */\nexport const CREATE_VERSION = '${TARGET}';\nexport const OTHER = 'keep';\n`,
    );

    const state = await readJson(root, RELEASE_STATE_PATH);
    const beforeState = JSON.parse(before[RELEASE_STATE_PATH]!) as Record<string, unknown>;
    expect(state.sourceVersion).toBe(TARGET);
    expect(state.activeTarget).toBe(`v${TARGET}`);
    expect(state.maturity).toBe('beta');
    for (const field of ['packages', 'registry', 'latestPrerelease']) {
      expect(state[field]).toEqual(beforeState[field]);
    }

    expect(await readFile(join(root, README_PATHS.en), 'utf8')).toBe(
      before[README_PATHS.en]!.replace(CURRENT, TARGET),
    );
    expect(await readFile(join(root, README_PATHS.zh), 'utf8')).toBe(
      before[README_PATHS.zh]!.replace(CURRENT, TARGET),
    );
    for (const path of UNTOUCHED) {
      expect(await readFile(join(root, path), 'utf8'), path).toBe(before[path]);
    }
  });

  test('an already-current tree produces no changes and writes nothing', async () => {
    const root = await makeRoot();
    const before = await snapshot(root);
    const result = await stampReleaseVersion(root, CURRENT, { write: true });
    expect(result.changes).toEqual([]);
    expect(result.written).toEqual([]);
    expect(await snapshot(root)).toEqual(before);
  });

  test.each([
    ['1.0.0-rc.1', 'rc'],
    ['1.0.0', 'stable'],
  ] as const)('target %s records maturity %s', async (version, maturity) => {
    const root = await makeRoot();
    const result = await stampReleaseVersion(root, version, { write: true });
    expect(result.maturity).toBe(maturity);
    expect(await readJson(root, RELEASE_STATE_PATH)).toMatchObject({
      sourceVersion: version,
      activeTarget: `v${version}`,
      maturity,
    });
  });
});

describe('fail closed', () => {
  test.each(['v1.0.0-beta.2', '1.0.0-beta.2+build.1', '1.0.0-next.1'] as const)(
    'invalid target %s is rejected before any write',
    async (version) => {
      const root = await makeRoot();
      const before = await snapshot(root);
      await expect(stampReleaseVersion(root, version, { write: true })).rejects.toThrow(
        /Invalid semver version|Unsupported prerelease channel/,
      );
      expect(await snapshot(root)).toEqual(before);
    },
  );

  test('a missing stamped file fails closed', async () => {
    const root = await makeRoot({ 'www/package.json': undefined });
    const error = await stampReleaseVersion(root, TARGET, { write: true }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/www\/package\.json: missing required file/);
    expect(((error as Error).cause as NodeJS.ErrnoException).code).toBe('ENOENT');
    expect((await readJson(root, 'packages/router/package.json')).version).toBe(CURRENT);
  });

  test('invalid JSON fails closed and keeps the SyntaxError as cause', async () => {
    const root = await makeRoot({ 'www/package.json': '{"name":"www"\n' });
    const error = await stampReleaseVersion(root, TARGET, { write: true }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/www\/package\.json: invalid JSON/);
    expect((error as Error).cause).toBeInstanceOf(SyntaxError);
    expect((await readJson(root, 'packages/router/package.json')).version).toBe(CURRENT);
  });

  test('a missing private package manifest fails closed', async () => {
    const root = await makeRoot({ 'packages/compiler/package.json': undefined });
    await expect(stampReleaseVersion(root, TARGET, { write: true })).rejects.toThrow(
      /packages\/compiler\/package\.json: missing required file/,
    );
    expect((await readJson(root, 'packages/router/package.json')).version).toBe(CURRENT);
  });

  test.each([
    [
      'manifest version',
      { 'www/package.json': '{"name":"www"}\n' },
      /www\/package\.json: missing version stamp/,
    ],
    [
      'CREATE_VERSION',
      { [CREATE_VERSION_PATH]: 'export const OTHER = 1;\n' },
      /version\.ts: missing CREATE_VERSION stamp/,
    ],
    [
      'release-state maturity',
      {
        [RELEASE_STATE_PATH]: JSON.stringify({
          sourceVersion: CURRENT,
          activeTarget: `v${CURRENT}`,
        }),
      },
      /release-state\.json: missing maturity stamp/,
    ],
    [
      'README preview line',
      { [README_PATHS.en]: '# OpenElement\n\nNothing here.\n' },
      /README\.md: missing source-preview line/,
    ],
  ] as const)('missing %s fails closed', async (_label, overrides, error) => {
    const root = await makeRoot(overrides);
    await expect(stampReleaseVersion(root, TARGET, { write: true })).rejects.toThrow(error);
    expect((await readJson(root, 'packages/router/package.json')).version).toBe(CURRENT);
  });

  test.each([
    [
      'CREATE_VERSION',
      {
        [CREATE_VERSION_PATH]:
          `export const CREATE_VERSION = '${CURRENT}';\n` +
          `export const CREATE_VERSION = '${CURRENT}';\n`,
      },
      /duplicate \(2\) CREATE_VERSION stamp/,
    ],
    [
      'README preview lines',
      {
        [README_PATHS.en]:
          '# README\n\n' +
          `This checkout previews \`${CURRENT}\` from source.\n` +
          `Another preview source line names \`${CURRENT}\`.\n`,
      },
      /duplicate source-preview line/,
    ],
  ] as const)('duplicate %s fails closed', async (_label, overrides, error) => {
    const root = await makeRoot(overrides);
    await expect(stampReleaseVersion(root, TARGET, { write: true })).rejects.toThrow(error);
  });

  test('preview links that are not the source-preview line do not block stamping', async () => {
    const root = await makeRoot({
      [README_PATHS.en]:
        '# OpenElement\n\n' +
        '- **Server & Edge**: See [Build and preview](https://openelement.org/start/getting-started/#build-and-preview).\n\n' +
        '## Preview the source checkout\n\n' +
        `This checkout previews \`${CURRENT}\` from source. Keep this text.\n`,
      [README_PATHS.zh]:
        '# OpenElement\n\n' +
        '- **服务端与边缘运行时**：详见[构建与预览](https://openelement.org/zh/start/getting-started/#构建与预览)。\n\n' +
        '## 预览当前源码\n\n' +
        `当前源码预览的是 \`${CURRENT}\`。保留这段文字。\n`,
    });
    const result = await stampReleaseVersion(root, TARGET);
    expect(
      result.changes
        .filter((change) => change.field === 'source-preview')
        .map((change) => [change.path, change.before, change.after]),
    ).toEqual([
      [README_PATHS.en, CURRENT, TARGET],
      [README_PATHS.zh, CURRENT, TARGET],
    ]);
    expect(result.changes).toHaveLength(13);
  });

  test('the real repository READMEs stamp cleanly in dry-run', async () => {
    const result = await stampReleaseVersion(repoRoot, '9.9.9');
    expect(result.written).toEqual([]);
    expect(
      result.changes
        .filter((change) => change.field === 'source-preview')
        .map((change) => change.path),
    ).toEqual([README_PATHS.en, README_PATHS.zh]);
    expect(
      result.changes.filter(
        (change) =>
          change.field === 'version' && /^packages\/[^/]+\/package\.json$/u.test(change.path),
      ),
    ).toHaveLength(5);
  });
});

describe('release stamp integration', () => {
  test('stamp, authored changelog and regenerated records keep release consistency green', async () => {
    const root = await makeRoot();
    await stampReleaseVersion(root, TARGET, { write: true });

    // CONTRIBUTING step 2: authored CHANGELOG heading.
    const changelogPath = join(root, 'CHANGELOG.md');
    const changelog = await readFile(changelogPath, 'utf8');
    expect(changelog).toContain(`## ${CURRENT}`);
    await writeFile(changelogPath, changelog.replace(`## ${CURRENT}`, `## ${TARGET}`));

    // generate:all projects the generated releases catalog from release-state.
    const state = JSON.parse(await readFile(join(root, RELEASE_STATE_PATH), 'utf8'));
    await writeFile(join(root, RELEASES_CATALOG_PATH), renderReleasesCatalog(state));

    const files = Object.fromEntries(
      await Promise.all(
        Object.keys(fixtureFiles()).map(async (path) => [
          path,
          await readFile(join(root, path), 'utf8'),
        ]),
      ),
    );
    const report = checkReleaseConsistency(files);
    expect(report.violations).toEqual([]);
    expect(report.sourceVersion).toBe(TARGET);
  });
});

describe('CLI', () => {
  test('defaults to dry-run, applies with --write and reports invalid input', async () => {
    const root = await makeRoot();
    const script = fileURLToPath(new URL('./stamp-release-version.ts', import.meta.url));
    const before = await snapshot(root);
    const dry = spawnSync(process.execPath, [script, TARGET, `--root=${root}`], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(dry.status, dry.stderr).toBe(0);
    expect(dry.stdout).toContain('dry-run');
    expect(dry.stdout).toContain(`www/package.json: version ${CURRENT} -> ${TARGET}`);
    expect(await snapshot(root)).toEqual(before);

    const applied = spawnSync(process.execPath, [script, TARGET, '--write', `--root=${root}`], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(applied.status, applied.stderr).toBe(0);
    expect(applied.stdout).toContain('applied 13 change(s) in 12 file(s)');
    expect((await readJson(root, 'www/package.json')).version).toBe(TARGET);
    expect((await readJson(root, 'packages/compiler/package.json')).version).toBe(TARGET);
    expect(await readFile(join(root, 'CHANGELOG.md'), 'utf8')).toBe(before['CHANGELOG.md']);

    const invalid = spawnSync(process.execPath, [script, 'v1.0.0-beta.2', `--root=${root}`], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain('stamp-release-version: Invalid semver version');
  });
});
