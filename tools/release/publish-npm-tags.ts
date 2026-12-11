/** Dist-tags a verified publish may update, and the corresponding recovery drift. */
import { compare } from 'semver';
import { npmPublishTag, parseLineVersion, prereleaseChannel } from '../lib/version.ts';
import type { PackedCandidate } from './publish-npm-candidate.ts';
import type {
  RegistryEvidence,
  ReleaseStateDocument,
  ReleaseStatePackageEntry,
} from './registry-sync.ts';

export function primaryPublishTag(version: string): string {
  return prereleaseChannel(version) ? npmPublishTag(version) : 'latest';
}

export function candidateTags(version: string): string[] {
  const primary = primaryPublishTag(version);
  // The release workflow has always maintained @alpha for the 1.0 line.
  return primary === 'latest' && prereleaseChannel(version) === 'alpha'
    ? [primary, 'alpha']
    : [primary];
}

export function assertTagCanAdvance(
  name: string,
  tag: string,
  current: string | undefined,
  version: string,
): void {
  if (current && compare(current, version) > 0) {
    throw new Error(
      `${name} dist-tag ${tag} points to newer ${current}; refusing to move it back to ${version}`,
    );
  }
}

/** Reconcile only an absent or older tag on an already verified npm version. */
export async function reconcileCandidateTags(options: {
  candidates: readonly PackedCandidate[];
  query: (name: string) => Promise<RegistryEvidence>;
  move: (name: string, version: string, tag: string) => Promise<void>;
  tags: (version: string) => string[];
}): Promise<void> {
  for (const {
    manifest: { name, version },
  } of options.candidates) {
    const { distTags } = await options.query(name);
    for (const tag of options.tags(version)) {
      const current = distTags[tag];
      assertTagCanAdvance(name, tag, current, version);
      if (current !== version) await options.move(name, version, tag);
    }
  }
}

export function registryTagDifferences(
  expected: Record<string, string>,
  observed: Record<string, string>,
): string[] {
  return [...new Set([...Object.keys(expected), ...Object.keys(observed)])].filter(
    (tag) => expected[tag] !== observed[tag],
  );
}

/** Compare against the ledger as it stood before the verified candidate upload. */
export async function restorePrepublishEvidence({
  entry,
  observed,
  version,
  document,
  verifyCandidate,
}: {
  entry: ReleaseStatePackageEntry;
  observed: RegistryEvidence;
  version: string;
  document: Pick<ReleaseStateDocument, 'commonCompleteVersion' | 'latestPrerelease'>;
  verifyCandidate: () => Promise<boolean>;
}): Promise<RegistryEvidence | null> {
  const { name } = entry;
  const baseline = entry.registry ?? {};
  const tags = registryTagDifferences(baseline, observed.distTags);
  const allowed = candidateTags(version);
  const recoveredTags = { ...observed.distTags };
  for (const tag of tags) {
    const current = observed.distTags[tag];
    const previous = baseline[tag];
    if (!allowed.includes(tag) || current !== version) {
      throw new Error(
        `registry drift: ${name} dist-tag ${tag} tracked as ${previous ?? 'absent'}, registry says ${current ?? 'absent'}`,
      );
    }
    assertTagCanAdvance(name, tag, previous, version);
    if (previous === undefined) delete recoveredTags[tag];
    else recoveredTags[tag] = previous;
  }

  const hasVersion = observed.versions.includes(version);
  const { commonCompleteVersion: common, latestPrerelease } = document;
  const recordedMissing =
    version === latestPrerelease.version &&
    latestPrerelease.missingPackages.includes(name) &&
    !latestPrerelease.publishedPackages.includes(name);
  const couldChangeStableIntersection =
    parseLineVersion(version).prerelease === undefined &&
    (common === null || compare(version, common) > 0);
  const hideCandidateVersion =
    hasVersion &&
    !Object.values(baseline).includes(version) &&
    (recordedMissing || couldChangeStableIntersection);

  if (tags.length === 0 && entry.status === 'published' && !hideCandidateVersion) {
    return observed;
  }
  if (!hasVersion || !(await verifyCandidate())) {
    throw new Error(`registry drift: ${name}@${version} has no verified candidate tarball`);
  }
  if (entry.status === 'unpublished') {
    if (observed.versions.some((observedVersion) => observedVersion !== version)) {
      throw new Error(
        `registry drift: previously unpublished ${name} has unrelated published versions`,
      );
    }
    return null;
  }
  return {
    distTags: recoveredTags,
    versions: hideCandidateVersion
      ? observed.versions.filter((observedVersion) => observedVersion !== version)
      : observed.versions,
  };
}
