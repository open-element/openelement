/**
 * consumer-packaged-tarballs.ts — the packed-tarball resolution/freshness guard
 * and the scratch-consumer project generators of the packed-artifact consumer
 * harness (tools/release/consumer-packaged-native.ts).
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { PACKAGE_VERSION, RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { readPackages, tarballPath } from '../lib/package-graph.ts';
import { stringify } from 'yaml';
import { runWithOutput } from '../lib/node-command.ts';
import {
  assertConsumerDoesNotResolveIntoRepository,
  repoRoot,
  CONSUMER_NPM_FLAGS,
  runProcess,
} from './consumer-packaged-process.ts';

export interface PackedAppTarball {
  name: string;
  path: string;
}

/** HEAD identity the packed-artifact freshness guard compares against. */
interface HeadCommit {
  sha: string;
  committedAtMs: number;
}

/**
 * Read the current HEAD commit id and committer time (epoch ms).
 *
 * Fail-closed: a checkout without readable git history cannot prove the
 * tarballs correspond to it, so the consumer leg refuses to run.
 */
async function readHeadCommit(): Promise<HeadCommit> {
  let result: Awaited<ReturnType<typeof runWithOutput>>;
  try {
    result = await runWithOutput('git', ['-C', repoRoot, 'log', '-1', '--format=%H %ct', 'HEAD']);
  } catch (cause) {
    throw new Error(
      `cannot read HEAD commit time (git is unavailable): ${(cause as Error).message} — ` +
        'the packed-consumer freshness guard needs a git checkout to compare against',
    );
  }
  const stdout = result.stdout.trim();
  const stderr = result.stderr.trim();
  const [sha, seconds] = stdout.split(' ');
  const committedAtMs = Number(seconds) * 1000;
  if (!result.success || !/^[0-9a-f]{40}$/.test(sha ?? '') || !Number.isFinite(committedAtMs)) {
    throw new Error(
      `cannot read HEAD commit time from this checkout (git log exited ${result.code}): ` +
        `${stderr || stdout || '<no output>'}`,
    );
  }
  return { sha: sha!, committedAtMs };
}

/**
 * Fail-closed freshness guard for the pack:dry-run tarballs every consumer leg
 * installs BY PATH.
 *
 * The only existing binding between a tarball and the checkout is its write
 * time: `pack:dry-run` writes the tarballs after checking out HEAD, so a
 * tarball older than HEAD's committer time cannot have been built from this
 * checkout. Without this guard a local consumer leg (which, unlike CI, has no
 * step ordering behind `pack:dry-run`) would happily install pre-freeze
 * artifacts and go green attesting an older tree. The check is intentionally
 * derived from the tarball mtime and the already-available git HEAD metadata —
 * no second manifest/registry and no new config knob.
 *
 * Every stale tarball is named with its write time and HEAD's identity; the
 * remedy is the one pack step that already exists.
 */
export async function assertPackedTarballsFresh(tarballs: readonly string[]): Promise<void> {
  if (tarballs.length === 0) return;
  const head = await readHeadCommit();
  const stale: Array<{ path: string; mtimeMs: number }> = [];
  for (const path of tarballs) {
    let mtimeMs: number;
    try {
      mtimeMs = (await stat(path)).mtimeMs;
    } catch (cause) {
      throw new Error(
        `Missing packed release artifact: ${path} (run \`pnpm --dir tools/release run pack:dry-run\` in this checkout first)` +
          `\n  ${(cause as Error).message}`,
      );
    }
    if (mtimeMs < head.committedAtMs) stale.push({ path, mtimeMs });
  }
  if (stale.length === 0) {
    console.log(
      `Packed tarball freshness: ${tarballs.length} artifact(s) written after HEAD ` +
        `${head.sha.slice(0, 12)}`,
    );
    return;
  }
  const headAt = new Date(head.committedAtMs).toISOString();
  const details = stale
    .map(
      ({ path, mtimeMs }) =>
        `  ${path}\n    written ${new Date(mtimeMs).toISOString()}, before HEAD ` +
        `${head.sha.slice(0, 12)} (${headAt})`,
    )
    .join('\n');
  throw new Error(
    `Stale packed release artifact${stale.length === 1 ? '' : 's'} — the consumer leg would ` +
      `qualify a tree older than the current checkout:\n${details}\n` +
      'Run `pnpm --dir tools/release run pack:dry-run` in this checkout, then re-run the consumer leg.',
  );
}

