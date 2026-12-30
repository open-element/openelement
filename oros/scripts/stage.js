import { metadata } from '../src/content/core.js';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { writeManual } from '../src/manual.js';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readWorkspacePackageVersions, rewriteWorkspaceProtocol } from './stage-manifest.js';

// Keep the import.meta.main fallback for Node releases that lack it. Mirror
// the tools/lib/is-main-module.ts fallback, including a false result when
// argv[1] is missing or cannot be resolved.
function isMainModule(meta) {
  if (typeof meta.main === 'boolean') return meta.main;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(meta.url));
  } catch {
    return false;
  }
}
const isMain = isMainModule(import.meta);

// One Core run per packaging process. Keep configuration local to this build.
let input;
async function sections() {
  const entries = await metadata([isMain ? 'oros/README.md' : 'packages/*/README.md']);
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
if (isMain) {
  const source = resolve(import.meta.dirname, '..');
  const root = await mkdtemp(join(tmpdir(), 'oros-pack-'));
  try {
    const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
    const { buildOros } = await import('./build.js');
    for (const file of ['README.md', 'LICENSE', 'CHANGELOG.md']) {
      await cp(join(source, file), join(root, file));
    }
    delete manifest.devDependencies;
    delete manifest.scripts;
    const publishedManifest = rewriteWorkspaceProtocol(
      manifest,
      await readWorkspacePackageVersions(resolve(source, '..')),
    );
    await writeFile(join(root, 'package.json'), JSON.stringify(publishedManifest, null, 2) + '\n');
    await buildOros(root);
    await stageManual(root, publishedManifest);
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
