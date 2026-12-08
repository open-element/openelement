#!/usr/bin/env node
/**
 * Root `test` task — the vitest project axis is DERIVED, never hand-written
 * (audit S6-06).
 *
 * The root `package.json` `test` script used to spell the ten node projects as
 * a third hand-written copy of the axis declared in `vitest.config.ts` (the
 * coverage gate's `COVERAGE_PROJECTS` is the second copy, guarded by its own
 * drift test). A project added to the config silently left the root run — and
 * the missing project was invisible precisely because the run stayed green.
 *
 * This script reads `vitest.config.ts`, takes the regular `test` projects (the
 * browser-mode `element-browser` project is gated by its own package task, and
 * the coverage checker declares that rule), and runs vitest with one
 * `--project <name>` per discovered project. There is no project list to
 * maintain: adding a project to the config adds it here.
 *
 * Fail closed: an unparseable config, zero node projects, or duplicate project
 * names exits non-zero instead of running a smaller suite.
 *
 * Usage: node tools/repo/run-root-tests.ts
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { extractVitestProjects, VITEST_CONFIG_PATH } from './check-coverage.ts';
import { spawnCommand } from './node-command.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/** The node projects the root `test` task runs, in config order. */
export function rootTestProjects(configText: string): string[] {
  const projects = extractVitestProjects(configText);
  const nodeProjects = projects.filter((project) => !project.browserEnabled);
  if (nodeProjects.length === 0) {
    throw new Error(
      `${VITEST_CONFIG_PATH}: no node vitest project could be parsed — refusing to run a ` +
        'silently empty root test axis',
    );
  }
  const names = nodeProjects.map((project) => project.name);
  const unique = new Set(names);
  if (unique.size !== names.length) {
    throw new Error(
      `${VITEST_CONFIG_PATH}: duplicate vitest project name(s): ${names
        .filter((name, index) => names.indexOf(name) !== index)
        .join(', ')}`,
    );
  }
  return names;
}

/** The `pnpm` argv that runs exactly the given projects (fail closed when empty). */
export function vitestProjectArgs(projects: readonly string[]): string[] {
  if (projects.length === 0) throw new Error('root tests: no vitest project to run');
  return ['exec', 'vitest', 'run', ...projects.flatMap((project) => ['--project', project])];
}

async function main(): Promise<void> {
  const configText = await readFile(join(repoRoot, VITEST_CONFIG_PATH), 'utf8');
  const projects = rootTestProjects(configText);
  const { code } = await spawnCommand('pnpm', {
    args: vitestProjectArgs(projects),
    cwd: repoRoot,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  });
  process.exitCode = code;
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(`run-root-tests: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
