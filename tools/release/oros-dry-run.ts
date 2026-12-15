/** Verify the independent documentation release without a registry write. */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tarballPath } from '../lib/npm-tarball.ts';
import { readPackage } from '../lib/package-graph.ts';
import { OROS_DIR, RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { parseLineVersion, prereleaseChannel } from '../lib/version.ts';
import { parseTarGz } from '../repo/tarball-inspect.ts';
import { verifyManual } from './pack-surface-scan.ts';
import { readPackedCandidate } from './publish-npm-candidate.ts';

export async function dryRunOros(root: string) {
  const dir = join(root, OROS_DIR);
  const pkg = await readPackage(dir);
  if (pkg?.name !== '@openelement/oros' || RETAINED_PACKAGE_NAMES.includes(pkg.name)) {
    throw new Error('Expected Oros outside the framework publication set');
  }
  const { name, version } = pkg;
  // The framework exception for 1.0.0 prereleases does not apply to Oros.
  const tag = parseLineVersion(version).prerelease ? prereleaseChannel(version) : 'latest';
  if (!tag) throw new Error(`Unsupported Oros prerelease channel: ${version}`);
  const notes = await readFile(join(dir, 'CHANGELOG.md'), 'utf8');
  if (!notes.split(/\r?\n/).includes(`## ${version}`)) {
    throw new Error(`Missing oros/CHANGELOG.md entry for ${version}`);
  }
  execFileSync(process.execPath, [join(dir, 'stage.mjs')], { cwd: root });
  const archive = tarballPath(pkg);
  const { integrity } = await readPackedCandidate(pkg);
  const entries = await parseTarGz(await readFile(archive));
  const read = (file: string) => {
    const entry = entries.find((item) => item.path === 'package/' + file);
    return entry && new TextDecoder().decode(entry.data);
  };
  verifyManual(read);
  const { exports } = JSON.parse(read('package.json')!);
  for (const key of ['./generator', './manual', './reference']) {
    if (typeof exports[key] !== 'string' || !read(exports[key].slice(2))) {
      throw new Error(`Oros archive is missing ${key}`);
    }
  }
  const output = execFileSync(
    'npm',
    [
      'publish',
      archive,
      '--dry-run',
      '--offline',
      '--ignore-scripts',
      '--access',
      'public',
      '--tag',
      tag,
      '--json',
      '--silent',
    ],
    { cwd: dir, encoding: 'utf8' },
  );
  const response = JSON.parse(output);
  const receipt = response[name] ?? response;
  if (receipt.name !== name || receipt.version !== version || receipt.integrity !== integrity) {
    throw new Error('npm dry run did not confirm the staged Oros archive');
  }
  return { name, version, tag, integrity };
}

if (import.meta.main) console.log(JSON.stringify(await dryRunOros(process.cwd())));
