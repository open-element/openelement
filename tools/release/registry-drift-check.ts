import process from 'node:process';
import { registryTagDifferences, restorePrepublishEvidence } from './publish-npm-tags.ts';
import {
  RELEASE_STATE_PATH,
  type RegistryEvidenceQuery,
  type ReleaseStateDocument,
  npmRegistryEvidence,
  type RegistryEvidence,
} from './registry-sync.ts';
import {
  readDisplayProjection,
  RELEASE_LINE_GENERATED,
  type DisplayProjection,
} from '../lib/www-release-anchor.ts';
import { compare } from 'semver';
import { isTransportFailure } from './network-failure.ts';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { verifyPublishSelection } from './verify-publish-selection.ts';
import { packPackage } from './publish-npm-pack.ts';
import { alreadyPublished, readPackedCandidate } from './publish-npm-candidate.ts';
import { deriveAllDependencies } from './npm-manifest-dependencies.ts';
import { readPackages } from '../lib/package-graph.ts';

/** Read-only view of tracked registry truth during an exact-candidate retry. */

async function candidateRecoveryQuery(
  document: ReleaseStateDocument,
  env: NodeJS.ProcessEnv,
): Promise<RegistryEvidenceQuery> {
  const {
    RELEASE_CANDIDATE_SHA: sha,
    RELEASE_CANDIDATE_VERSION: version,
    RELEASE_CANDIDATE_PACKAGES: packages,
  } = env;
  if (sha === undefined && version === undefined && packages === undefined)
    return npmRegistryEvidence;
  if (!sha || !version || !packages)
    throw new Error('registry recovery requires an exact SHA, version and package selection');

  const selection = await verifyPublishSelection(sha, version, packages);
  const selected = new Set(selection.packages.map((name) => `@openelement/${name}`));
  const entries = new Map(document.packages.map((entry) => [entry.name, entry]));
  let packInputs: ReturnType<typeof readPackages> | undefined;
  async function readEvidence(name: string): Promise<RegistryEvidence> {
    const evidence = await npmRegistryEvidence(name);
    const entry = entries.get(name);
    if (!entry || !selected.has(name)) return evidence;
    const recovered = await restorePrepublishEvidence({
      entry,
      observed: evidence,
      version: selection.version,
      document,
      verifyCandidate: async () => {
        // Re-pack only when interpreting a live difference as a prior upload.
        const allPackages = await (packInputs ??= readPackages());
        const pkg = allPackages.find(
          (item) => item.name === name && item.version === selection.version,
        );
        if (!pkg) throw new Error(`no selected pack input for ${name}@${version}`);
        await packPackage(pkg, deriveAllDependencies(allPackages).get(name) ?? {});
        const verified = await alreadyPublished(await readPackedCandidate(pkg));
        if (verified) {
          console.log(
            `[registry-drift] verified ${name}@${version} from candidate ${sha}; checking the pre-publish ledger`,
          );
        }
        return verified;
      },
    });
    if (!recovered)
      throw new Error(`E404: ${name} was absent before the verified candidate upload`);
    return recovered;
  }
  return readEvidence;
}

/**
 * Compare the generated Site version display and the tracked release ledger
 * with one read-only npm observation per package. The gate fails closed on
 * registry errors. An explicit local offline run can only skip when no
 * observation already proves drift.
 */

/** The read-only query surface (shared with the sync: one implementation). */
export type DriftQuery = RegistryEvidenceQuery;

/** True when a query failure reads as "the network is not available". */
export function isOfflineFailure(message: string): boolean {
  return (
    isTransportFailure(message) || message.includes('request to https://registry.npmjs.org failed')
  );
}

/** True when npm answered "no such package" (the expected answer for a name
 * that has never published). */
export function isMissingPackageFailure(message: string): boolean {
  return /\bE404\b|404 Not Found/iu.test(message);
}

export { readDisplayProjection, type DisplayProjection } from '../lib/www-release-anchor.ts';

