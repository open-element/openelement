// Shared version/archive lookup for the packed Beta 3 consumer proof.
// Kept as plain ESM so the verifier (and release tooling) can run it without a
// build step; archive names stay aligned with tools/lib/package-graph.ts
// npmTarballName().
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const CANDIDATE_PACKAGES = ['element', 'router', 'create'];
export const NODE22_VERSION = '22.12.0';
export const NODE22_PACKAGE = `node@${NODE22_VERSION}`;
const EXACT_SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Read the one shared version of the three packed packages from the workspace. */
export async function readProductVersion(repoRoot) {
  const manifests = await Promise.all(
    CANDIDATE_PACKAGES.map(async (name) => {
      const manifest = JSON.parse(
        await readFile(join(repoRoot, 'packages', name, 'package.json'), 'utf8'),
      );
      if (typeof manifest.version !== 'string' || !EXACT_SEMVER.test(manifest.version)) {
        throw new Error(
          `packages/${name}/package.json: "version" must be an exact semver, got ${JSON.stringify(manifest.version)}`,
        );
      }
      return [name, manifest.version];
    }),
  );
  const versions = new Set(manifests.map(([, version]) => version));
  if (versions.size !== 1) {
    throw new Error(
      `Candidate package versions differ: ${manifests.map(([name, version]) => `${name}=${version}`).join(', ')}`,
    );
  }
  return manifests[0][1];
}

/** npm archive name for one candidate package (mirrors npmTarballName). */
export function candidateTarballName(name, version) {
  if (!CANDIDATE_PACKAGES.includes(name)) {
    throw new Error(`Unknown candidate package ${JSON.stringify(name)}`);
  }
  if (typeof version !== 'string' || !EXACT_SEMVER.test(version)) {
    throw new Error(`Invalid candidate version ${JSON.stringify(version)}`);
  }
  return `openelement-${name}-${version}.tgz`;
}

/** Absolute paths of the three candidate tarballs in a candidate directory. */
export function candidateTarballs(candidateDir, version) {
  return CANDIDATE_PACKAGES.map((name) => join(candidateDir, candidateTarballName(name, version)));
}

/** `npm exec` argv that runs `node <args>` on exactly Node 22.12.0. */
export function node22NodeArgs(args) {
  return ['exec', '--yes', `--package=${NODE22_PACKAGE}`, '--', 'node', ...args];
}

/**
 * Shell body that fails closed unless the Node on PATH is 22.12.0 and then
 * runs package scripts through `npm run`. The caller invokes it through
 * `node22ShellArgs`, which puts the temporary 22.12.0 binary first on PATH for
 * both `npm` itself and every `#!/usr/bin/env node` child script. It injects no
 * Node options: the product must support bare Node 22.12.0, and a scaffold's
 * own `test` script keeps its explicit `--experimental-strip-types` flag.
 */
export function node22ScriptsShell(scripts) {
  if (
    !Array.isArray(scripts) ||
    scripts.length === 0 ||
    scripts.some((script) => typeof script !== 'string' || !/^[a-z][a-z0-9:-]*$/i.test(script))
  ) {
    throw new Error('node22ScriptsShell requires non-empty package script names');
  }
  return [
    'set -eu',
    'node -v',
    `test "$(node -v)" = "v${NODE22_VERSION}"`,
    ...scripts.map((script) => `npm run ${script}`),
  ].join('\n');
}

/** `npm exec` argv that runs a shell body with Node 22.12.0 first on PATH. */
export function node22ShellArgs(shell) {
  return ['exec', '--yes', `--package=${NODE22_PACKAGE}`, '--', 'sh', '-c', shell];
}

/**
 * Consumer toolchain pins for the isolated install. They come from the root
 * package.json devDependencies, the same single source the starter templates
 * and root-dev-pins use, so they cannot drift from the verified toolchain.
 */
export async function readConsumerDependencySpecs(repoRoot) {
  const manifest = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'));
  const devDependencies = manifest.devDependencies ?? {};
  return ['vite', 'typescript', '@types/node'].map((name) => {
    const version = devDependencies[name];
    if (typeof version !== 'string' || !EXACT_SEMVER.test(version)) {
      throw new Error(
        `root package.json devDependencies[${JSON.stringify(name)}] must be an exact version, got ${JSON.stringify(version)}`,
      );
    }
    return `${name}@${version}`;
  });
}
