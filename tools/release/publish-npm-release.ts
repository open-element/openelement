/**
 * The release outcome/receipt contract and publishRelease: per-package outcome classification, the receipt record and one release run over the selected packages.
 */
import type { PackageInfo } from '../lib/package-graph.ts';
import type { RegistrySyncResult } from './registry-sync.ts';

export interface ReleasePackageOutcome {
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
