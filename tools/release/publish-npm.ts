/**
 * Build npm tarballs with `vp pack` and optionally publish them to npm.
 *
 * Runs in dependency order (leaves first) so a package is packed/published
 * only after its workspace dependencies are already available as npm tarballs.
 *
 * `vp pack` (vite-plus, staged per run by tools/lib/vp-pack.ts) is the sole
 * code and declaration generator; the final npm tarball is re-wrapped by the
 * release coordinator after metadata, dependency, peer-dependency, and Create
 * bin assembly. The deterministic archive writer and the manifest-only delta
 * proof live in tools/lib/deterministic-tar.ts; every retained step is
 * contracted in the internal pack post-processing notes (not published) — read
 * them before touching this file.
 */

import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import {
  type PackageInfo,
  packagesByVersion,
  readPackages,
  releasePublishOrder,
} from '../lib/package-graph.ts';
import { assertCleanWorktree } from '../lib/git-cleanliness.ts';
import { fileURLToPath } from 'node:url';
import { tarballPath } from '../lib/npm-tarball.ts';
import { npmView } from './npm-release-verifier.ts';
import { npmRegistryEvidence, syncRegistryState } from './registry-sync.ts';
import { npmViewVersions } from './publish-npm-versions.ts';
import { readPackedCandidate, registryIntegrity } from './publish-npm-candidate.ts';
import { candidateTags, primaryPublishTag } from './publish-npm-tags.ts';
import { runCommand } from '../lib/process.ts';
import { deriveAllDependencies } from './npm-manifest-dependencies.ts';
import { publishPackage } from './npm-publisher.ts';
import { COMMANDS, cleanStaleTarballs, selectPackages } from './publish-npm-payload.ts';
import { gitRef, packPackage, sha256File } from './publish-npm-pack.ts';
import { publishPackedRelease } from './publish-npm-coordinator.ts';
import { assertPackedDryRun, cleanPackedSource, packedDryRunDigest } from './packed-dry-run.ts';

// The coordinator re-exports the manifest/publisher surface its behavioral
// tests import; the implementations live in npm-manifest*.ts / npm-publisher.ts.
export {
  deriveAllDependencies,
  deriveDependencies,
  type DeriveDepsIo,
  importsShapeFromPackageJson,
} from './npm-manifest-dependencies.ts';
export { npmPublishTag, publishPackage, type PublishPackageIo } from './npm-publisher.ts';
// The registry read-back the publish train ends with: same module the drift
// check (@openelement/tools-release#registry-drift:check, run inside
// gate:release) reads, so the writer and both readers share one implementation.
export {
  REGISTRY_METHOD,
  RELEASE_STATE_PATH,
  npmRegistryEvidence,
  rewriteRegistryBlock,
  syncRegistryState,
  type RegistryEvidence,
  type RegistrySyncResult,
} from './registry-sync.ts';

function assertVersionConsistency(packages: PackageInfo[]): void {
  const versions = packagesByVersion(packages);
  if (versions.size <= 1) return;
  const lines = [...versions.entries()].map(
    ([version, names]) => `  ${version || '<missing>'}: ${names.join(', ')}`,
  );
  throw new Error(`Package versions are not consistent:\n${lines.join('\n')}`);
}

function parseCommand(): {
  command: string;
  dryRun: boolean;
  publish: boolean;
  packages: string[] | undefined;
} {
  const command = process.argv[2];
  if (!COMMANDS.has(command)) {
    throw new Error(
      `Usage: node tools/release/publish-npm.ts ${[...COMMANDS].join('|')} [--packages a,b | --record-packed]`,
    );
  }
  const packagesFlag = process.argv.findIndex(
    (arg) => arg === '--packages' || arg.startsWith('--packages='),
  );
  let packages: string[] | undefined;
  if (packagesFlag !== -1) {
    const flag = process.argv[packagesFlag];
    const value = flag.includes('=')
      ? flag.slice('--packages='.length)
      : process.argv[packagesFlag + 1];
    if (!value || value.startsWith('--')) {
      throw new Error('publish-npm: --packages needs a comma-separated package list.');
    }
    packages = value.split(',');
  }
  const dryRun = command.endsWith(':dry-run');
  const publish = command.startsWith('publish:');
  return { command, dryRun, publish, packages };
}