/**
 * Resolve the pack:dry-run tarballs for the canonical retained package line
 * (#828) through the shared tarball naming helper (#793) so a new package
 * cannot escape the proof. Fails fast when pack:dry-run has not run or when
 * the tarballs predate HEAD.
 */
export async function resolvePackedAppTarballs(
  names: readonly string[] = RETAINED_PACKAGE_NAMES,
  packagesDir = join(repoRoot, 'packages'),
) {
  const workspacePackages = await readPackages(packagesDir);
  const tarballs = names.map((name) => {
    const pkg = workspacePackages.find((candidate) => candidate.name === name);
    if (!pkg) throw new Error(`Retained package missing from workspace graph: ${name}`);
    return { name, path: normalize(tarballPath(pkg)), importValues: pkg.importValues };
  });
  await assertPackedTarballsFresh(tarballs.map((tarball) => tarball.path));
  return tarballs;
}

export function packedFileSpecs(tarballs: readonly PackedAppTarball[]): Record<string, string> {
  return Object.fromEntries(tarballs.map(({ name, path }) => [name, `file:${path}`]));
}

export const consumerCompilerOptions = {
  target: 'ES2022',
  module: 'ESNext',
  moduleResolution: 'bundler',
  lib: ['ES2023', 'DOM', 'DOM.Iterable'],
  jsx: 'react-jsx',
  jsxImportSource: '@openelement/element',
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  allowImportingTsExtensions: true,
} as const;

/**
 * Pin the pnpm consumer's transitive framework edges to the candidate tarballs
 * for this test only. The override file also gives the
 * scratch app its own workspace root.
 */
export function consumerPnpmOverridesYaml(tarballs: readonly PackedAppTarball[]): string {
  return stringify({ overrides: packedFileSpecs(tarballs) });
}

type Candidate = PackedAppTarball & { version?: string };

/** Check the lock immediately, before a consumer builds or runs any candidate. */
export async function installPacked(
  cwd: string,
  packages: readonly Candidate[],
  { args = [], timeoutMs }: { args?: string[]; timeoutMs?: number } = {},
) {
  const install = await runProcess(
    'npm',
    ['install', ...CONSUMER_NPM_FLAGS, '--package-lock', '--lockfile-version=3', ...args],
    cwd,
    { timeoutMs },
  );
  if (!install.success)
    throw new Error(`Packed package installation failed in ${cwd}:\n${install.output}`);
  await assertPackedInstall(cwd, packages);
}

/** Equal version strings can hide a registry copy in a local candidate install. */
export async function assertPackedInstall(
  tmp: string,
  tarballs: readonly Candidate[],
): Promise<void> {
  const nodeModules = join(tmp, 'node_modules');
  await assertConsumerDoesNotResolveIntoRepository(nodeModules, 'Packed consumer', {
    requiredPackages: tarballs.map(({ name }) => name),
  });
  const lockPath = join(tmp, 'package-lock.json');
  let lock: {
    lockfileVersion?: unknown;
    packages?: Record<string, { version?: string; integrity?: string }>;
  } | null;
  try {
    lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch (cause) {
    throw new Error(`Packed consumer could not read or parse ${lockPath}`, { cause });
  }
  if (
    lock?.lockfileVersion !== 3 ||
    typeof lock.packages !== 'object' ||
    lock.packages === null ||
    Array.isArray(lock.packages)
  ) {
    throw new Error(
      `Packed consumer expected a version 3 npm lockfile with a packages map at ${lockPath}`,
    );
  }
  const lockedPaths = Object.keys(lock.packages);
  for (const { name, path, version = PACKAGE_VERSION } of tarballs) {
    const entry = `node_modules/${name}`;
    const installed = JSON.parse(readFileSync(join(nodeModules, name, 'package.json'), 'utf8')) as {
      name?: string;
      version?: string;
    };
    const digest = createHash('sha512').update(readFileSync(path)).digest('base64');
    if (
      installed.name !== name ||
      installed.version !== version ||
      lock.packages[entry]?.version !== version ||
      lock.packages[entry]?.integrity !== `sha512-${digest}` ||
      lockedPaths.some((key) => key.endsWith(`/${entry}`))
    ) {
      throw new Error(`Packed consumer did not install one exact candidate copy of ${name}`);
    }
  }
}
