/**
 * Pack npm tarballs with `vp pack` and optionally publish them.
 *
 * Commands: pack | pack:dry-run | publish:npm | publish:npm:dry-run
 * Flags: --packages a,b (subset) | --record-packed (publish:npm:dry-run only).
 */
import { assertPublicReleaseVersion, npmPublishTag } from '../lib/version.ts';
import { formatError } from '@openelement/element';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { readdirSync, rmSync } from 'node:fs';
import {
  type PackageInfo,
  packagesByVersion,
  readPackages,
  releasePublishOrder,
  tarballPath,
} from '../lib/package-graph.ts';
import { runCommand, runWithOutput } from '../lib/node-command.ts';
import { resolvePackageNames } from '../lib/release-roster.ts';
import {
  alreadyPublished,
  assertPackedDryRun,
  cleanPackedSource,
  packedDryRunDigest,
  readPackedCandidate,
} from './publish-npm-candidate.ts';
import { deriveAllDependencies } from './npm-manifest-dependencies.ts';
import { packPackage } from './publish-npm-pack.ts';

const COMMANDS = new Set(['pack', 'pack:dry-run', 'publish:npm', 'publish:npm:dry-run']);

function selectPackages(all: PackageInfo[], names: readonly string[]): PackageInfo[] {
  const shorts = new Map(all.map((pkg) => [pkg.name.replace('@openelement/', ''), pkg]));
  const selected = resolvePackageNames(names, shorts);
  return all.filter((pkg) => selected.has(pkg));
}

function cleanStaleTarballs(packages: PackageInfo[]): void {
  for (const pkg of packages) {
    for (const entry of readdirSync(pkg.dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.tgz')) rmSync(`${pkg.dir}/${entry.name}`);
    }
  }
}

async function assertCleanWorktree(refusal: string): Promise<void> {
  const output = await runWithOutput('git', ['status', '--porcelain']);
  if (!output.success) throw new Error(`git status failed with exit code ${output.code}`);
  const dirty = output.stdout.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (dirty.length > 0) throw new Error(`${refusal}:\n${dirty.join('\n')}`);
}

function assertVersionConsistency(packages: PackageInfo[]): void {
  const versions = packagesByVersion(packages);
  if (versions.size <= 1) return;
  const lines = [...versions.entries()].map(
    ([version, names]) => `  ${version || '<missing>'}: ${names.join(', ')}`,
  );
  throw new Error(`Package versions are not consistent:\n${lines.join('\n')}`);
}

async function publishPackage(pkg: PackageInfo, dryRun: boolean): Promise<void> {
  assertPublicReleaseVersion(pkg.version);
  const tarball = tarballPath(pkg);
  if (!dryRun && (await alreadyPublished(await readPackedCandidate(pkg)))) {
    console.log(`[npm] ${pkg.name}@${pkg.version} already published; skipping.`);
    return;
  }
  const args = ['publish', tarball, '--access', 'public'];
  if (dryRun) args.push('--dry-run');
  else if (process.env.GITHUB_ACTIONS === 'true') args.push('--provenance');
  if (pkg.version.includes('-')) args.push('--tag', npmPublishTag(pkg.version));
  try {
    await runCommand('npm', args);
  } catch (error) {
    const message = formatError(error);
    if (
      !dryRun &&
      (message.includes('E403') || message.includes('previously published versions'))
    ) {
      if (await alreadyPublished(await readPackedCandidate(pkg))) {
        console.log(`[npm] ${pkg.name}@${pkg.version} already published; skipping.`);
        return;
      }
    }
    throw error;
  }
}

function parseArgs() {
  const command = process.argv[2] ?? '';
  if (!COMMANDS.has(command))
    throw new Error(
      `Usage: node tools/release/publish-npm.ts ${[...COMMANDS].join('|')} [--packages a,b | --record-packed]`,
    );
  const flag = process.argv.findIndex(
    (arg) => arg === '--packages' || arg.startsWith('--packages='),
  );
  let packages: string[] | undefined;
  if (flag !== -1) {
    const raw = process.argv[flag]!;
    const value = raw.includes('=') ? raw.slice('--packages='.length) : process.argv[flag + 1];
    if (!value || value.startsWith('--'))
      throw new Error('publish-npm: --packages needs a comma-separated package list.');
    packages = value.split(',');
  }
  return {
    command,
    dryRun: command.endsWith(':dry-run'),
    publish: command.startsWith('publish:'),
    packages,
    recordPacked: process.argv.includes('--record-packed'),
  };
}

async function main(): Promise<void> {
  const { command, dryRun, publish, packages: selectedNames, recordPacked } = parseArgs();
  const githubOutput = process.env.GITHUB_OUTPUT;
  if (recordPacked && (command !== 'publish:npm:dry-run' || selectedNames || !githubOutput)) {
    throw new Error('--record-packed needs a full publish:npm:dry-run and GITHUB_OUTPUT');
  }
  const packedSource = recordPacked ? await cleanPackedSource(process.cwd()) : undefined;
  const allPackages = await readPackages();
  const packages = selectedNames
    ? selectPackages(releasePublishOrder(allPackages), selectedNames)
    : releasePublishOrder(allPackages);
  if (packages.length === 0) throw new Error('No packages found under packages/.');
  assertVersionConsistency(packages);
  console.log(
    `[npm] ${command}: ${packages.length} packages in dependency order: ` +
      packages.map((pkg) => pkg.name).join(' -> '),
  );

  const packedDigest = process.env.OPENELEMENT_PACKED_DRY_RUN_DIGEST;
  if (publish && !dryRun && packedDigest) {
    await assertPackedDryRun(process.cwd(), packedDigest);
  } else {
    if (publish && !dryRun) await assertCleanWorktree('Refusing to publish from a dirty worktree');
    cleanStaleTarballs(packages);
    const dependencyMap = deriveAllDependencies(allPackages);
    await Promise.all(packages.map((pkg) => packPackage(pkg, dependencyMap.get(pkg.name) ?? {})));
  }

  if (publish) {
    for (const pkg of packages) await publishPackage(pkg, dryRun);
    if (recordPacked && githubOutput) {
      if ((await cleanPackedSource(process.cwd())) !== packedSource)
        throw new Error('Checkout changed during the publish dry-run');
      const digest = await packedDryRunDigest(packedSource!, packages);
      await appendFile(githubOutput, `packed_digest=${digest}\n`);
    }
  }

  if (process.argv.includes('--receipt')) {
    await mkdir('.artifacts', { recursive: true });
    await writeFile(
      '.artifacts/release-receipt.json',
      JSON.stringify({ command, packages: packages.map((pkg) => pkg.name), dryRun }, null, 2) +
        '\n',
    );
  }
  console.log(`[npm] ${command} complete. Tarballs:`);
  for (const pkg of packages) console.log(`  ${tarballPath(pkg)}`);
}

if (import.meta.main) await main();