async function main(): Promise<void> {
  const { command, dryRun, publish, packages: selectedNames } = parseCommand();
  const recordPacked = process.argv.includes('--record-packed');
  const githubOutput = process.env.GITHUB_OUTPUT;
  if (recordPacked && (command !== 'publish:npm:dry-run' || selectedNames || !githubOutput)) {
    throw new Error('--record-packed needs a full publish:npm:dry-run and GITHUB_OUTPUT');
  }
  const packedSource = recordPacked ? await cleanPackedSource(process.cwd()) : undefined;
  const allPackages = await readPackages();
  const packages = selectedNames
    ? selectPackages(releasePublishOrder(allPackages), selectedNames)
    : releasePublishOrder(allPackages);
  // Dependency versions resolve against the FULL tree even for a subset pack:
  // an unselected dependency's tree version is what the packed manifest pins.
  const dependencyMap = deriveAllDependencies(allPackages);
  if (packages.length === 0) {
    throw new Error('No packages found under packages/.');
  }

  assertVersionConsistency(packages);

  if (!dryRun) {
    await assertCleanWorktree('Refusing to publish from a dirty worktree');
  }

  console.log(
    `[npm] ${command}: ${packages.length} packages in dependency order: ` +
      packages.map((pkg) => pkg.name).join(' -> '),
  );

  const releaseChannel = process.argv.includes('--release-channel');
  if (releaseChannel && publish && !dryRun) {
    // Check the whole dry-run set, even when the verified selection is smaller.
    await assertPackedDryRun(process.cwd(), process.env.OPENELEMENT_PACKED_DRY_RUN_DIGEST ?? '');
  } else {
    cleanStaleTarballs(packages);
    await Promise.all(packages.map((pkg) => packPackage(pkg, dependencyMap.get(pkg.name) ?? {})));
  }

  if (publish && dryRun) {
    // Dry-run: exercise `npm publish --dry-run` for each package, but never
    // touch the registry verifier (the version is intentionally not there).
    const digest =
      packedSource === undefined ? undefined : await packedDryRunDigest(packedSource, packages);
    for (const pkg of packages) {
      await publishPackage(pkg, true);
    }
    if (digest !== undefined && githubOutput) {
      if ((await cleanPackedSource(process.cwd())) !== packedSource) {
        throw new Error('Checkout changed during the publish dry-run');
      }
      await appendFile(githubOutput, `packed_digest=${digest}\n`);
    }
  } else if (publish) {
    const candidates = await Promise.all(packages.map(readPackedCandidate));
    const tags = releaseChannel ? candidateTags : (version: string) => [primaryPublishTag(version)];
    const receipt = await publishPackedRelease(packages, candidates, {
      publishedVersions: npmViewVersions,
      queryIntegrity: registryIntegrity,
      queryRegistry: npmRegistryEvidence,
      query: npmView,
      upload: (pkg) => publishPackage(pkg, false),
      moveTag: (name, version, tag) =>
        runCommand('npm', ['dist-tag', 'add', `${name}@${version}`, tag]),
      tags,
      // Record what npm serves. The workflow uploads the synced state as
      // `registry-release-state` for a maintainer to land by PR.
      syncRegistry: () =>
        syncRegistryState({
          root: fileURLToPath(new URL('../../', import.meta.url)),
          expectedPublished: new Map(
            candidates.map(({ manifest: { name, version } }) => [
              name,
              { version, tags: tags(version) },
            ]),
          ),
          log: console.log,
        }),
      sha: () => gitRef('HEAD'),
      tree: () => gitRef('HEAD^{tree}'),
      tarballHash: (pkg) => sha256File(tarballPath(pkg)),
      writeReceipt: async (value) => {
        await mkdir('.artifacts', { recursive: true });
        await writeFile('.artifacts/release-receipt.json', JSON.stringify(value, null, 2) + '\n');
      },
      log: console.log,
    });
    if (receipt.result !== 'published') process.exit(1);
  }

  console.log(`[npm] ${command} complete. Tarballs:`);
  for (const pkg of packages) console.log(`  ${tarballPath(pkg)}`);
}

if (import.meta.main) {
  await main();
}
