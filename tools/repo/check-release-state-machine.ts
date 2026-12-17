import process from 'node:process';
import {
  readCommonPublishedVersion,
  readDisplayProjection,
  RELEASE_LINE_GENERATED,
  VERSION_SOURCE_WWW,
  wwwReleaseAnchorFailures,
} from '../lib/www-release-anchor.ts';
import { emitSummary } from './checker-io.ts';
import { readdir, readFile } from 'node:fs/promises';

/** The release target must be explicitly admitted before the registry record can advance. */
export const ADMITTED_ACTIVE_TARGET = 'v1.0.0-alpha.20';

/** The admitted train's version, without the `v` tag prefix. */
export const ADMITTED_ACTIVE_VERSION = ADMITTED_ACTIVE_TARGET.slice(1);

/**
 * Fail-closed admission check: the released train a state record names must be
 * THIS admitted train. Returns the failure message, or null when admitted.
 */
export function admittedTargetFailure(activeTarget: unknown): string | null {
  if (activeTarget === ADMITTED_ACTIVE_TARGET) return null;
  return `activeTarget must be the admitted train ${ADMITTED_ACTIVE_TARGET}`;
}

/**
 * Release-state validation (offline) and read-only npm registry drift checking.
 *
 * The tracked `docs/release/release-state.json` records registry truth PER
 * PACKAGE, so a partial state (element/create/ui on 0.43.3 while Router has no
 * 0.43.x) can never again be represented as one shared four-package version.
 *
 * This offline check validates structure, workspace versions, and the Site
 * projection. The release gate checks the live registry through
 * tools/release/registry-drift-check.ts.
 */

type RegistryTags = Record<string, string>;

/**
 * One package's release-state entry. Schema v4 (#1557, owner ruling
 * 2026-10-07): a package awaiting its first publish carries
 * `status: 'unpublished'` and NO registry object — the registry absence is
 * the tracked truth, never a placeholder dist-tag (P6). The release commit
 * that first publishes the package flips it to `'published'` with its real
 * dist-tags.
 */
interface ReleasePackageState {
  name: string;
  status: 'published' | 'unpublished';
  registry?: RegistryTags;
}

export interface ReleaseStateV4 {
  schemaVersion: 4;
  sourceVersion: string;
  activeTarget: string;
  nextPlannedTrain: string;
  maturity: 'alpha' | 'beta' | 'stable';
  packages: ReleasePackageState[];
  /** Newest stable version present in every published package, or null. */
  commonCompleteVersion: string | null;
  latestPrerelease: {
    version: string;
    distTag: string;
    state: 'complete' | 'partial';
    publishedPackages: string[];
    missingPackages: string[];
  };
}

const STABLE_VERSION = /^\d+\.\d+\.\d+$/u;

