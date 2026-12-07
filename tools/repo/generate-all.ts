/**
 * Runs every generator script declared by every workspace.
 *
 * Discovery is canonical (tools/repo/workspace-tasks.ts): the workspace list
 * comes from the root pnpm-workspace.yaml `packages` globs and the generator
 * set from each workspace's `generate:*` package.json scripts. Adding a
 * generator script enrolls it here automatically — there is no list to keep.
 * This module is only the discovery-to-dispatch bridge: each generator task
 * runs as one vp-dispatched task (tools/repo/vp-dispatch.ts), serially, and
 * the first failure stops the run. Classification (--check wiring, emitter
 * rules, orphan detection) stays in check-generator-gates.ts; nothing here
 * re-resolves workspaces or tasks beyond what discovery already produced.
 */
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { spawnCommand } from './node-command.ts';
import { generatorEntries, readWorkspaces, type ScriptEntry } from './workspace-tasks.ts';
import { vpExecutable, vpTaskArgv } from './vp-dispatch.ts';

/**
 * Generator tasks that read outputs written by Wave 1 generators:
 *   - `packages/ui#generate:ui-cem` reads `packages/ui/src/generated-manifest.json`
 *     (`packages/ui#generate:ui-manifest`);
 *   - `www#generate:api-reference` reads `packages/ui/src/generated-manifest.json`
 *     (`packages/ui#generate:ui-manifest`);
 *   - `www#generate:nav` scans `www/app/routes` (`www#generate:article-routes`).
 */
const SECOND_WAVE_TASKS = new Set([
  'packages/ui#generate:ui-cem',
  'www#generate:api-reference',
  'www#generate:nav',
]);

export function planGeneratorWaves(entries: readonly ScriptEntry[]): ScriptEntry[][] {
  const wave1: ScriptEntry[] = [];
  const wave2: ScriptEntry[] = [];
  for (const entry of entries) {
    if (SECOND_WAVE_TASKS.has(`${entry.workspace}#${entry.taskKey}`)) {
      wave2.push(entry);
    } else {
      wave1.push(entry);
    }
  }
  return [wave1, wave2].filter((wave) => wave.length > 0);
}

async function main(): Promise<void> {
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const workspaces = await readWorkspaces(repoRoot);
  const entries = generatorEntries(workspaces).sort((a, b) =>
    `${a.workspace}#${a.taskKey}`.localeCompare(`${b.workspace}#${b.taskKey}`),
  );

  if (entries.length === 0) {
    console.error('generate:all: no generate:* scripts found — refusing to vacuously pass.');
    process.exit(1);
  }

  const executable = vpExecutable(repoRoot);
  const packageByWorkspace = new Map<string, string>();
  for (const { workspace } of entries) {
    const ws = workspaces.find((candidate) => candidate.workspace === workspace);
    if (!ws) throw new Error(`generate:all: unknown workspace ${workspace}`);
    // vp dispatches by exact package name; a nameless workspace member cannot
    // dispatch, so it stops the run instead of being skipped.
    if (!ws.name) {
      throw new Error(
        `generate:all: workspace '${workspace}' has no package name; ` +
          `vp dispatch requires exact package names.`,
      );
    }
    packageByWorkspace.set(workspace, ws.name);
  }

  for (const wave of planGeneratorWaves(entries)) {
    const results = await Promise.all(
      wave.map(async ({ workspace, taskKey }) => {
        const pkgName = packageByWorkspace.get(workspace)!;
        const result = await spawnCommand(executable, {
          args: vpTaskArgv(pkgName, taskKey).slice(1),
          cwd: repoRoot,
          stdin: 'null',
          stdout: 'piped',
          stderr: 'piped',
        });
        return { pkgName, taskKey, ...result };
      }),
    );
    for (const { pkgName, taskKey, code, stdout, stderr } of results) {
      if (stdout.byteLength > 0) process.stdout.write(stdout);
      if (stderr.byteLength > 0) process.stderr.write(stderr);
      if (code !== 0) {
        throw new Error(`generate:all: ${pkgName}#${taskKey} exited ${code}`);
      }
    }
  }

  console.log(
    `generate:all: ${entries.length} generator task(s) ok (${entries
      .map(({ workspace, taskKey }) => `${workspace}#${taskKey}`)
      .join(', ')})`,
  );
}

if (import.meta.main) await main();
