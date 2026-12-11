/** Read-only view of tracked registry truth during an exact-candidate retry. */
import { readPackages } from '../lib/package-graph.ts';
import { deriveAllDependencies } from './npm-manifest-dependencies.ts';
import { alreadyPublished, readPackedCandidate } from './publish-npm-candidate.ts';
import { packPackage } from './publish-npm-pack.ts';
import { restorePrepublishEvidence } from './publish-npm-tags.ts';
import {
  npmRegistryEvidence,
  type RegistryEvidence,
  type RegistryEvidenceQuery,
  type ReleaseStateDocument,
} from './registry-sync.ts';
import { verifyPublishSelection } from './verify-publish-selection.ts';

export async function candidateRecoveryQuery(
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