/** Newest stable version present in every retained package, or null. */
export function commonStableVersion(
  versions: ReadonlyMap<string, ReadonlySet<string>>,
): string | null {
  const [first, ...rest] = versions.values();
  return (
    [...(first ?? [])]
      .filter(
        (version) => /^\d+\.\d+\.\d+$/u.test(version) && rest.every((set) => set.has(version)),
      )
      .toSorted((a, b) => compare(b, a))[0] ?? null
  );
}

interface DriftCheckResult {
  failures: string[];
  skipped: boolean;
  reason?: string;
  verifiedPackages: number;
  unverifiedPackages: number;
}

/** Check display, dist-tags and version history against the same npm answers. */
export async function runRegistryDriftCheck({
  document,
  display,
  query,
}: {
  document: ReleaseStateDocument;
  display: DisplayProjection;
  query: DriftQuery;
}): Promise<DriftCheckResult> {
  const failures: string[] = [];
  const offline = new Map<string, string>();
  const observedVersions = new Map<string, ReadonlySet<string>>();
  const entries = new Map(document.packages.map((entry) => [entry.name, entry]));
  const prerelease = document.latestPrerelease;
  const common = document.commonCompleteVersion;
  const unreleased = new Set(display.unreleased);
  const names = new Set([
    ...Object.keys(display.publishedLatest),
    ...unreleased,
    ...entries.keys(),
  ]);
  let verifiedPackages = 0;

  for (const name of names) {
    const entry = entries.get(name);
    const published = entry?.status === 'published';
    const displayed = display.publishedLatest[name]?.replace(/^v/u, '');
    const expectedAbsent = entry?.status === 'unpublished' || unreleased.has(name);
    if (entry?.status === 'unpublished' && entry.registry !== undefined) {
      failures.push(`${name} is unpublished but carries a registry block`);
    }

    let evidence: Awaited<ReturnType<DriftQuery>>;
    try {
      evidence = await query(name);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (
        expectedAbsent &&
        !published &&
        displayed === undefined &&
        isMissingPackageFailure(message)
      ) {
        verifiedPackages++;
        if (prerelease.publishedPackages.includes(name)) {
          failures.push(`${name} is recorded as published at ${prerelease.version} but is absent`);
        }
        if (entry) {
          observedVersions.set(name, new Set());
          if (common !== null) {
            failures.push(`commonCompleteVersion ${common} is absent from ${name}`);
          }
        }
        continue;
      }
      if (!isOfflineFailure(message)) throw error;
      offline.set(name, message);
      continue;
    }
    verifiedPackages++;

    const { distTags, versions } = evidence;
    if (displayed !== undefined && displayed !== distTags.latest) {
      failures.push(
        `display drift: ${name} shows v${displayed} but the registry's latest is ${distTags.latest ?? '<none>'}`,
      );
    }
    if (expectedAbsent) {
      failures.push(
        `display drift: ${name} is named as never-published but the registry serves ` +
          `${Object.values(distTags).join(', ') || '<no tags>'}`,
      );
    }
    if (!entry || !published) continue;

    const versionSet = new Set(versions);
    observedVersions.set(name, versionSet);
    if (!entry.registry?.latest) {
      failures.push(`${name} is published but carries no registry.latest`);
      continue;
    }
    for (const tag of registryTagDifferences(entry.registry, distTags)) {
      failures.push(
        `registry drift: ${name} dist-tag ${tag} tracked as ${entry.registry[tag] ?? 'absent'}, ` +
          `registry says ${distTags[tag] ?? 'absent'}`,
      );
    }
    if (!versionSet.has(entry.registry.latest)) {
      failures.push(
        `registry drift: ${name} recorded latest ${entry.registry.latest} is not among registry versions`,
      );
    }
    if (prerelease.publishedPackages.includes(name) && !versionSet.has(prerelease.version)) {
      failures.push(`${name} is recorded as published at ${prerelease.version} but is absent`);
    }
    if (prerelease.missingPackages.includes(name) && versionSet.has(prerelease.version)) {
      failures.push(`${name} is recorded as missing at ${prerelease.version} but is published`);
    }
    if (common !== null && !versionSet.has(common)) {
      failures.push(`commonCompleteVersion ${common} is absent from ${name}`);
    }
  }

  if (observedVersions.size === entries.size) {
    const computed = commonStableVersion(observedVersions);
    if (common !== computed) {
      failures.push(
        `commonCompleteVersion: tracked ${common}, registry stable intersection ${computed}`,
      );
    }
  }
  const [reason] = offline.values();
  return {
    failures,
    skipped: offline.size > 0,
    ...(reason === undefined ? {} : { reason }),
    verifiedPackages,
    unverifiedPackages: offline.size,
  };
}

