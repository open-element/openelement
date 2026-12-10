import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'pathe';
import type { Plugin } from 'vite';
import { OPEN_ELEMENT_DIR } from './paths.ts';

const CLI_PROJECT = Symbol('open:publish-invocation');

/** Carry the CLI's launch directory through config loading without ambient state. */
export function publishCliInvocation(project: string): Plugin {
  const plugin = { name: 'open:publish-invocation', [CLI_PROJECT]: project };
  return plugin;
}

export function publishCliProject(plugins: readonly Plugin[]): string | undefined {
  for (const plugin of plugins) {
    if (CLI_PROJECT in plugin && typeof plugin[CLI_PROJECT] === 'string') {
      return plugin[CLI_PROJECT];
    }
  }
  return undefined;
}

export function previousOutputFile(project: string): string {
  return join(project, OPEN_ELEMENT_DIR, 'publish-output.json');
}

/** Save the actual output directory for the next CLI invocation. */
export function rememberPublishOutput(project: string, outputDir: string): void {
  const file = previousOutputFile(project);
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  if (normalize(realpathSync(dir)) !== dir) {
    throw new Error(`Expected a canonical publish metadata directory: ${dir}`);
  }
  const stage = mkdtempSync(join(dir, 'publish-stage-'));
  try {
    const pending = join(stage, 'record.json');
    writeFileSync(pending, JSON.stringify(relative(project, outputDir)), { flag: 'wx' });
    renameSync(pending, file);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
