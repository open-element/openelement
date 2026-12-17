import { readDisplayProjection, type DisplayProjection } from '../lib/www-release-anchor.ts';
/**
 * registry-drift-check.test.ts — the release gate's registry-truth verdict.
 *
 * The drift checker is release evidence, not a best-effort dashboard: a proven
 * divergence and an unverifiable registry both have to be non-zero, and an
 * unreachable registry may only be a green SKIP when the caller explicitly
 * selected the non-qualifying local mode (`--allow-offline`). These tests pin
 * that verdict boundary (including E403/auth failures, which must never be
 * read as "not yet published" or as an offline skip) and the rule that a
 * confirmed drift is not erased by a later network failure.
 */

import { expect, test, vi } from 'vitest';
import {
  commonStableVersion,
  driftVerdict,
  isMissingPackageFailure,
  isOfflineFailure,
  runRegistryDriftCheck,
  type DriftQuery,
} from './registry-drift-check.ts';
import type { RegistryEvidence, ReleaseStateDocument } from './registry-sync.ts';

const VERSION = '1.0.0-alpha.15';
const PREVIOUS = '1.0.0-alpha.14';

function display(): DisplayProjection {
  return {
    publishedLatest: {
      '@openelement/protocol': `v${VERSION}`,
      '@openelement/ui': `v${VERSION}`,
    },
    unreleased: ['@openelement/legacy'],
  };
}

function stateDocument(): ReleaseStateDocument {
  return {
    schemaVersion: 4,
    sourceVersion: VERSION,
    commonCompleteVersion: null,
    packages: [
      {
        name: '@openelement/protocol',
        status: 'published',
        registry: { latest: VERSION, alpha: VERSION },
      },
      {
        name: '@openelement/ui',
        status: 'published',
        registry: { latest: VERSION, alpha: VERSION },
      },
      { name: '@openelement/legacy', status: 'unpublished' },
    ],
    latestPrerelease: {
      version: VERSION,
      distTag: 'latest',
      state: 'complete',
      publishedPackages: ['@openelement/protocol', '@openelement/ui'],
      missingPackages: [],
    },
  };
}

function evidence(latest = VERSION): RegistryEvidence {
  return { distTags: { latest, alpha: latest }, versions: [PREVIOUS, latest] };
}