/** Offline structural + Site-copy validation. Not registry proof. */
export function validateReleaseState(
  state: ReleaseStateV4,
  packageVersions: Map<string, string>,
  releaseLineSource: string,
): string[] {
  const failures: string[] = [];
  if (state.schemaVersion !== 4) failures.push('unsupported release-state schema');
  const names = state.packages.map((entry) => entry.name).sort();
  const manifestNames = [...packageVersions.keys()].sort();
  if (names.join(',') !== manifestNames.join(',')) {
    failures.push(`release-state packages must match workspace packages: ${names.join(',')}`);
  }
  for (const entry of state.packages) {
    const version = packageVersions.get(entry.name);
    if (!version) failures.push(`missing retained package: ${entry.name}`);
    else if (version !== state.sourceVersion) {
      failures.push(
        `${entry.name} version ${version} differs from sourceVersion ${state.sourceVersion}`,
      );
    }
    if (entry.status === 'unpublished') {
      if (entry.registry !== undefined) {
        failures.push(
          `${entry.name} is unpublished and must not carry a registry object ` +
            '(fabricated dist-tags are a P6 violation)',
        );
      }
      if (state.latestPrerelease.publishedPackages.includes(entry.name)) {
        failures.push(
          `${entry.name} is unpublished but listed in latestPrerelease.publishedPackages`,
        );
      }
      continue;
    }
    if (entry.status !== 'published') {
      failures.push(`${entry.name} status must be "published" or "unpublished"`);
      continue;
    }
    if (!entry.registry?.latest) failures.push(`${entry.name} registry.latest is required`);
  }
  const admittedFailure = admittedTargetFailure(state.activeTarget);
  if (admittedFailure !== null) failures.push(admittedFailure);
  if (state.nextPlannedTrain !== 'not scheduled') {
    failures.push('future trains must not be invented before admission');
  }
  if (state.commonCompleteVersion !== null) {
    if (
      typeof state.commonCompleteVersion !== 'string' ||
      !STABLE_VERSION.test(state.commonCompleteVersion)
    ) {
      failures.push('commonCompleteVersion must be a stable x.y.z or null');
    }
  }
  const prerelease = state.latestPrerelease;
  const published = new Set(prerelease.publishedPackages);
  const missing = new Set(prerelease.missingPackages);
  for (const name of [...published, ...missing]) {
    if (!names.includes(name)) failures.push(`latestPrerelease names unknown package: ${name}`);
    if (published.has(name) && missing.has(name)) {
      failures.push(`latestPrerelease package is both published and missing: ${name}`);
    }
  }
  if (published.size + missing.size !== names.length) {
    failures.push('latestPrerelease must partition the package set');
  }
  const expectedState = missing.size > 0 ? 'partial' : 'complete';
  if (prerelease.state !== expectedState) {
    failures.push(`latestPrerelease.state must be ${expectedState}`);
  }

  // Compare what the site consumes with the registry model.
  try {
    const common = readCommonPublishedVersion(releaseLineSource);
    if (common !== state.commonCompleteVersion) {
      failures.push(`www COMMON_PUBLISHED_VERSION must be ${state.commonCompleteVersion}`);
    }
    const { publishedLatest, unreleased } = readDisplayProjection(releaseLineSource);
    const publishedEntries = state.packages.filter((entry) => entry.status === 'published');
    if (
      Object.keys(publishedLatest).sort().join(',') !==
      publishedEntries
        .map((entry) => entry.name)
        .sort()
        .join(',')
    ) {
      failures.push('www PUBLISHED_LATEST must list exactly the published packages');
    }
    for (const entry of publishedEntries) {
      const version = `v${entry.registry?.latest}`;
      if (publishedLatest[entry.name] !== version) {
        failures.push(`www PUBLISHED_LATEST must record ${entry.name} ${version}`);
      }
    }
    const unpublished = state.packages
      .filter((entry) => entry.status === 'unpublished')
      .map((entry) => entry.name)
      .sort();
    if ([...unreleased].sort().join(',') !== unpublished.join(',')) {
      failures.push(
        `www UNRELEASED_PACKAGES must list exactly the unpublished packages: ` +
          `${unpublished.join(', ') || 'none'}`,
      );
    }
  } catch (error) {
    failures.push(`www release-line projection is invalid: ${String(error)}`);
  }
  return failures;
}

async function readState(): Promise<ReleaseStateV4> {
  return JSON.parse(await readFile('docs/release/release-state.json', 'utf8')) as ReleaseStateV4;
}

async function workspaceVersions(): Promise<Map<string, string>> {
  const versions = new Map<string, string>();
  for (const entry of await readdir('packages', { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      // The B2 manifest conversion moved package truth to package.json.
      const manifest = JSON.parse(await readFile(`packages/${entry.name}/package.json`, 'utf8'));
      if (manifest.name && manifest.version) versions.set(manifest.name, manifest.version);
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') throw error;
    }
  }
  return versions;
}

async function main(): Promise<void> {
  const state = await readState();
  const versions = await workspaceVersions();
  const siteVersionSource = await readFile(VERSION_SOURCE_WWW, 'utf8');
  const releaseLineSource = await readFile(RELEASE_LINE_GENERATED, 'utf8');
  const failures = validateReleaseState(state, versions, releaseLineSource);
  // The current source version must also stay derived from the same module.
  failures.push(...wwwReleaseAnchorFailures(state, siteVersionSource, releaseLineSource));

  if (failures.length > 0) {
    console.error('Release state check failed:');
    for (const failure of failures) console.error(`- ${failure}`);
    process.exit(1);
  }
  emitSummary(
    `Release state check passed: source ${state.sourceVersion}; ` +
      `common complete ${
        state.commonCompleteVersion ?? 'none'
      }; prerelease ${state.latestPrerelease.version} (${state.latestPrerelease.state}).`,
  );
}

if (import.meta.main) await main();
