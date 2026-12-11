import { expect, test } from 'vitest';
import { ADMITTED_ACTIVE_TARGET, ADMITTED_ACTIVE_VERSION } from './release-admitted-target.ts';
import { type ReleaseStateV4, validateReleaseState } from './check-release-state-machine.ts';

const PINNED_STATE: ReleaseStateV4 = {
  schemaVersion: 4,
  sourceVersion: ADMITTED_ACTIVE_VERSION,
  activeTarget: ADMITTED_ACTIVE_TARGET,
  nextPlannedTrain: 'not scheduled',
  maturity: 'alpha',
  commonCompleteVersion: null,
  latestPrerelease: {
    version: '0.44.0-beta.2.2',
    distTag: 'beta',
    state: 'partial',
    publishedPackages: ['@openelement/element', '@openelement/create', '@openelement/ui'],
    missingPackages: ['@openelement/router', '@openelement/protocol'],
  },
  packages: [
    {
      name: '@openelement/element',
      status: 'published',
      registry: { latest: '0.43.3', beta: '0.44.0-beta.2.2' },
    },
    // Schema v4 (#1557): an unpublished package carries no registry object.
    { name: '@openelement/protocol', status: 'unpublished' },
    { name: '@openelement/router', status: 'published', registry: { latest: '0.41.0-alpha.6' } },
    {
      name: '@openelement/create',
      status: 'published',
      registry: { latest: '0.43.3', beta: '0.44.0-beta.2.2' },
    },
    {
      name: '@openelement/ui',
      status: 'published',
      registry: { latest: '0.43.3', beta: '0.44.0-beta.2.2' },
    },
  ],
};

const SITE_SOURCE = `
export const PUBLISHED_LATEST = {"@openelement/element":"v0.43.3","@openelement/create":"v0.43.3","@openelement/ui":"v0.43.3","@openelement/router":"v0.41.0-alpha.6"};
export const COMMON_PUBLISHED_VERSION: string | null = null;
export const UNRELEASED_PACKAGES = ["@openelement/protocol"];
`;

const VERSIONS = new Map([
  ['@openelement/protocol', ADMITTED_ACTIVE_VERSION],
  ['@openelement/element', ADMITTED_ACTIVE_VERSION],
  ['@openelement/router', ADMITTED_ACTIVE_VERSION],
  ['@openelement/create', ADMITTED_ACTIVE_VERSION],
  ['@openelement/ui', ADMITTED_ACTIVE_VERSION],
]);

test('release state: the pinned per-package model validates offline', () => {
  expect(validateReleaseState(PINNED_STATE, VERSIONS, SITE_SOURCE)).toEqual([]);
});

test('release state: an unpublished package with a fabricated registry is rejected', () => {
  const fabricated = structuredClone(PINNED_STATE);
  const protocol = fabricated.packages.find((entry) => entry.name === '@openelement/protocol');
  protocol!.status = 'unpublished';
  (protocol as { registry?: Record<string, string> }).registry = { latest: '0.0.1' };
  const failures = validateReleaseState(fabricated, VERSIONS, SITE_SOURCE);
  expect(
    failures.some((f) => f.includes('is unpublished and must not carry a registry object')),
  ).toEqual(true);
});

test('release state: a never-published package cannot count as a published prerelease', () => {
  const document = structuredClone(PINNED_STATE);
  document.latestPrerelease.publishedPackages.push('@openelement/protocol');
  document.latestPrerelease.missingPackages = ['@openelement/router'];
  expect(validateReleaseState(document, VERSIONS, SITE_SOURCE)).toEqual([
    '@openelement/protocol is unpublished but listed in latestPrerelease.publishedPackages',
  ]);
});

test('release state: the site unpublished list must match the tracked set', () => {
  const drifted = SITE_SOURCE.replace(
    '["@openelement/protocol"]',
    '["@openelement/protocol","@openelement/compiler"]',
  );
  const failures = validateReleaseState(PINNED_STATE, VERSIONS, drifted);
  expect(
    failures.some((f) => f.includes('UNRELEASED_PACKAGES must list exactly the unpublished')),
  ).toEqual(true);
});

test('release state: the legacy shared-version schema is rejected', () => {
  const legacy = { ...PINNED_STATE, schemaVersion: 2 } as unknown as ReleaseStateV4;
  const failures = validateReleaseState(legacy, VERSIONS, SITE_SOURCE);
  expect(failures.includes('unsupported release-state schema')).toEqual(true);
});

test('release state: Site copy must not reintroduce a common version', () => {
  const reintroduced = SITE_SOURCE.replace(
    'COMMON_PUBLISHED_VERSION: string | null = null',
    'COMMON_PUBLISHED_VERSION: string | null = "0.43.3"',
  );
  const failures = validateReleaseState(PINNED_STATE, VERSIONS, reintroduced);
  expect(failures.some((f) => f.includes('COMMON_PUBLISHED_VERSION must be null'))).toEqual(true);
});

test('release state: per-package Site latest must match the tracked dist-tags', () => {
  const drifted = SITE_SOURCE.replace(
    '"@openelement/router":"v0.41.0-alpha.6"',
    '"@openelement/router":"v0.43.3"',
  );
  const failures = validateReleaseState(PINNED_STATE, VERSIONS, drifted);
  expect(
    failures.some((f) =>
      f.includes('PUBLISHED_LATEST must record @openelement/router v0.41.0-alpha.6'),
    ),
  ).toEqual(true);
});
