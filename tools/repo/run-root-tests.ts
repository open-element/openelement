#!/usr/bin/env node
/**
 * Root `test` task — the vitest project axis is DERIVED, never hand-written
 * (audit S6-06).
 *
 * Vitest resolves the explicit Node projects from the root configuration.
 * Browser-mode projects run through their package tasks. Both the root
 * run and coverage use the same selection.
 *
 * Usage: node tools/repo/run-root-tests.ts [--focus <repo-relative test files...>]
 */
import { join, relative, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawnCommand } from '../lib/node-command.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Open one Vitest context and select the repository's explicit Node projects. */
export async function openNodeTestProjects(root: string) {
  const { createVitest } = await import('vitest/node');
  const vitest = await createVitest('test', {
    root,
    config: join(root, 'vitest.config.ts'),
    watch: false,
    // Focus calls standalone() on this context. Browser projects are only
    // discovered here, so even a headed configuration must not open a page.
    browser: { headless: true },
  });
  try {
    const projects = vitest.projects
      .filter((project) => !project.isRootProject() && !project.isBrowserEnabled())
      .map(({ name }) => name);
    if (!projects.length || projects.some((name) => !name)) {
      throw new Error('vitest.config.ts: expected explicit, named Node test projects');
    }
    if (new Set(projects).size !== projects.length) {
      throw new Error('vitest.config.ts: duplicate Node test project names');
    }
    return { vitest, projects };
  } catch (error) {
    await vitest.close();
    throw error;
  }
}

/** The `pnpm` argv that runs exactly the given projects (fail closed when empty). */
export function vitestProjectArgs(projects: readonly string[]): string[] {
  if (projects.length === 0) throw new Error('root tests: no vitest project to run');
  return ['exec', 'vitest', 'run', ...projects.flatMap((project) => ['--project', project])];
}

// Vitest CLI filters match substrings and can silently ignore one typo in a
// batch. Select the actual discovered specs before giving any of them to Vitest.
export function focusTests<T extends { moduleId: string; project: { name: string } }>(
  specs: readonly T[],
  files: readonly string[],
): T[] {
  if (!files.length) throw new Error('test:focus needs at least one repo-relative test file');
  const missing = new Set(files);
  const selected = specs.filter((spec) => {
    const file = relative(repoRoot, spec.moduleId).split(sep).join('/');
    if (!files.includes(file)) return false;
    missing.delete(file);
    if (spec.project.name === 'www') {
      throw new Error(
        'www tests require vp run --no-cache site:build followed by the www test task',
      );
    }
    return true;
  });
  if (missing.size) {
    throw new Error(
      'Unknown Node test path(s): ' +
        [...missing].join(', ') +
        '. Use exact repo-relative paths. Element browser mode requires browser:test.',
    );
  }
  return selected;
}

async function main(): Promise<void> {
  const { vitest, projects } = await openNodeTestProjects(repoRoot);
  try {
    if (process.argv[2] === '--focus') {
      const nodeSpecs = (await vitest.globTestSpecifications()).filter(({ project }) =>
        projects.includes(project.name),
      );
      const specs = focusTests(nodeSpecs, process.argv.slice(3));
      await vitest.standalone();
      await vitest.runTestSpecifications(specs);
      return;
    }
  } finally {
    await vitest.close();
  }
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
