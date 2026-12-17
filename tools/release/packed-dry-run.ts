/** Bind the same-job consumers to the checkout and archives exercised by npm publish --dry-run. */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { type PackageInfo, readPackages, releasePublishOrder } from '../lib/package-graph.ts';
import { runCaptured } from '../lib/node-command.ts';
import { readPackedCandidate } from './publish-npm-candidate.ts';

export async function cleanPackedSource(repoRoot: string): Promise<string> {
  const status = await runCaptured(
    ['git', 'status', '--porcelain=v1', '--untracked-files=normal'],
    {
      cwd: repoRoot,
    },
  );
  if (status !== '') {
    throw new Error(`Prepacked dry-run requires a clean checkout:\n${status}`);
  }
  return (await runCaptured(['git', 'rev-parse', 'HEAD'], { cwd: repoRoot })).trim();
}

export async function packedDryRunDigest(
  source: string,
  packages: readonly PackageInfo[],
): Promise<string> {
  const archives = await Promise.all(
    packages.map(async (pkg) => {
      const { manifest, integrity } = await readPackedCandidate(pkg);
      return [manifest.name, manifest.version, integrity];
    }),
  );
  return createHash('sha256')
    .update(JSON.stringify([source, archives]))
    .digest('hex');
}

export async function assertPackedDryRun(repoRoot: string, expected: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/u.test(expected)) {
    throw new Error('Missing or invalid same-job publish dry-run digest');
  }
  const source = await cleanPackedSource(repoRoot);
  const packages = releasePublishOrder(await readPackages(join(repoRoot, 'packages')));
  if ((await packedDryRunDigest(source, packages)) !== expected) {
    throw new Error('Same-job publish dry-run digest differs from the checkout or archives');
  }
  console.log(`Checked ${packages.length} archives from npm publish dry-run at ${source}`);
}
