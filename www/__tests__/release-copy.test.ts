import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { releaseStatus } from '../app/data/release-status.ts';
import { parseNpmTagObservation } from '../lib/npm-tag-observation.ts';
import {
  ALPHA_RESOLVES_TO,
  SOURCE_LINE_PUBLISHED,
  SOURCE_VERSION,
} from '../app/data/_generated-release-line.ts';
import {
  COMMON_PUBLISHED_VERSION,
  HISTORICAL_PRERELEASE_VERSION,
  PUBLISHED_LATEST,
  UNRELEASED_PACKAGES,
  sourceLineNote,
  sourceLineStamp,
} from '../app/data/version.ts';

const releaseState = JSON.parse(
  readFileSync(new URL('../../docs/release/release-state.json', import.meta.url), 'utf8'),
) as {
  sourceVersion: string;
  packages: Array<{
    name: string;
    status: 'published' | 'unpublished';
    registry?: { latest: string; alpha: string };
  }>;
  latestPrerelease: { version: string };
  commonCompleteVersion: string | null;
};

test('release status projects source and registry state independently', () => {
  const packages = releaseState.packages.filter((pkg) => pkg.status === 'published');
  expect(PUBLISHED_LATEST).toEqual(
    Object.fromEntries(packages.map((pkg) => [pkg.name, `v${pkg.registry?.latest}`])),
  );
  expect(UNRELEASED_PACKAGES).toEqual(
    releaseState.packages.filter((pkg) => pkg.status === 'unpublished').map((pkg) => pkg.name),
  );
  expect(COMMON_PUBLISHED_VERSION).toEqual(releaseState.commonCompleteVersion);
  expect(HISTORICAL_PRERELEASE_VERSION).toEqual(releaseState.latestPrerelease.version);
  expect(ALPHA_RESOLVES_TO).toEqual(
    packages.find((pkg) => pkg.name === '@openelement/create')?.registry?.alpha ?? 'unknown',
  );
  expect(SOURCE_VERSION).toEqual(releaseState.sourceVersion);
  expect(SOURCE_LINE_PUBLISHED).toBe(
    releaseState.packages.every((pkg) => pkg.registry?.latest === releaseState.sourceVersion),
  );
});

test('both locales label the source preview using its own publication state', () => {
  for (const locale of ['en', 'zh'] as const) {
    expect(sourceLineStamp(locale)).toContain(SOURCE_VERSION);
    expect(sourceLineNote(locale)).toContain(SOURCE_VERSION);
    if (SOURCE_LINE_PUBLISHED) {
      expect(sourceLineStamp(locale)).toEqual(`v${SOURCE_VERSION}`);
    } else {
      expect(sourceLineStamp(locale)).toContain(
        locale === 'en' ? 'repository baseline' : '仓库基线',
      );
      expect(sourceLineNote(locale)).toContain('npm view @openelement/create dist-tags');
    }
  }
});

test.each(['en', 'zh'] as const)(
  '%s keeps partial propagation and tag rollback independent of source and history',
  (locale) => {
    const names = releaseState.packages.map(({ name }) => name);
    const [first] = names;
    const observedAt = '2026-12-04T04:00:00.000Z';
    const older = '0.0.1';
    const fallback = '0.0.2';
    const mixed = parseNpmTagObservation(
      JSON.stringify({
        observedAt,
        packages: Object.fromEntries(
          names.map((name) => [
            name,
            name === first
              ? { latest: releaseState.sourceVersion, alpha: older }
              : { latest: older, alpha: older },
          ]),
        ),
      }),
      names,
    );
    const rolledBack = parseNpmTagObservation(
      JSON.stringify({
        observedAt,
        packages: Object.fromEntries(
          names.map((name) => [name, { latest: fallback, alpha: older }]),
        ),
      }),
      names,
    );

    const partial = releaseStatus(locale, mixed);
    const rollback = releaseStatus(locale, rolledBack);
    expect(partial.observedAt).toBe(observedAt);
    expect(partial.observedSummary).not.toContain(`latest ${releaseState.sourceVersion}`);
    expect(partial.packages[0]?.latest).toBe(releaseState.sourceVersion);
    expect(partial.packages[1]?.latest).toBe(older);
    expect(rollback.observedSummary).toBe(`latest ${fallback} · alpha ${older}`);
    expect(rollback.packages[0]?.latest).toBe(fallback);
    expect(rollback.packages[0]?.historicLatest).toBe(partial.packages[0]?.historicLatest);
    expect(rollback.historyDate).toBe(partial.historyDate);
  },
);

test('a missing tag and an unavailable package are distinct, and history never fills either', () => {
  const names = releaseState.packages.map(({ name }) => name);
  const observation = parseNpmTagObservation(
    JSON.stringify({
      observedAt: '2026-12-04T04:00:00.000Z',
      packages: { [names[0]]: {}, [names[1]]: null },
    }),
    names,
  );
  expect(
    releaseStatus('en', observation)
      .packages.slice(0, 2)
      .map(({ latest }) => latest),
  ).toEqual(['No tag', 'Unavailable']);
  expect(releaseStatus('en', null).observedSummary).toBe('');
  expect(() => parseNpmTagObservation('{"observedAt":"yesterday","packages":{}}', names)).toThrow(
    /ISO UTC/,
  );
});

test.each([
  ['invalid calendar date', '2026-02-31T04:00:00.000Z', '1.0.0-alpha.16', /ISO UTC/],
  ['non-version tag value', '2026-12-04T04:00:00.000Z', 'not-a-version', /invalid latest/],
] as const)('tag observation rejects %s', (_label, observedAt, latest, error) => {
  const names = releaseState.packages.map(({ name }) => name);
  expect(() =>
    parseNpmTagObservation(
      JSON.stringify({ observedAt, packages: { [names[0]]: { latest } } }),
      names,
    ),
  ).toThrow(error);
});
