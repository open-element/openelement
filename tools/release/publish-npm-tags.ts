/** Dist-tags a verified publish may update, and the corresponding recovery drift. */
import { compare } from 'semver';
import { npmPublishTag, prereleaseChannel } from '../lib/version.ts';
import { type PackedCandidate, alreadyPublished } from './publish-npm-candidate.ts';
import type { RegistryEvidence, ReleaseStatePackageEntry } from './registry-sync.ts';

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

/**
 * Undo only the authorized candidate's own registry changes in the read-only
 * gate view. The existing checks still compare both tracked truth and display
 * to the resulting snapshot. An absent historical name stays absent in that view.
 */
export async function restorePrepublishEvidence(
  entry: ReleaseStatePackageEntry,
  observed: RegistryEvidence,
  candidate: PackedCandidate,
  isPublished = alreadyPublished,
): Promise<RegistryEvidence | null> {
  const { name, version } = candidate.manifest;
  if (name !== entry.name)
    throw new Error(`recovery evidence names the wrong package for ${entry.name}`);
  const baseline = entry.registry ?? {};
  const tags = registryTagDifferences(baseline, observed.distTags);
  const allowed = candidateTags(version);
  const recoveredTags = { ...observed.distTags };
  let recovered = false;
  for (const tag of tags) {
    const current = observed.distTags[tag];
    const previous = baseline[tag];
    if (!allowed.includes(tag) || current !== version) {
      throw new Error(
        `registry drift: ${name} dist-tag ${tag} tracked as ${previous ?? 'absent'}, registry says ${current ?? 'absent'}`,
      );
    }
    assertTagCanAdvance(name, tag, previous, version);
    recovered = true;
    if (previous === undefined) delete recoveredTags[tag];
    else recoveredTags[tag] = previous;
  }
  if (!recovered && entry.status === 'published') return observed;
  if (!observed.versions.includes(version) || !(await isPublished(candidate))) {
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
  return { ...observed, distTags: recoveredTags };
}
