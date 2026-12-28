import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import {
  CHANGELOG_PATH,
  checkReleaseConsistency,
  CREATE_VERSION_PATH,
  PACKAGE_MANIFEST_PATHS,
  PRIVATE_PACKAGE_MANIFEST_PATHS,
  PRIVATE_MANIFEST_PATHS,
  readReleaseConsistencyInput,
  RELEASES_CATALOG_PATH,
  RELEASE_STATE_PATH,
  releaseStage,
  UI_MANIFEST_PATH,
} from './check-release-consistency.ts';
import { renderReleasesCatalog } from '../release/generate-releases-catalog.ts';

const CURRENT = '1.0.0-beta.3';
const PREVIOUS = '1.0.0-beta.2';

interface ManifestFixture {
  version: string;
}

interface ReleaseStateFixture {
  sourceVersion: string;
  activeTarget: string;
  maturity: string;
  [key: string]: unknown;
}

/**
 * A complete beta.3 fixture. `registryLatest` only proves that neither the
 * pre-publish nor the post-publish registry shape affects the stamp checks;
 * the catalog is always derived from the state, never hand-written.
 */
function releaseFiles(registryLatest: string): Record<string, string> {
  const state = {
    schemaVersion: 4,
    sourceVersion: CURRENT,
    activeTarget: `v${CURRENT}`,
    maturity: 'beta',
    registry: { source: 'registry.npmjs.org', verifiedAt: '2026-12-15' },
    packages: RETAINED_PACKAGE_NAMES.map((name) => ({
      name,
      status: 'published',
      registry: { alpha: PREVIOUS, latest: registryLatest },
    })),
    latestPrerelease: { version: registryLatest },
  };
  return {
    [RELEASE_STATE_PATH]: JSON.stringify(state, null, 2),
    ...Object.fromEntries(
      PACKAGE_MANIFEST_PATHS.map((path) => [path, JSON.stringify({ version: CURRENT })]),
    ),
    ...Object.fromEntries(
      PRIVATE_PACKAGE_MANIFEST_PATHS.map((path) => [path, JSON.stringify({ version: CURRENT })]),
    ),
    [CREATE_VERSION_PATH]: `export const CREATE_VERSION = '${CURRENT}';\n`,
    ...Object.fromEntries(
      PRIVATE_MANIFEST_PATHS.map((path) => [path, JSON.stringify({ version: CURRENT })]),
    ),
    [UI_MANIFEST_PATH]: JSON.stringify({ version: CURRENT }),
    'README.md':
      '# OpenElement\n\n## Preview the source checkout\n\n' +
      `This checkout previews \`${CURRENT}\` from source. To try a local framework change, ` +
      'run these commands.\n',
    'README.zh.md':
      '# OpenElement\n\n## 预览当前源码\n\n' +
      `当前源码预览的是 \`${CURRENT}\`。如果你改了框架代码，可以在仓库根目录运行以下命令。\n`,
    [CHANGELOG_PATH]: `# Changelog\n\n## ${CURRENT}\n\nRelease notes.\n\n## ${PREVIOUS}\n\nOlder notes.\n`,
    [RELEASES_CATALOG_PATH]: renderReleasesCatalog(state),
  };
}

function prePublishFiles(): Record<string, string> {
  return releaseFiles(PREVIOUS);
}

function postPublishFiles(): Record<string, string> {
  return releaseFiles(CURRENT);
}

function editJson<T>(files: Record<string, string>, path: string, edit: (value: T) => void): void {
  const value = JSON.parse(files[path]!) as T;
  edit(value);
  files[path] = JSON.stringify(value, null, 2);
}

describe('releaseStage', () => {
  test.each([
    ['1.0.0-alpha.20', 'alpha'],
    ['1.0.0-beta.1', 'beta'],
    ['1.0.0-rc.1', 'rc'],
    ['1.0.0', 'stable'],
  ] as const)('%s -> %s', (version, stage) => {
    expect(releaseStage(version)).toBe(stage);
  });
});

describe('passing release stamps', () => {
  test('pre-publish beta.3 passes while registry latest is the previous beta', () => {
    const report = checkReleaseConsistency(prePublishFiles());
    expect(report.violations).toEqual([]);
    expect(report.sourceVersion).toBe(CURRENT);
  });

  test('post-publish beta.3 passes when registry latest is the source version', () => {
    const report = checkReleaseConsistency(postPublishFiles());
    expect(report.violations).toEqual([]);
    expect(report.sourceVersion).toBe(CURRENT);
  });

  test('the checked-in repository is consistent', async () => {
    const files = await readReleaseConsistencyInput(resolve(import.meta.dirname, '../..'));
    const report = checkReleaseConsistency(files);
    expect(report.violations).toEqual([]);
    expect(report.sourceVersion).toBe(CURRENT);
  });
});

