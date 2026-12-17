/** Qualify a published subset in a fresh npm consumer outside the checkout. */
import { CONSUMER_NPM_FLAGS } from './consumer-packaged-process.ts';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithOutput } from '../lib/node-command.ts';
import { RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { assertPublicReleaseVersion } from '../lib/version.ts';

async function runInstall(command: string, args: string[], cwd?: string) {
  const result = await runWithOutput(command, args, { cwd });
  return { success: result.success, output: (result.stdout + result.stderr).slice(0, 2000) };
}

export async function qualifyPublishedSubset(
  version: string,
  selected: readonly string[],
  install = runInstall,
): Promise<void> {
  assertPublicReleaseVersion(version);
  const names = selected.map((name) => `@openelement/${name}`);
  if (names.length === 0 || names.some((name) => !RETAINED_PACKAGE_NAMES.includes(name))) {
    throw new Error('published subset requires retained package names');
  }
  const cwd = await mkdtemp(join(tmpdir(), 'openelement-published-subset-'));
  try {
    const dependencies = Object.fromEntries(names.map((name) => [name, version]));
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, dependencies }));
    const result = await install(
      'npm',
      ['install', ...CONSUMER_NPM_FLAGS, '--registry=https://registry.npmjs.org'],
      cwd,
    );
    if (!result.success) throw new Error(`published subset npm install failed:\n${result.output}`);
    for (const name of names) {
      const installed = JSON.parse(
        await readFile(join(cwd, 'node_modules', name, 'package.json'), 'utf8'),
      );
      if (installed.name !== name || installed.version !== version) {
        throw new Error(`npm did not install the requested ${name}@${version}`);
      }
      console.log(`npm installed ${name}@${version}`);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await qualifyPublishedSubset(process.argv[2] ?? '', (process.argv[3] ?? '').split(','));
}
