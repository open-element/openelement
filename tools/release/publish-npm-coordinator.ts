import type { RegistryEvidenceQuery, RegistrySyncResult } from './registry-sync.ts';
import { assertTagCanAdvance, candidateTags, reconcileCandidateTags } from './publish-npm-tags.ts';
import {
  alreadyPublished,
  planPackedPublish,
  type PackedCandidate,
  type registryIntegrity,
} from './publish-npm-candidate.ts';
import { verifyNpmRelease, type VerifyNpmReleaseOptions } from './npm-release-verifier.ts';
import type { PackageInfo } from '../lib/package-graph.ts';

/**
 * The release outcome/receipt contract and publishRelease: per-package outcome classification, the receipt record and one release run over the selected packages.
 */

interface ReleasePackageOutcome {
  name: string;
  version: string;
  published: boolean;
  verified: boolean;
  error?: string;
}

export interface ReleaseReceipt {
  schemaVersion: 1;
  sha: string;
  tree: string;
  version: string;
  tarballs: Record<string, string>;
  packages: ReleasePackageOutcome[];
  result: 'published' | 'partial' | 'failed';
  /** The registry read-back written back after a complete publish. */
  registrySync?: RegistrySyncResult;
  generatedAt: string;
}

export interface PublishReleaseIo {
  publish: (pkg: PackageInfo) => Promise<void>;
  dependencies?: ReadonlyMap<string, readonly string[]>;
  verify: (version: string, packages: PackageInfo[]) => Promise<void>;
  /**
   * Post-publish registry read-back (tools/release/registry-sync.ts): the
   * train's last step, so the tracked registry block and the site's display
   * constants name what npm actually serves. A failure here marks the release
   * `failed` — the same class as a failed registry verification.
   */
  syncRegistry?: () => Promise<RegistrySyncResult>;
  sha: () => Promise<string>;
  tree: () => Promise<string>;
  tarballHash: (pkg: PackageInfo) => Promise<string>;
  writeReceipt: (receipt: ReleaseReceipt) => Promise<void>;
  log: (message: string) => void;
}

/**
 * Publish every package, verify every published package against the registry,
 * write the registry read-back into the tracked release-state, and always emit
 * a per-package receipt bound to the exact SHA/tree/tarball hashes. Partial
 * publication is recorded as partial (never reported as overall success) and a
 * re-run safely resumes: `publishPackage` skips versions that already exist.
 */
export async function publishRelease(
  packages: PackageInfo[],
  io: PublishReleaseIo,
): Promise<ReleaseReceipt> {
  const version = packages[0]?.version ?? '';
  const [sha, tree] = [await io.sha(), await io.tree()];
  const tarballs: Record<string, string> = {};
  for (const pkg of packages) tarballs[pkg.name] = await io.tarballHash(pkg);

  const outcomes: ReleasePackageOutcome[] = [];
  const completed = new Set<string>();
  for (const pkg of packages) {
    try {
      const blockedBy = io.dependencies?.get(pkg.name)?.filter((name) => !completed.has(name));
      if (blockedBy?.length)
        throw new Error(`blocked by unpublished dependencies: ${blockedBy.join(', ')}`);

      await io.publish(pkg);
      completed.add(pkg.name);
      outcomes.push({ name: pkg.name, version: pkg.version, published: true, verified: false });
    } catch (error) {
      outcomes.push({
        name: pkg.name,
        version: pkg.version,
        published: false,
        verified: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const publishedCount = outcomes.filter((outcome) => outcome.published).length;
  let result: ReleaseReceipt['result'] =
    publishedCount === outcomes.length ? 'published' : publishedCount > 0 ? 'partial' : 'failed';

  if (result === 'published') {
    try {
      await io.verify(version, packages);
      for (const outcome of outcomes) outcome.verified = true;
    } catch (error) {
      result = 'failed';
      const message = error instanceof Error ? error.message : String(error);
      for (const outcome of outcomes) outcome.error = message;
    }
  } else {
    io.log(
      `[npm] partial publish: published=${
        outcomes
          .filter((o) => o.published)
          .map((o) => o.name)
          .join(',') || 'none'
      }; missing=${
        outcomes
          .filter((o) => !o.published)
          .map((o) => o.name)
          .join(',') || 'none'
      } (registry verification skipped; re-run to resume)`,
    );
  }

  // Final step of a complete publish: write the registry's own answers back
  // into the tracked release-state and the site's display constants. A failure
  // here is a train failure — the whole point is that the tracked truth cannot
  // silently lag the registry (the alpha.12 E400 legacy).
  let registrySync: RegistrySyncResult | undefined;
  if (result === 'published') {
    try {
      registrySync = await (io.syncRegistry?.() ?? Promise.resolve(undefined));
    } catch (error) {
      result = 'failed';
      const message = error instanceof Error ? error.message : String(error);
      for (const outcome of outcomes) {
        outcome.verified = false;
        outcome.error = message;
      }
    }
  }

  const receipt: ReleaseReceipt = {
    schemaVersion: 1,
    sha,
    tree,
    version,
    tarballs,
    packages: outcomes,
    result,
    ...(registrySync ? { registrySync } : {}),
    generatedAt: new Date().toISOString(),
  };
  await io.writeReceipt(receipt);
  io.log(
    `[npm] release receipt: ${result} (${
      outcomes.filter((o) => o.verified).length
    }/${outcomes.length} verified)`,
  );
  return receipt;
}

/** Preflight, upload and verify the same set of packed artifacts on every attempt. */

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
