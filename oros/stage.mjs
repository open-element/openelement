import createGenerator from '@doc-kit/core';
import { setConfig } from '@doc-kit/core/utils/configuration/index.mjs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { writeManual } from './manual.mjs';

// One Core run per packaging process. Keep configuration local to this build.
let input;
async function sections() {
  const config = await setConfig({
    input: [import.meta.main ? 'oros/README.md' : 'packages/*/README.md'],
    target: ['@doc-kit/core/metadata'],
    threads: 1,
  });
  const [entries] = await createGenerator().runGenerators(config);
  return entries.filter((entry) => entry.heading?.data?.text?.startsWith('Offline task — '));
}

export async function stageManual(root, manifest) {
  const entries = await (input ??= sections());
  const path =
    manifest.name === '@openelement/oros'
      ? '/README'
      : '/' + manifest.name.split('/')[1] + '/README';
  const tasks = entries.filter((entry) => entry.path === path);
  if (!tasks.length) throw Error(`${manifest.name}: missing README offline task`);
  return writeManual(tasks, manifest, root);
}

// Pack from a clean staging directory, without requiring a previous Oros release.
if (import.meta.main) {
  const source = import.meta.dirname;
  const root = await mkdtemp(join(tmpdir(), 'oros-pack-'));
  try {
    const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
    for (const file of ['package.json', 'README.md', 'LICENSE', ...manifest.files]) {
      if (file === 'agent-docs' || file === 'agent-docs.json') continue;
      await cp(join(source, file), join(root, file));
    }
    await stageManual(root, manifest);
    const destination = resolve(process.argv[2] ?? source);
    process.stdout.write(
      execFileSync(
        'npm',
        ['pack', '--silent', '--ignore-scripts', '--pack-destination', destination],
        { cwd: root },
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