/** How a completed drift check maps to a CLI result. */
type DriftStatus = 'pass' | 'fail' | 'skip';

interface DriftVerdict {
  status: DriftStatus;
  exitCode: 0 | 1;
  lines: string[];
}

/**
 * Resolve a completed check into the CLI verdict. A proven drift is always a
 * failure. An unreachable registry is a failure too (a gate must not pass an
 * unverified display) unless the caller explicitly asked for a non-qualifying
 * local run with `--allow-offline`; only then is it the loud SKIP.
 */
export function driftVerdict(
  result: DriftCheckResult,
  options: { allowOffline: boolean },
): DriftVerdict {
  if (result.failures.length > 0) {
    return {
      status: 'fail',
      exitCode: 1,
      lines: [
        'registry-drift: FAIL — the release ledger or Site display differs from the registry:',
        ...result.failures.map((failure) => `- ${failure}`),
        "Land the publish train's registry-sync output (docs/release/release-state.json) " +
          'and regenerate the release-line module.',
      ],
    };
  }
  if (result.skipped) {
    const detail =
      `the npm registry could not be reached: ${result.reason ?? 'unknown'}. ` +
      `${result.verifiedPackages} distinct package(s) had at least one answered probe, ` +
      `${result.unverifiedPackages} distinct package(s) had an unverified probe.`;
    if (options.allowOffline) {
      return {
        status: 'skip',
        exitCode: 0,
        lines: [
          `registry-drift: SKIP (explicit non-qualifying local run — --allow-offline) — ${detail} ` +
            'This result is not release evidence.',
        ],
      };
    }
    return {
      status: 'fail',
      exitCode: 1,
      lines: [
        `registry-drift: FAIL — ${detail} A gate/release run must not pass an unverified ` +
          'display. For an explicit non-qualifying local run, pass --allow-offline.',
      ],
    };
  }
  return {
    status: 'pass',
    exitCode: 0,
    lines: [
      `registry-drift: PASS — all ${result.verifiedPackages} distinct required packages match ` +
        'the live registry.',
    ],
  };
}

/** Read the tracked registry state and the generated site projection. */
async function readTrackedTruth(root: string): Promise<{
  document: ReleaseStateDocument;
  display: DisplayProjection;
}> {
  const document = JSON.parse(
    await readFile(join(root, RELEASE_STATE_PATH), 'utf8'),
  ) as ReleaseStateDocument;
  const display = readDisplayProjection(await readFile(join(root, RELEASE_LINE_GENERATED), 'utf8'));
  return { document, display };
}

const USAGE = `usage: node tools/release/registry-drift-check.ts [--allow-offline]

Compares the Site display, tracked dist-tags and version history with the live
npm registry. Any proven drift exits 1; any query failure exits 1 too,
unless --allow-offline is passed. That flag is an explicit NON-QUALIFYING local
mode for an unreachable registry; it never turns a proven drift green and is
never used by gate:release.`;

async function main(): Promise<void> {
  let allowOffline = false;
  for (const arg of process.argv.slice(2)) {
    if (arg === '--allow-offline') {
      allowOffline = true;
    } else if (arg === '--help') {
      process.stdout.write(`${USAGE}\n`);
      return;
    } else {
      console.error(`registry-drift: unknown argument '${arg}'`);
      console.error(USAGE);
      process.exit(2);
    }
  }
  const root = process.cwd();
  const { document, display } = await readTrackedTruth(root);
  const result = await runRegistryDriftCheck({
    document,
    display,
    query: await candidateRecoveryQuery(document, process.env),
  });
  const verdict = driftVerdict(result, { allowOffline });
  const write = verdict.exitCode === 0 ? console.log : console.error;
  for (const line of verdict.lines) write(line);
  process.exit(verdict.exitCode);
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(
      `registry-drift: FAIL — ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