function queryFor(
  answers: Record<string, RegistryEvidence | Error>,
  fallback: RegistryEvidence | Error = evidence(),
): DriftQuery {
  return (name: string) => {
    const answer = answers[name] ?? fallback;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
}

const e404 = new Error(
  'npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@openelement%2flegacy - Not found',
);
const offline = new Error(
  'npm view @openelement/ui dist-tags --json failed: npm error code ENOTFOUND\n' +
    'npm error network request to https://registry.npmjs.org/@openelement%2fui failed',
);
const forbidden = new Error(
  'npm view @openelement/ui dist-tags --json failed: npm error code E403\nnpm error 403 Forbidden',
);

async function run(answers: Record<string, RegistryEvidence | Error> = {}) {
  return await runRegistryDriftCheck({
    document: stateDocument(),
    display: display(),
    query: queryFor(answers),
  });
}

test('registry drift: agreeing display and tracked block pass', async () => {
  const query = vi.fn(queryFor({ '@openelement/legacy': e404 }));
  const input = { document: stateDocument(), display: display(), query };
  const result = await runRegistryDriftCheck(input);
  expect(result.failures).toEqual([]);
  expect(result.skipped).toEqual(false);
  expect(query.mock.calls.map(([name]) => name)).toEqual([
    '@openelement/protocol',
    '@openelement/ui',
    '@openelement/legacy',
  ]);
  await runRegistryDriftCheck(input);
  expect(query).toHaveBeenCalledTimes(6);
  expect(result.verifiedPackages).toEqual(3);
  expect(result.unverifiedPackages).toEqual(0);
  const verdict = driftVerdict(result, { allowOffline: false });
  expect(verdict.status).toEqual('pass');
  expect(verdict.exitCode).toEqual(0);
  expect(verdict.lines.join('\n')).toContain('all 3 distinct required packages');
});

test('registry drift: a displayed version the registry does not serve fails', async () => {
  const result = await run({
    '@openelement/protocol': evidence(PREVIOUS),
    '@openelement/legacy': e404,
  });
  expect(result.failures.join('\n')).toContain('display drift: @openelement/protocol');
  expect(driftVerdict(result, { allowOffline: false }).exitCode).toEqual(1);
  // The local non-qualifying mode never turns a PROVEN drift green.
  expect(driftVerdict(result, { allowOffline: true }).exitCode).toEqual(1);
});

test('registry drift: a tracked dist-tag that disagrees fails', async () => {
  const document = stateDocument();
  document.packages[1]!.registry = { latest: VERSION, alpha: PREVIOUS };
  const result = await runRegistryDriftCheck({
    document,
    display: display(),
    query: queryFor({ '@openelement/legacy': e404 }),
  });
  expect(result.failures.join('\n')).toContain('registry drift: @openelement/ui dist-tag alpha');
  expect(driftVerdict(result, { allowOffline: true }).exitCode).toEqual(1);
});

test('registry drift: an unreachable registry fails the release gate by default', async () => {
  const result = await run({ '@openelement/legacy': e404, '@openelement/ui': offline });
  expect(result.failures).toEqual([]);
  expect(result.skipped).toEqual(true);
  // Both layers use the same failed UI observation; it remains unverified.
  expect(result.verifiedPackages).toEqual(2);
  expect(result.unverifiedPackages).toEqual(1);
  expect(isOfflineFailure(offline.message)).toEqual(true);
  expect(isOfflineFailure('request to https://registry.npmjs.org failed')).toBe(true);
  expect(isOfflineFailure('error connecting to api.github.com')).toBe(false);

  const strict = driftVerdict(result, { allowOffline: false });
  expect(strict.status).toEqual('fail');
  expect(strict.exitCode).toEqual(1);
  expect(strict.lines.join('\n')).toContain('must not pass an unverified display');

  const local = driftVerdict(result, { allowOffline: true });
  expect(local.status).toEqual('skip');
  expect(local.exitCode).toEqual(0);
  expect(local.lines.join('\n')).toContain('non-qualifying local run');
  expect(local.lines.join('\n')).toContain('2 distinct package(s) had at least one answered probe');
});

test('registry drift: E403 is a hard failure, never an offline skip', async () => {
  await expect(run({ '@openelement/legacy': e404, '@openelement/ui': forbidden })).rejects.toThrow(
    'E403',
  );
  expect(isOfflineFailure(forbidden.message)).toEqual(false);
  expect(isMissingPackageFailure(forbidden.message)).toEqual(false);
});

test('registry drift: a later network failure does not erase a proven drift', async () => {
  const result = await run({
    '@openelement/protocol': evidence(PREVIOUS),
    '@openelement/legacy': e404,
    '@openelement/ui': offline,
  });
  expect(result.skipped).toEqual(true);
  expect(result.failures.join('\n')).toContain('display drift: @openelement/protocol');
  expect(driftVerdict(result, { allowOffline: true }).exitCode).toEqual(1);
});

test('registry drift: E404 for a tracked published package is a failure, not a skip', async () => {
  await expect(run({ '@openelement/ui': e404, '@openelement/legacy': e404 })).rejects.toThrow(
    'E404',
  );
  expect(isMissingPackageFailure(e404.message)).toEqual(true);
});

test('registry drift: confirmed package absence contradicts a published prerelease record', async () => {
  const document = stateDocument();
  document.latestPrerelease.publishedPackages.push('@openelement/legacy');
  const result = await runRegistryDriftCheck({
    document,
    display: display(),
    query: queryFor({ '@openelement/legacy': e404 }),
  });
  expect(result.failures).toEqual([
    `@openelement/legacy is recorded as published at ${VERSION} but is absent`,
  ]);
  expect(driftVerdict(result, { allowOffline: false }).exitCode).toEqual(1);
});

test('registry drift: a missing display constant fails closed instead of an empty pass', () => {
  expect(() => readDisplayProjection('export const UNRELEASED_PACKAGES = [];')).toThrow(
    'PUBLISHED_LATEST declaration not found',
  );
  expect(() =>
    readDisplayProjection(
      'export const PUBLISHED_LATEST = {};\n' + 'export const UNRELEASED_PACKAGES = [];',
    ),
  ).toThrow('carries no entries');
});

test('new registry name cannot remain in the Site’s never-published set', async () => {
  const result = await run();
  expect(result.failures.join('\n')).toContain('@openelement/legacy is named as never-published');
  expect(driftVerdict(result, { allowOffline: false }).exitCode).toBe(1);
});

test('the same observed versions verify tracked latest and prerelease membership', async () => {
  const missing = await run({
    '@openelement/legacy': e404,
    '@openelement/protocol': { ...evidence(), versions: [PREVIOUS] },
  });
  expect(missing.failures.join('\n')).toContain('recorded latest');
  expect(missing.failures.join('\n')).toContain('recorded as published');
  const document = stateDocument();
  document.latestPrerelease.publishedPackages = ['@openelement/protocol'];
  document.latestPrerelease.missingPackages = ['@openelement/ui', '@openelement/legacy'];
  document.latestPrerelease.state = 'partial';
  const unexpected = await runRegistryDriftCheck({
    document,
    display: display(),
    query: queryFor({ '@openelement/legacy': e404 }),
  });
  expect(unexpected.failures.join('\n')).toContain('recorded as missing');
});

test('the newest stable version must be present in every retained package', () => {
  const versions = new Map([
    ['protocol', new Set([VERSION, '0.43.3', '0.43.2'])],
    ['element', new Set([VERSION, '0.43.2'])],
    ['ui', new Set([VERSION, '0.43.3', '0.43.2'])],
  ]);
  expect(commonStableVersion(versions)).toBe('0.43.2');
  versions.set('unpublished', new Set());
  expect(commonStableVersion(versions)).toBeNull();
  expect(commonStableVersion(new Map([['protocol', new Set([VERSION])]]))).toBeNull();
});

test('the live check refuses a forged common version despite an offline package', async () => {
  const document = stateDocument();
  document.commonCompleteVersion = '0.43.3';
  const result = await runRegistryDriftCheck({
    document,
    display: display(),
    query: queryFor({ '@openelement/legacy': e404, '@openelement/ui': offline }),
  });
  expect(result.failures.join('\n')).toContain('commonCompleteVersion 0.43.3 is absent');
  expect(result.skipped).toBe(true);
  expect(driftVerdict(result, { allowOffline: true }).exitCode).toBe(1);
});

test('the live check detects a common stable version missing from the ledger', async () => {
  const document = stateDocument();
  document.packages.pop();
  const projection = display();
  projection.unreleased = [];
  const result = await runRegistryDriftCheck({
    document,
    display: projection,
    query: queryFor({}, { ...evidence(), versions: [VERSION, PREVIOUS, '0.43.3'] }),
  });
  expect(result.failures).toContain(
    'commonCompleteVersion: tracked null, registry stable intersection 0.43.3',
  );
});
