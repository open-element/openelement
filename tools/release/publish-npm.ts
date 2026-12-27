/**
 * Pack npm tarballs with `vp pack` and optionally publish them.
 *
 * Commands: pack | pack:dry-run | publish:npm | publish:npm:dry-run
 * Flags: --packages a,b (subset) | --record-packed (publish:npm:dry-run only) |
 * --receipt (publish commands only; writes .artifacts/release-receipt.json).
 */
import { assertPublicReleaseVersion, npmPublishTag, prereleaseChannel } from '../lib/version.ts';
import { formatError } from '@openelement/element';
import { compare } from 'semver';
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
  planPackedPublish,
  publishedVersions,
  readPackedCandidate,
} from './publish-npm-candidate.ts';
import { deriveAllDependencies } from './npm-manifest-dependencies.ts';
import { NpmViewError, npmView } from './npm-release-verifier.ts';
import { packPackage } from './publish-npm-pack.ts';
import { isMainModule } from '../lib/is-main-module.ts';

const COMMANDS = new Set(['pack', 'pack:dry-run', 'publish:npm', 'publish:npm:dry-run']);

export type PublishCommand = 'pack' | 'pack:dry-run' | 'publish:npm' | 'publish:npm:dry-run';

export interface PublishOptions {
  command: PublishCommand;
  dryRun: boolean;
  publish: boolean;
  packages?: string[];
  recordPacked: boolean;
  receipt: boolean;
}

export function selectPackages(all: PackageInfo[], names: readonly string[]): PackageInfo[] {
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

export function assertVersionConsistency(packages: PackageInfo[]): void {
  const versions = packagesByVersion(packages);
  if (versions.size <= 1) return;
  const lines = [...versions.entries()].map(
    ([version, names]) => `  ${version || '<missing>'}: ${names.join(', ')}`,
  );
  throw new Error(`Package versions are not consistent:\n${lines.join('\n')}`);
}

/** Build one package's npm publish invocation without touching the registry. */
export function npmPublishArgs(
  tarball: string,
  version: string,
  options: { dryRun: boolean; githubActions?: boolean },
): string[] {
  const args = ['publish', tarball, '--access', 'public'];
  if (options.dryRun) args.push('--dry-run');
  else if (options.githubActions) args.push('--provenance');
  if (version.includes('-')) args.push('--tag', npmPublishTag(version));
  return args;
}

/**
 * Dist-tags a publish advances. The 1.0 prerelease line rides `latest` and
 * also advances its own channel tag (`@alpha`, `@beta` or `@rc`); older lines
 * publish only to their channel tag, and stable lines only to `latest`.
 */
export function publishDistTags(version: string): string[] {
  const channel = prereleaseChannel(version);
  if (!channel) return ['latest'];
  const primary = npmPublishTag(version);
  return primary === 'latest' ? [primary, channel] : [primary];
}

/** Tags beyond npm publish's primary dist-tag target. */
export function extraPublishTags(version: string): string[] {
  return publishDistTags(version).slice(1);
}

export function distTagAddArgs(name: string, version: string, tag: string): string[] {
  return ['dist-tag', 'add', `${name}@${version}`, tag];
}

export type DistTagMover = (name: string, version: string, tag: string) => Promise<void>;

/** Read npm's current owner of a dist-tag; an absent tag/package (E404) reads as undefined. */
export async function currentDistTag(
  name: string,
  tag: string,
  query: (specifier: string, field: string) => Promise<string> = npmView,
): Promise<string | undefined> {
  try {
    return await query(`${name}@${tag}`, 'version');
  } catch (error) {
    if (error instanceof NpmViewError && /\bE404\b/u.test(error.message)) return undefined;
    throw error;
  }
}

/** Add absent/older tags, skip an equal tag, and refuse moving a tag back to an older version. */
export function planTagAdvance(
  name: string,
  tag: string,
  current: string | undefined,
  version: string,
): 'add' | 'skip' {
  if (current === undefined || current === '') return 'add';
  const order = compare(current, version);
  if (order > 0) {
    throw new Error(
      `${name} dist-tag ${tag} points to newer ${current}; refusing to move it back to ${version}`,
    );
  }
  return order === 0 ? 'skip' : 'add';
}

/** Advance the additional channel tags after a publish or an already-published skip. */
export async function ensureAdditionalDistTags(
  pkg: Pick<PackageInfo, 'name' | 'version'>,
  options: {
    dryRun: boolean;
    read: (name: string, tag: string) => Promise<string | undefined>;
    move: DistTagMover;
    log?: (line: string) => void;
  },
): Promise<string[]> {
  if (options.dryRun) return [];
  const moved: string[] = [];
  for (const tag of extraPublishTags(pkg.version)) {
    const current = await options.read(pkg.name, tag);
    const action = planTagAdvance(pkg.name, tag, current, pkg.version);
    if (action === 'skip') {
      options.log?.(`[npm] ${pkg.name}@${pkg.version}: dist-tag ${tag} already at ${current}`);
      continue;
    }
    await options.move(pkg.name, pkg.version, tag);
    moved.push(tag);
    options.log?.(
      `[npm] ${pkg.name}@${pkg.version}: dist-tag ${tag} advanced${current ? ` from ${current}` : ''}`,
    );
  }
  return moved;
}

async function moveDistTag(name: string, version: string, tag: string): Promise<void> {
  await runCommand('npm', distTagAddArgs(name, version, tag));
}

async function publishPackage(pkg: PackageInfo, dryRun: boolean): Promise<void> {
  assertPublicReleaseVersion(pkg.version);
  const tarball = tarballPath(pkg);
  if (!dryRun && (await alreadyPublished(await readPackedCandidate(pkg)))) {
    console.log(`[npm] ${pkg.name}@${pkg.version} already published; skipping.`);
    await ensureAdditionalDistTags(pkg, {
      dryRun,
      read: currentDistTag,
      move: moveDistTag,
      log: console.log,
    });
    return;
  }
  const args = npmPublishArgs(tarball, pkg.version, {
    dryRun,
    githubActions: process.env.GITHUB_ACTIONS === 'true',
  });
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
        await ensureAdditionalDistTags(pkg, {
          dryRun,
          read: currentDistTag,
          move: moveDistTag,
          log: console.log,
        });
        return;
      }
    }
    throw error;
  }
  await ensureAdditionalDistTags(pkg, {
    dryRun,
    read: currentDistTag,
    move: moveDistTag,
    log: console.log,
  });
}

