/** Read-only view of tracked registry truth during an exact-candidate retry. */
import { readPackages } from '../lib/package-graph.ts';
import { deriveAllDependencies } from './npm-manifest-dependencies.ts';
import { readPackedCandidate } from './publish-npm-candidate.ts';
import { packPackage } from './publish-npm-pack.ts';
import { restorePrepublishEvidence, registryTagDifferences } from './publish-npm-tags.ts';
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
  const observed = new Map<string, Promise<RegistryEvidence>>();
  let packInputs: ReturnType<typeof readPackages> | undefined;
  async function readEvidence(name: string): Promise<RegistryEvidence> {
    const evidence = await npmRegistryEvidence(name);
    const entry = entries.get(name);
    if (!entry || !selected.has(name)) return evidence;
    if (
      !registryTagDifferences(entry.registry ?? {}, evidence.distTags).length &&
      entry.status === 'published'
    ) {
      return evidence;
    }

    // Only an already-uploaded candidate needs re-packing here. The packed gate
    // still runs later, including every ordinary release train check.
    const allPackages = await (packInputs ??= readPackages());
    const pkg = allPackages.find((item) => item.name === name && item.version === version);
    if (!pkg) throw new Error(`no selected pack input for ${name}@${version}`);
    await packPackage(pkg, deriveAllDependencies(allPackages).get(name) ?? {});
    const recovered = await restorePrepublishEvidence(
      entry,
      evidence,
      await readPackedCandidate(pkg),
    );
    console.log(
      `[registry-drift] verified ${name}@${version} from candidate ${sha}; checking the pre-publish ledger`,
    );
    if (!recovered)
      throw new Error(`E404: ${name} was absent before the verified candidate upload`);
    return recovered;
  }
  return (name) => {
    if (!observed.has(name)) observed.set(name, readEvidence(name));
    return observed.get(name)!;
  };
}
