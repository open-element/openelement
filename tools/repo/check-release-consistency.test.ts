import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  CHANGELOG_PATH,
  checkReleaseConsistency,
  CREATE_VERSION_PATH,
  PRIVATE_MANIFESTS,
  readReleaseConsistencyInput,
  RELEASE_STATE_PATH,
  RELEASES_CATALOG_PATH,
  releaseStage,
  RETAINED_PACKAGE_MANIFESTS,
  UI_MANIFEST_PATH,
} from './check-release-consistency.ts';

const CURRENT = '1.0.0-beta.1';
const PREVIOUS = '1.0.0-alpha.20';
const VERIFIED_AT = '2026-12-15';

interface PackageState {
  name: string;
  status: 'published' | 'unpublished';
  registry?: { alpha: string; latest: string };
}

interface ReleaseStateFixture {
  sourceVersion: string;
  activeTarget: string;
  maturity: string;
  registry: { source?: string; verifiedAt: string; method?: string };
  packages: PackageState[];
  commonCompleteVersion: string | null;
  latestPrerelease: {
    version: string;
    distTag?: string;
    state?: string;
    publishedPackages?: string[];
    missingPackages?: string[];
  };
}

interface CatalogFixture {
  verifiedAt: string;
  packages: Record<string, { alpha: string; latest: string } | null>;
  latest: string;
  commonCompleteVersion: string | null;
}

interface ManifestFixture {
  version: string;
}

/**
 * A complete beta.1 fixture. `registryLatest` is the version the registry
 * serves on `latest`; pre-publish it is the previous alpha, post-publish it is
 * the sourceVersion itself.
 */
