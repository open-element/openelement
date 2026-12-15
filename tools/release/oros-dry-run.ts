/** Verify the independent documentation release without a registry write. */
import { execFileSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tarballPath } from '../lib/npm-tarball.ts';
import { readPackage } from '../lib/package-graph.ts';
import { OROS_DIR, RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { parseLineVersion, prereleaseChannel } from '../lib/version.ts';
import { parseTarGz } from '../repo/tarball-inspect.ts';
import { verifyManual } from './pack-surface-scan.ts';
import { alreadyPublished, readPackedCandidate } from './publish-npm-candidate.ts';

export async function dryRunOros(root: string, dispatch?: NodeJS.ProcessEnv) {
  const dir = join(root, OROS_DIR);
  const pkg = await readPackage(dir);
  if (pkg?.name !== '@openelement/oros' || RETAINED_PACKAGE_NAMES.includes(pkg.name)) {
    throw new Error('Expected Oros outside the framework publication set');
  }
  const { name, version } = pkg;
  // The framework exception for 1.0.0 prereleases does not apply to Oros.
  const tag = parseLineVersion(version).prerelease ? prereleaseChannel(version) : 'latest';
  if (!tag) throw new Error(`Unsupported Oros prerelease channel: ${version}`);
  if (
    dispatch &&
    (!['dry-run', 'publish'].includes(dispatch.OPERATION ?? '') ||
      dispatch.INPUT_VERSION !== version ||
      dispatch.INPUT_TAG !== tag ||
      !dispatch.GITHUB_OUTPUT)
  )
    throw Error('Expected an explicit Oros operation, exact version and matching channel');
  const notes = await readFile(join(dir, 'CHANGELOG.md'), 'utf8');
  if (!notes.split(/\r?\n/).includes(`## ${version}`)) {
    throw new Error(`Missing oros/CHANGELOG.md entry for ${version}`);
  }
  execFileSync(process.execPath, [join(dir, 'stage.mjs')], { cwd: root });
  const archive = tarballPath(pkg);
  const candidate = await readPackedCandidate(pkg);
  const { integrity } = candidate;
  const entries = await parseTarGz(await readFile(archive));
  const read = (file: string) => {
    const entry = entries.find((item) => item.path === 'package/' + file);
    return entry && new TextDecoder().decode(entry.data);
  };
  verifyManual(read);
  const { exports, repository, publishConfig } = JSON.parse(read('package.json')!);
  if (
    repository?.url !== 'git+https://github.com/open-element/openelement.git' ||
    repository.directory !== OROS_DIR ||
    publishConfig !== undefined
  )
    throw Error('Oros requires its canonical repository and no publishConfig overrides');
  for (const key of [
    './generator',
    './manual',
    './reference',
    './vite',
    './highlight',
    './highlight.css',
  ]) {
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
  if (dispatch) {
    // Only an explicit publish requests a registry read. A conflict or a
    // non-E404 registry failure aborts before the protected job is eligible.
    const published = dispatch.OPERATION === 'publish' && (await alreadyPublished(candidate));
    await appendFile(
      dispatch.GITHUB_OUTPUT!,
      `archive=${archive}\nintegrity=${integrity}\nnode=${process.versions.node}\npublished=${published}\n`,
    );
  }
  return { name, version, tag, integrity };
}

if (import.meta.main) {
  const dispatch = process.argv[2] === '--dispatch' ? process.env : undefined;
  console.log(JSON.stringify(await dryRunOros(process.cwd(), dispatch)));
}
