/**
 * consumer-packaged-tarballs.ts — the packed-tarball resolution/freshness guard
 * and the scratch-consumer project generators of the packed-artifact consumer
 * harness (tools/release/consumer-packaged-shared.ts).
 */

import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { RETAINED_PACKAGE_NAMES } from '../repo/project-constants.ts';
import { readPackages } from '../lib/package-graph.ts';
import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../packages/create/src/version.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { spawnCommand } from '../repo/node-command.ts';
import { repoRoot } from './consumer-packaged-process.ts';
import { type PackedAppLegSpec } from './consumer-packaged-browser-phases.ts';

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
export async function readHeadCommit(): Promise<HeadCommit> {
  let result: Awaited<ReturnType<typeof spawnCommand>>;
  try {
    result = await spawnCommand('git', {
      args: ['-C', repoRoot, 'log', '-1', '--format=%H %ct', 'HEAD'],
      stdout: 'piped',
      stderr: 'piped',
    });
  } catch (cause) {
    throw new Error(
      `cannot read HEAD commit time (git is unavailable): ${(cause as Error).message} — ` +
        'the packed-consumer freshness guard needs a git checkout to compare against',
    );
  }
  const stdout = new TextDecoder().decode(result.stdout).trim();
  const stderr = new TextDecoder().decode(result.stderr).trim();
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
export async function resolvePackedAppTarballs(): Promise<PackedAppTarball[]> {
  const workspacePackages = await readPackages();
  const tarballs: PackedAppTarball[] = RETAINED_PACKAGE_NAMES.map((name) => {
    const pkg = workspacePackages.find((candidate) => candidate.name === name);
    if (!pkg) throw new Error(`Retained package missing from workspace graph: ${name}`);
    return { name, path: join(repoRoot, tarballPath(pkg)) };
  });
  for (const tarball of tarballs) {
    if (!existsSync(tarball.path)) {
      throw new Error(
        `Missing packed release artifact: ${tarball.path} (run \`pnpm --dir tools/release run pack:dry-run\` first)`,
      );
    }
  }
  await assertPackedTarballsFresh(tarballs.map((tarball) => tarball.path));
  return tarballs;
}

/**
 * The consumer app's lifecycle on the B5 Node/pnpm surface (ADR-0161): the
 * same package.json script face the create template scaffolds — `dev` runs
 * vite over the packed router plugin, `build`/`start` call the packed router
 * CLIs through node, `check` is tsc — with the packed tarballs as file:
 * dependencies and the pinned externals beside them. Subpath imports
 * (jsx-runtime, /vite) resolve through the packages' own exports maps —
 * never separate pins (same contract the packed-starter
 * consumer asserts on the generated starter manifest).
 */
export function consumerScripts(): Record<string, string> {
  return {
    dev: 'vite',
    check: 'tsc --noEmit',
    build: 'node node_modules/@openelement/router/src/cli/build.js',
    start: 'node node_modules/@openelement/router/src/cli/start.js',
  };
}

/**
 * The consumer tsconfig owns the `check` type-check surface: the leg's
 * compilerOptions (the jsx settings on the native leg) merged over the same
 * node-face base the create template's tsconfig.json ships.
 */
export function consumerTsConfig(spec: PackedAppLegSpec): Record<string, unknown> {
  return {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'bundler',
      ...spec.compilerOptions,
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      allowImportingTsExtensions: true,
    },
    include: ['app', 'vite.config.ts'],
  };
}

/**
 * The pnpm half of the hermetic seal: pnpm-workspace.yaml content overriding
 * every packed @openelement/* name to its own file: tarball. The lifecycle
 * cells below run `pnpm run check/dev/build/start` against the npm-installed
 * consumer, and pnpm >= 10 verifies dependencies before running — an
 * out-of-sync node_modules triggers a FULL re-resolution, where the packed
 * tarballs' cross-package specs (exact registry versions: ui dependencies,
 * router peers) query registry.npmjs.org for the candidate version. Before
 * the publish that fails (ERR_PNPM_NO_MATCHING_VERSION); after it, it would
 * silently mix the published copy into the packed proof — the same leak the
 * npm install seal below forbids. Overrides accept file: specs, so every
 * pnpm resolution path lands back on the local tarballs.
 *
 * The carrier must be pnpm-workspace.yaml: pnpm >= 10 no longer reads the
 * `pnpm` field from package.json, and pnpm 12 fails verify-deps-before-run
 * closed when an install would drop that field's settings
 * (ERR_PNPM_VERIFY_DEPS_BEFORE_RUN). A bare overrides-only workspace file
 * makes the scratch consumer its own workspace root, which is harmless — it
 * lists no packages, and nothing above the temp directory is a workspace.
 */
export function consumerPnpmOverridesYaml(
  tarballs: readonly PackedAppTarball[],
  baseYaml = 'overrides:\n',
): string {
  const lines = [baseYaml.trimEnd()];
  for (const tarball of tarballs) {
    lines.push(`  '${tarball.name}': 'file:${tarball.path}'`);
  }
  return `${lines.join('\n')}\n`;
}

/** The scoped overrides needed by scratch apps that opt into the Hono dev server. */
export function consumerDevServerPnpmOverridesYaml(): string {
  const lines = ['overrides:'];
  for (const [name, version] of Object.entries(DEV_SERVER_DEPENDENCY_OVERRIDES)) {
    lines.push(`  '@hono/vite-dev-server>${name}': ${version}`);
  }
  return `${lines.join('\n')}\n`;
}
