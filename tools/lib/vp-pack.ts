/**
 * vp pack staging: the npm payload generator.
 *
 * `vp pack` (vite-plus 1.0.0 / tsdown unbundle) is the sole code and
 * declaration generator for the packed npm tarballs. Its contract: the
 * tarball paths, the raw manifest shape (name/version/type/main/types and
 * exports with types+import+default over `src/*.js`/`src/*.d.ts`), and the
 * coordinator post-processing contract
 * (the internal pack post-processing notes, not published).
 *
 * The vp toolchain is staged per pack run in a temp workspace and never
 * enters the repository tree:
 *   - the staging root carries one `node_modules` with the pinned vite-plus
 *     toolchain, `vite` aliased to `@voidzero-dev/vite-plus-core` (a vp pack
 *     hard requirement — it refuses to run against real vite);
 *   - each staged package carries a manifest whose `dependencies` mirror the
 *     published derivation, so tsdown externalizes exactly the specifiers the
 *     published manifest declares (self-references included — published
 *     modules keep bare `@openelement/*` self-imports);
 *   - workspace members are symlinked under `node_modules/@openelement/` so
 *     declaration emit resolves cross-package types from source.
 *
 * The verified pack recipe (G0.5 probe, .zcode/workflow-drafts/g0-half-report.md):
 *   - the 8 client-runtime modules are explicit entries: no package-internal
 *     import edge keeps them reachable (they are resolved by file path at
 *     consumer build time, `runtimeModulePath`), so an entry-less pack drops
 *     their factory exports;
 *   - `fixedExtension: false` — under `type: "module"` the payload emits
 *     `.js`/`.d.ts`, which `runtimeModulePath`'s `.js` fallback resolves
 *     without any source change;
 *   - `treeshake: false` + `unbundle: true` — per-module output mirroring the
 *     source layout, nothing pruned;
 *   - JSON imports stay external (`deps.neverBundle`) and ship as verbatim
 *     assets, matching the `import ... with { type: "json" }` contract.
 */

import { mkdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { spawnCommand, type CommandResult } from '../repo/node-command.ts';
import { runWithOutput } from './process.ts';
import type { PackageInfo } from './package-graph.ts';
import type { StagingLock } from './vp-pack-manifests.ts';
import type { VpStagedWorkspace } from './vp-pack-tree.ts';
import { expectedStagingVersion } from './vp-pack-manifests.ts';
import { stripPackAnsi } from './vp-pack-entries.ts';

/**
 * Complete the staging: npm-install the shared node_modules (lifecycle
 * scripts off — the staged deps ship their platform binaries as optional
 * dependencies), then symlink every workspace member under
 * `node_modules/@openelement/` so declaration emit resolves cross-package
 * types from source.
 *
 * `--legacy-peer-deps` is part of the recipe, not an escape hatch: the
 * staging's `vite` is the vite-plus ALIAS (VITE_ALIAS_SPEC), and npm checks
 * engine peer ranges (e.g. `@tailwindcss/vite`'s `^5.2 || ^6 || ^7 || ^8`)
 * against the alias target's own VERSION number (`1.0.0`) — a numbering
 * artifact of the alias, not a real incompatibility. Without the flag, any
 * staged package whose source reaches a vite-engine peer (the router's
 * tailwind preset since C2) cannot resolve at all.
 */
/**
 * The staging install argv.
 *
 * `--include=dev` is REQUIRED, not cosmetic: the staging pins its toolchain
 * (`vite-plus` and the aliased vite-plus core) in `devDependencies` on purpose,
 * so the toolchain can never leak into a published package's runtime deps — and
 * npm derives `omit=dev` from an ambient `NODE_ENV=production` (a common CI /
 * shell setting). Without the explicit include, npm installs successfully while
 * silently skipping the toolchain, and the failure only surfaces later as an
 * ENOENT spawn of `<staging>/node_modules/.bin/vp`. The staging install must
 * therefore state its own environment instead of inheriting the caller's.
 */
export const VP_STAGING_INSTALL_ARGS: readonly string[] = [
  'install',
  '--prefer-offline',
  '--include=dev',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--legacy-peer-deps',
];

/** The staged CLI `vp pack` runs; the host needs no global vp installation. */
export function vpStagingCliPath(stagingRoot: string): string {
  // npm's Windows shim is `vp.cmd` (CreateProcess cannot execute the
  // extensionless POSIX wrapper), so the staged CLI path must carry the
  // platform's shim suffix there. POSIX keeps the extensionless shim.
  return `${stagingRoot}/node_modules/.bin/vp${process.platform === 'win32' ? '.cmd' : ''}`;
}

/**
 * The spawn plan for the staged `vp pack` CLI.
 *
 * POSIX spawns the staged extensionless shim directly. Windows cannot: npm's
 * shim there is `vp.cmd`, and CreateProcess cannot execute a batch file. Passing
 * it to cmd.exe breaks on the quoting of a path that legitimately mixes `\`
 * and `/` (the first Windows gate run showed
 * `'"C:\...\vp.cmd"' is not recognized`), so Windows goes through
 * `npm exec`, which is already the proven cross-platform launcher in this file
 * (`installVpStagingWorkspace` spawns `npm` the same way) and resolves the
 * staging's LOCAL bin first.
 */
export function vpStagingPackSpawn(stagingRoot: string): { command: string; args: string[] } {
  const cli = vpStagingCliPath(stagingRoot);
  if (process.platform !== 'win32') return { command: cli, args: ['pack'] };
  return { command: 'npm', args: ['exec', '--', 'vp', 'pack'] };
}

/**
 * Fail fast with an actionable message when the staging toolchain did not land.
 * A missing binary must never reach the pack assembler as a bare spawn ENOENT.
 */
export function assertVpStagingCli(stagingRoot: string, installOutput = ''): void {
  const cli = vpStagingCliPath(stagingRoot);
  let usable = false;
  try {
    usable = statSync(cli).isFile() || statSync(cli).isSymbolicLink();
  } catch {
    usable = false;
  }
  if (usable) return;
  throw new Error(
    `[vp-pack] the staging toolchain CLI ${cli} is missing after npm install. ` +
      'The staging manifest declares vite-plus and the aliased vite-plus core in devDependencies, ' +
      'so an inherited production npm environment (NODE_ENV=production -> omit=dev) would skip them; ' +
      `the install must include dev dependencies.${installOutput ? `\n${installOutput}` : ''}`,
  );
}

/**
 * Verify the installed staging tree carries the exact DIRECT lockfile versions
 * the manifests asked for (#1715). npm resolving a direct entry differently (a
 * stale cache, a duplicate, a future re-resolution path) must fail closed
 * before the pack runs. Transitive ranges are not covered by this bounded
 * check; see the `StagingLock` boundary note.
 */
export function assertStagedDependencyVersions(stagingRoot: string, lock: StagingLock): void {
  const manifest = JSON.parse(readFileSync(`${stagingRoot}/package.json`, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  for (const [key, spec] of Object.entries(manifest.dependencies ?? {})) {
    const expected = expectedStagingVersion(key, spec, lock);
    if (expected === '') continue;
    let installed = '';
    try {
      installed = (
        JSON.parse(readFileSync(`${stagingRoot}/node_modules/${key}/package.json`, 'utf8')) as {
          version?: unknown;
        }
      ).version as string;
    } catch {
      throw new Error(
        `[vp-pack] staging dependency ${key} is not installed at the staging root; ` +
          `the staging install did not honour the manifest (expected ${expected})`,
      );
    }
    if (installed !== expected) {
      throw new Error(
        `[vp-pack] staging dependency ${key} installed ${JSON.stringify(installed)} but ` +
          `pnpm-lock.yaml pins ${JSON.stringify(expected)}; the staging install re-resolved a ` +
          'floating range instead of the committed resolution',
      );
    }
  }
}

export async function installVpStagingWorkspace(
  staged: Pick<VpStagedWorkspace, 'stagingRoot' | 'lock'>,
  members: readonly PackageInfo[],
): Promise<void> {
  const install = await runWithOutput('npm', [...VP_STAGING_INSTALL_ARGS], {
    cwd: staged.stagingRoot,
  });
  if (!install.success) {
    throw new Error(
      `[vp-pack] npm install failed in the vp staging workspace:\n${install.stdout}\n${install.stderr}`,
    );
  }
  // Fail fast, before the tarball assembler: a silently-skipped toolchain must
  // read as a toolchain error, not as an ENOENT from a later spawn.
  assertVpStagingCli(staged.stagingRoot, `${install.stdout}\n${install.stderr}`);
  assertStagedDependencyVersions(staged.stagingRoot, staged.lock);
  const scopeDir = `${staged.stagingRoot}/node_modules/@openelement`;
  mkdirSync(scopeDir, { recursive: true });
  for (const member of members) {
    if (!member.name.startsWith('@openelement/')) continue;
    const short = member.name.slice('@openelement/'.length);
    const link = `${scopeDir}/${short}`;
    try {
      // Resolved relative to the link's own directory (node_modules/@openelement/).
      symlinkSync(`../../${member.dir.split('/').pop()!}`, link);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
    }
  }
}

/**
 * Run `vp pack` in the staged package directory and return the combined
 * output for classification. The CLI comes from the staged node_modules —
 * the host needs no global vp installation.
 *
 * This is the repository's ONE surviving vp BUILT-IN call (the `vp fmt` /
 * `vp lint` / `vp check` built-ins are not the repo's tools: they discover
 * their own config, report a different verdict on this tree, and are never
 * invoked here). It is therefore also the one call that needs its own shield:
 * `vp pack` reads no input, so the spawn closes stdin (an inherited terminal
 * can turn an unexpected prompt into a release that hangs with no output) and
 * carries a hard budget (a wedged toolchain must fail the release with a
 * diagnosis, never block it). The abort kills the spawned CLI; a grandchild it
 * left behind in another process group is not ours to reap — the budget bounds
 * the wait, not the toolchain's internal process handling.
 *
 * Retirement condition (P5): this call, `vpStagingCliPath` and
 * `installVpStagingWorkspace` are the whole of the vp-pack coupling. It is
 * deletable the day a repository-owned Node packer (rolldown/tsdown configured
 * in-tree) emits the same unbundled per-module dist + declaration shape; the
 * verification is the existing tarball/manifest consumer checks, not a new
 * harness. If a second vp built-in appears anywhere in this repository, the
 * retirement did not happen — it spread.
 */
export const VP_PACK_TIMEOUT_MS = 10 * 60_000;

export async function runVpPack(
  staged: VpStagedWorkspace,
  timeoutMs: number = VP_PACK_TIMEOUT_MS,
): Promise<string> {
  const plan = vpStagingPackSpawn(staged.stagingRoot);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  let result: CommandResult;
  try {
    result = await spawnCommand(plan.command, {
      args: plan.args,
      cwd: staged.packDir,
      // Never the terminal: a build tool that waits on a stream must fail the
      // release instead of hanging it.
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  const decoder = new TextDecoder();
  const output = `${decoder.decode(result.stdout)}\n${decoder.decode(result.stderr)}`;
  if (timedOut) {
    throw new Error(
      `[vp-pack] vp pack exceeded its ${timeoutMs} ms budget and was killed ` +
        `(cwd=${staged.packDir}). The staged toolchain stopped producing output; ` +
        `diagnose it before raising the budget:\n${stripPackAnsi(output)}`,
    );
  }
  if (!result.success) {
    throw new Error(`[vp-pack] vp pack exited ${result.code}:\n${stripPackAnsi(output)}`);
  }
  return output;
}
