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

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  type PackageInfo,
  packagesByVersion,
  readPackages,
  releasePublishOrder,
} from '../lib/package-graph.ts';
import { assertCleanWorktree } from '../lib/git-cleanliness.ts';
import { fileURLToPath } from 'node:url';
import { tarballPath } from '../lib/npm-tarball.ts';
import { stagedDependencyName, type StagingLock } from '../lib/vp-pack-manifests.ts';
import { prepareSharedVpStagingWorkspace } from '../lib/vp-pack-tree.ts';
import { installVpStagingWorkspace } from '../lib/vp-pack.ts';
import { lockedDirectVersions, parsePnpmLockIndex } from '../repo/pnpm-lock-index.ts';
import { npmView, verifyNpmRelease } from './npm-release-verifier.ts';
import { syncRegistryState } from './registry-sync.ts';
import { deriveAllDependencies } from './npm-manifest-dependencies.ts';
import { publishPackage } from './npm-publisher.ts';
import { COMMANDS, cleanStaleTarballs, selectPackages } from './publish-npm-payload.ts';
import { gitRef, packPackage, sha256File } from './publish-npm-pack.ts';
import { publishRelease } from './publish-npm-release.ts';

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
      `Usage: node tools/release/publish-npm.ts ${[...COMMANDS].join('|')} [--packages a,b]`,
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
  const allPackages = await readPackages();
  const packages = selectedNames
    ? selectPackages(releasePublishOrder(allPackages), selectedNames)
    : releasePublishOrder(allPackages);
  // Dependency versions resolve against the FULL tree even for a subset pack:
  // an unselected dependency's tree version is what the packed manifest pins.
  const dependencyMap = deriveAllDependencies(allPackages);
  // #1715: the published manifests keep their semver ranges, but the ephemeral
  // vp staging install must use the committed lockfile's exact resolutions for
  // its DIRECT entries instead of letting npm float a range against the
  // registry at pack time. Transitive ranges are not pinned here (bounded
  // staging manifest, not a hermetic full-graph install).
  const lockIndex = parsePnpmLockIndex(await readFile('pnpm-lock.yaml', 'utf8'));
  const workspaceNames = new Set(allPackages.map((pkg) => pkg.name));
  const stagingNames = new Set<string>();
  for (const deps of dependencyMap.values()) {
    for (const [key, spec] of Object.entries(deps)) {
      const name = stagedDependencyName(key, spec);
      if (!workspaceNames.has(name)) stagingNames.add(name);
    }
  }
  const stagingLock: StagingLock = {
    lockedVersions: lockedDirectVersions(
      lockIndex,
      ['.', ...allPackages.map((pkg) => pkg.dir)],
      [...stagingNames].sort(),
    ),
    workspaceNames,
  };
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

  // Remove stale tarballs from previous pack runs so the working tree does not
  // accumulate `.tgz` artifacts.
  cleanStaleTarballs(packages);

  const tarballs: string[] = [];
  const sharedStaging = await prepareSharedVpStagingWorkspace({
    members: allPackages,
    dependencyMap,
    lock: stagingLock,
  });
  try {
    await installVpStagingWorkspace(sharedStaging, allPackages);
    const packed = await Promise.all(
      packages.map((pkg) =>
        packPackage(
          pkg,
          dependencyMap.get(pkg.name) ?? {},
          dependencyMap,
          allPackages,
          stagingLock,
          sharedStaging,
        ),
      ),
    );
    tarballs.push(...packed);
  } finally {
    await sharedStaging.cleanup();
  }

  if (publish && dryRun) {
    // Dry-run: exercise `npm publish --dry-run` for each package, but never
    // touch the registry verifier (the version is intentionally not there).
    for (const pkg of packages) {
      await publishPackage(pkg, true);
    }
  } else if (publish) {
    const receipt = await publishRelease(packages, {
      publish: (pkg) => publishPackage(pkg, dryRun),
      verify: (version, pkgs) =>
        verifyNpmRelease({
          version,
          packages: pkgs.map((pkg) => pkg.name.replace('@openelement/', '')),
          query: npmView,
        }),
      // Record what npm serves. The workflow uploads the synced state as
      // `registry-release-state` for a maintainer to land by PR.
      syncRegistry: () =>
        syncRegistryState({
          root: fileURLToPath(new URL('../../', import.meta.url)),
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
  for (const tar of tarballs) console.log(`  ${tar}`);
}

if (import.meta.main) {
  await main();
}
