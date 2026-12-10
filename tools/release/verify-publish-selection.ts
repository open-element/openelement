/** Resolve a release dispatch into an exact SHA, version and retained package selection. */
import { appendFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { assertPublicReleaseVersion } from '../lib/version.ts';
import {
  PACKAGE_CONFIGS,
  readConfigVersion,
  resolvePackageSubset,
} from '../repo/version-bump-targets.ts';
import { gitRef } from './publish-npm-pack.ts';

export async function verifyPublishSelection(
  sha: string,
  inputVersion: string,
  inputPackages: string,
) {
  if (!/^[a-f0-9]{40}$/u.test(sha) || (await gitRef('HEAD')) !== sha) {
    throw new Error('publish selection must match the exact dispatched checkout SHA');
  }
  const paths = inputPackages ? resolvePackageSubset(inputPackages.split(',')) : PACKAGE_CONFIGS;
  const versions = await Promise.all(
    paths.map(async (path) => {
      const version = readConfigVersion(await readFile(path, 'utf8'));
      if (!version) throw new Error(`no release version in ${path}`);
      return version;
    }),
  );
  const version = inputVersion || versions[0]!;
  assertPublicReleaseVersion(version);
  for (const [index, path] of paths.entries()) {
    if (versions[index] !== version)
      throw new Error(`${path} carries ${versions[index]}, expected ${version}`);
  }
  return {
    version,
    packages: paths.map((path) => path.split('/')[1]!),
    complete: paths.length === PACKAGE_CONFIGS.length,
  };
}

if (import.meta.main) {
  const {
    EXPECTED_SHA = '',
    INPUT_VERSION = '',
    INPUT_PACKAGES = '',
    GITHUB_OUTPUT,
    OPERATION,
  } = process.env;
  if (OPERATION !== 'publish' || !GITHUB_OUTPUT) {
    throw new Error(
      'publish selection requires the explicit publish operation and a workflow output path',
    );
  }
  const { version, packages, complete } = await verifyPublishSelection(
    EXPECTED_SHA,
    INPUT_VERSION,
    INPUT_PACKAGES,
  );
  appendFileSync(
    GITHUB_OUTPUT,
    `version=${version}\npackages=${packages.join(',')}\ncomplete=${complete}\n`,
  );
  console.log(`Release selection ${version} at ${EXPECTED_SHA}: ${packages.join(', ')}`);
}