function releaseFiles(registryLatest: string): Record<string, string> {
  const names = Object.keys(RETAINED_PACKAGE_MANIFESTS);
  const state: ReleaseStateFixture & Record<string, unknown> = {
    schemaVersion: 4,
    sourceVersion: CURRENT,
    activeTarget: `v${CURRENT}`,
    nextPlannedTrain: 'not scheduled',
    maturity: 'beta',
    registry: {
      source: 'registry.npmjs.org',
      verifiedAt: VERIFIED_AT,
      method: 'read-only npm view versions + dist-tags',
    },
    packages: names.map((name) => ({
      name,
      status: 'published',
      registry: { alpha: PREVIOUS, latest: registryLatest },
    })),
    commonCompleteVersion: null,
    latestPrerelease: {
      version: registryLatest,
      distTag: 'latest',
      state: 'complete',
      publishedPackages: names,
      missingPackages: [],
    },
  };
  const catalog: CatalogFixture = {
    verifiedAt: VERIFIED_AT,
    packages: Object.fromEntries(
      names.map((name) => [name, { alpha: PREVIOUS, latest: registryLatest }]),
    ),
    latest: registryLatest,
    commonCompleteVersion: null,
  };
  return {
    [RELEASE_STATE_PATH]: JSON.stringify(state, null, 2),
    [RELEASES_CATALOG_PATH]: JSON.stringify(catalog, null, 2),
    ...Object.fromEntries(
      Object.values(RETAINED_PACKAGE_MANIFESTS).map((path) => [
        path,
        JSON.stringify({ version: CURRENT }),
      ]),
    ),
    [CREATE_VERSION_PATH]: `export const CREATE_VERSION = '${CURRENT}';\n`,
    ...Object.fromEntries(
      PRIVATE_MANIFESTS.map((path) => [path, JSON.stringify({ version: CURRENT })]),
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

describe('pre-publish and post-publish shapes', () => {
  test('pre-publish beta.1 passes while registry latest is the previous alpha', () => {
    const report = checkReleaseConsistency(prePublishFiles());
    expect(report.violations).toEqual([]);
    expect(report.sourceVersion).toBe(CURRENT);
  });

  test('post-publish beta.1 passes when registry and catalog latest advance together', () => {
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
  test('stale www version fails', () => {
    const files = prePublishFiles();
    editJson<ManifestFixture>(files, 'www/package.json', (manifest) => {
      manifest.version = PREVIOUS;
    });
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('www/package.json');
    expect(report.violations[0]).toContain(CURRENT);
  });

  test('stale retained package version fails', () => {
    const files = prePublishFiles();
    editJson<ManifestFixture>(
      files,
      RETAINED_PACKAGE_MANIFESTS['@openelement/router'],
      (manifest) => {
        manifest.version = PREVIOUS;
      },
    );
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('packages/router/package.json');
  });

  test('stale tools release version fails', () => {
    const files = prePublishFiles();
    editJson<ManifestFixture>(files, 'tools/release/package.json', (manifest) => {
      manifest.version = PREVIOUS;
    });
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('tools/release/package.json');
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
  test('stale English source-preview line fails', () => {
    const files = prePublishFiles();
    files['README.md'] = files['README.md']!.replace(CURRENT, PREVIOUS);
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('README.md');
    expect(report.violations[0]).toContain(CURRENT);
  });

  test('stale Chinese source-preview line fails', () => {
    const files = prePublishFiles();
    files['README.zh.md'] = files['README.zh.md']!.replace(CURRENT, PREVIOUS);
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain('README.zh.md');
    expect(report.violations[0]).toContain(CURRENT);
  });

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

describe('registry/catalog coherence', () => {
  test('per-package alpha mismatch fails', () => {
    const files = prePublishFiles();
    editJson<CatalogFixture>(files, RELEASES_CATALOG_PATH, (catalog) => {
      catalog.packages['@openelement/router']!.alpha = '1.0.0-alpha.19';
    });
    const report = checkReleaseConsistency(files);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]).toContain(RELEASES_CATALOG_PATH);
    expect(report.violations[0]).toContain('@openelement/router');
    expect(report.violations[0]).toContain('alpha');
  });

  test('per-package latest mismatch fails', () => {
    const files = prePublishFiles();
    editJson<CatalogFixture>(files, RELEASES_CATALOG_PATH, (catalog) => {
      catalog.packages['@openelement/create']!.latest = CURRENT;
    });
    const report = checkReleaseConsistency(files);
    const text = report.violations.join('\n');
    expect(text).toContain('@openelement/create');
    expect(text).toContain('latest');
    expect(text).toContain(RELEASES_CATALOG_PATH);
  });

  test('release-state registry latest drift fails against the catalog and latestPrerelease', () => {
    const files = prePublishFiles();
    editJson<ReleaseStateFixture>(files, RELEASE_STATE_PATH, (state) => {
      state.packages.find((entry) => entry.name === '@openelement/router')!.registry!.latest =
        CURRENT;
    });
    const report = checkReleaseConsistency(files);
    const text = report.violations.join('\n');
    expect(text).toContain('@openelement/router');
    expect(text).toContain('registry.latest');
    expect(text).toContain('latestPrerelease.version');
    expect(text).toContain(RELEASES_CATALOG_PATH);
  });

  test('top-level latest drift fails against latestPrerelease.version and every package latest', () => {
    const files = prePublishFiles();
    editJson<CatalogFixture>(files, RELEASES_CATALOG_PATH, (catalog) => {
      catalog.latest = CURRENT;
    });
    const report = checkReleaseConsistency(files);
    const text = report.violations.join('\n');
    expect(text).toContain('top-level latest');
    expect(text).toContain('latestPrerelease.version');
    expect(text).toContain('@openelement/protocol latest');
    expect(text).toContain('must equal top-level latest');
  });

  test('missing and unexpected packages fail', () => {
    const files = prePublishFiles();
    editJson<ReleaseStateFixture>(files, RELEASE_STATE_PATH, (state) => {
      state.packages = state.packages.filter((entry) => entry.name !== '@openelement/ui');
    });
    const report = checkReleaseConsistency(files);
    const text = report.violations.join('\n');
    expect(text).toContain('packages[] is missing @openelement/ui');
    expect(text).toContain('packages has unexpected @openelement/ui');
  });

  test('missing file and invalid JSON are reported without throwing', () => {
    const missing = prePublishFiles();
    delete missing['www/package.json'];
    expect(checkReleaseConsistency(missing).violations).toEqual([
      'www/package.json: missing required file',
    ]);

    const invalid = prePublishFiles();
    invalid[RELEASE_STATE_PATH] = '{';
    const report = checkReleaseConsistency(invalid);
    expect(report.sourceVersion).toBeNull();
    expect(report.violations[0]).toContain('invalid JSON');
  });
});
