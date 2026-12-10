/** Preflight, upload and verify the same set of packed artifacts on every attempt. */
import type { PackageInfo } from '../lib/package-graph.ts';
import { verifyNpmRelease, type VerifyNpmReleaseOptions } from './npm-release-verifier.ts';
import {
  alreadyPublished,
  planPackedPublish,
  type PackedCandidate,
  type registryIntegrity,
} from './publish-npm-candidate.ts';
import { publishRelease, type PublishReleaseIo } from './publish-npm-release.ts';
import { assertTagCanAdvance, candidateTags, reconcileCandidateTags } from './publish-npm-tags.ts';
import type { RegistryEvidenceQuery } from './registry-sync.ts';

export interface PackedReleaseIo extends Omit<
  PublishReleaseIo,
  'dependencies' | 'publish' | 'verify'
> {
  query: VerifyNpmReleaseOptions['query'];
  queryIntegrity: typeof registryIntegrity;
  queryRegistry: RegistryEvidenceQuery;
  publishedVersions: (name: string) => Promise<readonly string[]>;
  upload: (pkg: PackageInfo) => Promise<void>;
  moveTag: (name: string, version: string, tag: string) => Promise<void>;
  tags?: (version: string) => string[];
  delaysMs?: readonly number[];
}

export async function publishPackedRelease(
  packages: PackageInfo[],
  candidates: readonly PackedCandidate[],
  io: PackedReleaseIo,
) {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const packed = new Map(candidates.map((candidate) => [candidate.manifest.name, candidate]));
  if (
    packages.length === 0 ||
    packed.size !== packages.length ||
    packages.some((pkg) => packed.get(pkg.name)?.manifest.version !== pkg.version)
  ) {
    throw new Error('publish selection does not match the packed candidate identities');
  }

  const tags = io.tags ?? candidateTags;
  const plan = await planPackedPublish(candidates, io.publishedVersions);
  const published = (candidate: PackedCandidate) => alreadyPublished(candidate, io.queryIntegrity);

  async function checkTags(candidate: PackedCandidate, present: boolean): Promise<void> {
    const { name, version } = candidate.manifest;
    const evidence = await io.queryRegistry(name).catch((error: unknown) => {
      if (!present && /\bE404\b/u.test(String(error))) return null;
      throw error;
    });
    for (const tag of tags(version)) {
      assertTagCanAdvance(name, tag, evidence?.distTags[tag], version);
    }
  }

  // Check all selected identities and tags before the first irreversible write.
  await Promise.all(
    candidates.map(async (candidate) => {
      await checkTags(candidate, await published(candidate));
    }),
  );

  const ordered = [...plan.keys()].map((name) => byName.get(name)!);
  return publishRelease(ordered, {
    ...io,
    dependencies: plan,
    publish: async (pkg) => {
      const candidate = packed.get(pkg.name)!;
      if (await published(candidate)) {
        io.log(`[npm] ${pkg.name}@${pkg.version} already serves the candidate tarball.`);
        return;
      }
      // npm publish writes its primary tag, so check it again before upload.
      await checkTags(candidate, false);
      await io.upload(pkg);
    },
    verify: (version, pkgs) =>
      verifyNpmRelease({
        version,
        packages: pkgs.map((pkg) => pkg.name.replace('@openelement/', '')),
        query: io.query,
        integrity: new Map(candidates.map(({ manifest, integrity }) => [manifest.name, integrity])),
        verifyTags: tags,
        reconcileTags: () =>
          reconcileCandidateTags({
            candidates: ordered.map((pkg) => packed.get(pkg.name)!),
            query: io.queryRegistry,
            move: io.moveTag,
            tags,
          }),
        log: io.log,
        ...(io.delaysMs ? { delaysMs: io.delaysMs } : {}),
      }),
  });
}
