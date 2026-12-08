/**
 * Runs every generator script declared by every workspace.
 *
 * Discovery is canonical (tools/repo/workspace-tasks.ts): the workspace list
 * comes from the root pnpm-workspace.yaml `packages` globs and the generator
 * set from each workspace's `generate:*` package.json scripts. Adding a
 * generator script enrolls it here automatically — there is no list of
 * generators to keep.
 *
 * Ordering is the one fact discovery cannot derive: a generator may READ
 * another generator's output. Those edges are declared once in
 * tools/repo/generator-waves.ts (with the artifact each edge exists for) and
 * this module orders the discovered tasks into waves from that table,
 * failing closed on a stale/cyclic declaration.
 *
 * This module is only the discovery-to-dispatch bridge: each generator task
 * runs as one vp-dispatched task (tools/repo/vp-dispatch.ts), serially, and
 * the first failure stops the run. Classification (--check wiring, emitter
 * rules, orphan detection) stays in check-generator-gates.ts; nothing here
 * re-resolves workspaces or tasks beyond what discovery already produced.
 */
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { spawnCommand } from './node-command.ts';
import { generatorEntries, readWorkspaces } from './workspace-tasks.ts';
import { vpExecutable, vpTaskArgv } from './vp-dispatch.ts';
import { planGeneratorWaves, validateGeneratorDependencies } from './generator-waves.ts';

// The dependency declaration and its planner live in the one owner module; the
// named export keeps the existing import surface for the discovery test.
export { planGeneratorWaves };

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

  // Fail closed BEFORE running anything: a declaration that names a retired
  // generator, a non-generator prerequisite or a cycle would otherwise order
  // the run by a stale truth.
  const declarationFindings = validateGeneratorDependencies(entries);
  if (declarationFindings.length > 0) {
    throw new Error(
      `generate:all: generator dependency declaration is invalid:\n  ${declarationFindings.join(
        '\n  ',
      )}`,
    );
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
