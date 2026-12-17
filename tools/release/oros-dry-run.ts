/** Verify the independent documentation release without a registry write. */
import { execFileSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type PackageInfo, tarballPath, readPackage } from '../lib/package-graph.ts';
import { OROS_DIR, RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { parseLineVersion, prereleaseChannel, releaseSections } from '../lib/version.ts';
import { verifyManual } from './pack-surface-scan.ts';
import { alreadyPublished, readPackedArchive } from './publish-npm-candidate.ts';

export async function stageOros(root: string, pkg: PackageInfo) {
  const dir = pkg.dir;
  execFileSync(process.execPath, [join(dir, 'scripts/stage.js')], { cwd: root });
  const { candidate, read } = await readPackedArchive(pkg);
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
    const entry = exports[key]?.slice(2);
    if (!entry || !read(entry)) {
      throw new Error(`Oros archive is missing ${key}`);
    }
    if (entry.endsWith('.js') && !read(entry.slice(0, -3) + '.d.ts')) {
      throw new Error(`Oros archive is missing declarations for ${key}`);
    }
  }
  return candidate;
}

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
  const sections = releaseSections(await readFile(join(dir, 'CHANGELOG.md'), 'utf8'));
  if (!sections.find((section) => section.heading === version)?.notes) {
    throw new Error(`Missing oros/CHANGELOG.md entry for ${version}`);
  }
  const candidate = await stageOros(root, pkg);
  const { integrity } = candidate;
  const archive = tarballPath(pkg);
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
