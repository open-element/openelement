import projectConstants from '../../docs/release/release-state.json' with { type: 'json' };
import { type ReleaseStateV4, validateReleaseState } from './check-release-state-machine.ts';
import {
  ADMITTED_ACTIVE_TARGET,
  ADMITTED_ACTIVE_VERSION,
  admittedTargetFailure,
} from './check-release-state-machine.ts';
import { expect, test } from 'vitest';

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

test('S4-08: the release-state checker refuses a train that is not the admitted one', () => {
  expect(admittedTargetFailure(ADMITTED_ACTIVE_TARGET)).toEqual(null);
  expect(admittedTargetFailure('v1.0.0-alpha.18')).toEqual(
    `activeTarget must be the admitted train ${ADMITTED_ACTIVE_TARGET}`,
  );

  // Consumer form through the real checker: the live release-state record (a
  // JSON projection of the admitted train) passes the admission check, and a
  // one-token drift is refused.
  const state = projectConstants as unknown as ReleaseStateV4;
  const siteSource = '';
  const accepted = validateReleaseState(state, new Map(), siteSource);
  expect(accepted.some((line) => line.includes('admitted train'))).toBeFalsy();
  const drifted = { ...state, activeTarget: 'v1.0.0-alpha.18' };
  const refused = validateReleaseState(drifted, new Map(), siteSource);
  expect(
    refused.some((line) =>
      line.includes(`activeTarget must be the admitted train ${ADMITTED_ACTIVE_TARGET}`),
    ),
  ).toBeTruthy();
});