describe('version stamp drift', () => {
  test.each([
    ['retained package', 'packages/router/package.json'],
    ['private compiler package', 'packages/compiler/package.json'],
    ['private protocol package', 'packages/protocol/package.json'],
    ['private ui package', 'packages/ui/package.json'],
    ['www member', 'www/package.json'],
    ['tools repo member', 'tools/repo/package.json'],
    ['tools release member', 'tools/release/package.json'],
  ] as const)('stale %s version fails', (_label, path) => {
    const files = prePublishFiles();
    editJson<ManifestFixture>(files, path, (manifest) => {
      manifest.version = PREVIOUS;
    });
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain(path);
    expect(report.violations[0]).toContain(CURRENT);
  });

  test('stale CREATE_VERSION fails', () => {
    const files = prePublishFiles();
    files[CREATE_VERSION_PATH] = `export const CREATE_VERSION = '${PREVIOUS}';\n`;
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('CREATE_VERSION');
    expect(report.violations[0]).toContain(CURRENT);
  });

  test('stale generated UI manifest version fails', () => {
    const files = prePublishFiles();
    editJson<ManifestFixture>(files, UI_MANIFEST_PATH, (manifest) => {
      manifest.version = PREVIOUS;
    });
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('generated-manifest.json');
    expect(report.violations[0]).toContain(CURRENT);
  });

  test('a single run reports every version mismatch', () => {
    const files = prePublishFiles();
    editJson<ManifestFixture>(files, 'www/package.json', (manifest) => {
      manifest.version = PREVIOUS;
    });
    files[UI_MANIFEST_PATH] = JSON.stringify({ version: PREVIOUS });
    files['README.md'] = files['README.md']!.replace(CURRENT, PREVIOUS);
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(3);
    const text = report.violations.join('\n');
    expect(text).toContain('www/package.json');
    expect(text).toContain('generated-manifest.json');
    expect(text).toContain('README.md');
  });
});

describe('README and CHANGELOG drift', () => {
  test.each(['README.md', 'README.zh.md'] as const)(
    'stale source-preview line in %s fails',
    (path) => {
      const files = prePublishFiles();
      files[path] = files[path]!.replace(CURRENT, PREVIOUS);
      const report = checkReleaseConsistency(files);
      expect(report.violations).toHaveLength(1);
      expect(report.violations[0]).toContain(path);
      expect(report.violations[0]).toContain(CURRENT);
    },
  );

  test('a missing source-preview line fails with an actionable message', () => {
    const files = prePublishFiles();
    files['README.md'] = '# OpenElement\n\nNothing about versions here.\n';
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('source-preview line not found');
    expect(report.violations[0]).toContain(CURRENT);
  });

  test('CHANGELOG top release heading drift fails', () => {
    const files = prePublishFiles();
    files[CHANGELOG_PATH] =
      `# Changelog\n\n## ${PREVIOUS}\n\nOlder notes.\n\n## ${CURRENT}\n\nNewer notes.\n`;
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('top release heading');
    expect(report.violations[0]).toContain(`## ${CURRENT}`);
    expect(report.violations[0]).toContain(`## ${PREVIOUS}`);
  });
});

describe('release-state identity drift', () => {
  test('activeTarget must be v + sourceVersion', () => {
    const files = prePublishFiles();
    editJson<ReleaseStateFixture>(files, RELEASE_STATE_PATH, (state) => {
      state.activeTarget = `v${PREVIOUS}`;
    });
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('activeTarget');
    expect(report.violations[0]).toContain(`v${CURRENT}`);
  });

  test('maturity must match the sourceVersion prerelease stage', () => {
    const files = prePublishFiles();
    editJson<ReleaseStateFixture>(files, RELEASE_STATE_PATH, (state) => {
      state.maturity = 'alpha';
    });
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('maturity');
    expect(report.violations[0]).toContain('"beta"');
  });
});

describe('invalid and missing inputs', () => {
  test('a missing required file is reported without throwing', () => {
    const files = prePublishFiles();
    delete files['www/package.json'];
    const report = checkReleaseConsistency(files);
    expect(report.violations).toEqual(['www/package.json: missing required file']);
  });

  test('invalid release-state JSON fails closed', () => {
    const files = prePublishFiles();
    files[RELEASE_STATE_PATH] = '{';
    const report = checkReleaseConsistency(files);
    expect(report.sourceVersion).toBeNull();
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('invalid JSON');
  });

  test('invalid manifest JSON fails with its file path', () => {
    const files = prePublishFiles();
    files[UI_MANIFEST_PATH] = '{';
    const report = checkReleaseConsistency(files);
    expect(report.violations).toEqual([
      expect.stringContaining(`${UI_MANIFEST_PATH}: invalid JSON`),
    ]);
  });
});

describe('generated releases catalog', () => {
  test('a stale catalog fails and names the generator', () => {
    const files = prePublishFiles();
    editJson<{ latest: string }>(files, RELEASES_CATALOG_PATH, (catalog) => {
      catalog.latest = CURRENT;
    });
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain(RELEASES_CATALOG_PATH);
    expect(report.violations[0]).toContain('generate-releases-catalog.ts');
  });

  test('a missing catalog is reported like any other missing projection', () => {
    const files = prePublishFiles();
    delete files[RELEASES_CATALOG_PATH];
    const report = checkReleaseConsistency(files);
    expect(report.violations).toEqual([`${RELEASES_CATALOG_PATH}: missing required file`]);
  });

  test('a catalog cannot be hand-edited to disagree with release-state registry', () => {
    const files = prePublishFiles();
    editJson<{ packages: Record<string, { latest: string }> }>(
      files,
      RELEASES_CATALOG_PATH,
      (catalog) => {
        catalog.packages['@openelement/router']!.latest = CURRENT;
      },
    );
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('stale generated catalog');
  });
});