export function parsePublishArgs(argv: readonly string[]): PublishOptions {
  const [command = '', ...rest] = argv;
  if (!COMMANDS.has(command))
    throw new Error(
      `Usage: node tools/release/publish-npm.ts ${[...COMMANDS].join('|')} [--packages a,b | --record-packed | --receipt]`,
    );
  let packages: string[] | undefined;
  let recordPacked = false;
  let receipt = false;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]!;
    // `vp run`/pnpm may forward the conventional `--` separator.
    if (arg === '--') continue;
    if (arg === '--record-packed') {
      recordPacked = true;
      continue;
    }
    if (arg === '--receipt') {
      receipt = true;
      continue;
    }
    if (arg === '--packages' || arg.startsWith('--packages=')) {
      if (packages !== undefined) throw new Error('publish-npm: --packages may be given once.');
      const value = arg === '--packages' ? rest[index + 1] : arg.slice('--packages='.length);
      if (arg === '--packages') index += 1;
      if (!value || value.startsWith('--'))
        throw new Error('publish-npm: --packages needs a comma-separated package list.');
      packages = value.split(',');
      continue;
    }
    throw new Error(`publish-npm: unknown argument '${arg}'.`);
  }
  return {
    command: command as PublishCommand,
    dryRun: command.endsWith(':dry-run'),
    publish: command.startsWith('publish:'),
    packages,
    recordPacked,
    receipt,
  };
}

/** Reject flag combinations that would blur a dry run, publish or receipt. */
export function validatePublishArgs(
  options: PublishOptions,
  githubOutput: string | undefined,
): void {
  if (
    options.recordPacked &&
    (options.command !== 'publish:npm:dry-run' || options.packages !== undefined || !githubOutput)
  ) {
    throw new Error('--record-packed needs a full publish:npm:dry-run and GITHUB_OUTPUT');
  }
  if (options.receipt && !options.publish) {
    throw new Error('--receipt is only valid with publish:npm or publish:npm:dry-run');
  }
}

async function main(): Promise<void> {
  const options = parsePublishArgs(process.argv.slice(2));
  const { command, dryRun, publish, packages: selectedNames, recordPacked, receipt } = options;
  const githubOutput = process.env.GITHUB_OUTPUT;
  validatePublishArgs(options, githubOutput);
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
    await Promise.all(
      packages.map((pkg) =>
        packPackage(pkg, dependencyMap.get(pkg.name) ?? {}, allPackages, dependencyMap),
      ),
    );
  }

  let orderedPackages = packages;
  if (publish && !dryRun) {
    // A subset may publish only when every hard dependency is either selected
    // for this run or already satisfies the packed range on npm.
    const candidates = await Promise.all(packages.map(readPackedCandidate));
    const plan = await planPackedPublish(candidates, publishedVersions);
    const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
    orderedPackages = [...plan.keys()].map((name) => {
      const pkg = byName.get(name);
      if (!pkg) throw new Error(`publish plan names an unselected package: ${name}`);
      return pkg;
    });
    if (orderedPackages.length !== packages.length) {
      throw new Error('publish plan does not cover the selected packages');
    }
  }

  if (publish) {
    for (const pkg of orderedPackages) await publishPackage(pkg, dryRun);
    if (recordPacked && githubOutput) {
      if ((await cleanPackedSource(process.cwd())) !== packedSource)
        throw new Error('Checkout changed during the publish dry-run');
      const digest = await packedDryRunDigest(packedSource!, packages);
      await appendFile(githubOutput, `packed_digest=${digest}\n`);
    }
  }

  if (receipt) {
    await mkdir('.artifacts', { recursive: true });
    await writeFile(
      '.artifacts/release-receipt.json',
      JSON.stringify(
        { command, packages: orderedPackages.map((pkg) => pkg.name), dryRun },
        null,
        2,
      ) + '\n',
    );
  }
  console.log(`[npm] ${command} complete. Tarballs:`);
  for (const pkg of packages) console.log(`  ${tarballPath(pkg)}`);
}

if (isMainModule(import.meta)) await main();
