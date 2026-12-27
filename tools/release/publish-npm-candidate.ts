/** Publish inputs derived from the exact archives npm receives. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { satisfies, validRange } from 'semver';
import { join } from 'node:path';
import { runCaptured } from '../lib/node-command.ts';
import {
  readPackages,
  releasePublishOrder,
  topologicalSort,
  type PackageInfo,
  tarballPath,
} from '../lib/package-graph.ts';
import { RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { parseTarGz } from '../lib/tarball-inspect.ts';
import { NpmViewError, npmView } from './npm-release-verifier.ts';

type PackageIdentity = Pick<PackageInfo, 'name' | 'version' | 'dir'>;

interface PackedManifest {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  optionalDependencies?: Record<string, string>;
}

export interface PackedCandidate {
  manifest: PackedManifest;
  integrity: string;
}

export async function readPackedCandidate(pkg: PackageIdentity): Promise<PackedCandidate> {
  return (await readPackedArchive(pkg)).candidate;
}

/** Bind content checks and registry identity to the same compressed bytes. */
export async function readPackedArchive(pkg: PackageIdentity) {
  const bytes = await readFile(tarballPath(pkg));
  const members = new Map<string, Uint8Array>();
  for (const { type, path, data } of await parseTarGz(bytes)) {
    if (type === 'directory') continue;
    if (type !== 'file') throw Error('Unsupported package member: ' + path);
    const relative = path.slice('package/'.length);
    if (!path.startsWith('package/') || members.has(relative))
      throw Error('Invalid or duplicate archive member: ' + path);
    members.set(relative, data);
  }
  const read = (file: string) => {
    const data = members.get(file);
    return data && new TextDecoder().decode(data);
  };
  const source = read('package.json');
  if (source === undefined) {
    throw new Error(`${pkg.name} tarball must contain one readable package/package.json`);
  }
  const manifest = JSON.parse(source) as PackedManifest;
  if (manifest.name !== pkg.name || manifest.version !== pkg.version) {
    throw new Error(`packed manifest does not identify ${pkg.name}@${pkg.version}`);
  }
  const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  return { candidate: { manifest, integrity }, read, members, packedBytes: bytes.byteLength };
}

/** Only npm's explicit E404 is an absence. Every other registry failure stops the release. */
export async function registryIntegrity(
  name: string,
  version: string,
  query = npmView,
): Promise<string | null> {
  try {
    const integrity = await query(`${name}@${version}`, 'dist.integrity');
    if (!/^sha512-[A-Za-z0-9+/]{86}==$/u.test(integrity)) {
      throw new Error(`registry did not return SHA-512 integrity for ${name}@${version}`);
    }
    return integrity;
  } catch (error) {
    if (error instanceof NpmViewError && /\bE404\b/u.test(error.message)) return null;
    throw error;
  }
}

export async function alreadyPublished(
  candidate: PackedCandidate,
  query = registryIntegrity,
): Promise<boolean> {
  const { name, version } = candidate.manifest;
  const observed = await query(name, version);
  if (observed === null) return false;
  if (observed !== candidate.integrity) {
    throw new Error(`registry integrity differs from candidate tarball for ${name}@${version}`);
  }
  return true;
}

/** Parse npm's `versions` field: a JSON list, or the single-version scalar npm returns. */
export function parsePublishedVersions(raw: string, name: string): string[] {
  if (!raw.startsWith('[')) return [raw];
  const versions = JSON.parse(raw) as unknown;
  if (!Array.isArray(versions) || versions.some((version) => typeof version !== 'string')) {
    throw new Error(`registry did not return a list of versions for ${name}`);
  }
  return versions as string[];
}

/** Only npm's explicit E404 is an empty version list; other registry failures stop the publish. */
export async function publishedVersions(
  name: string,
  query: (specifier: string, field: string) => Promise<string> = npmView,
): Promise<readonly string[]> {
  try {
    return parsePublishedVersions(await query(name, 'versions'), name);
  } catch (error) {
    if (error instanceof NpmViewError && /\bE404\b/u.test(error.message)) return [];
    throw error;
  }
}

function hardDependencies(manifest: PackedManifest): [string, string][] {
  const direct = Object.entries(manifest.dependencies ?? {}).filter(
    ([name]) => !Object.hasOwn(manifest.optionalDependencies ?? {}, name),
  );
  const peers = Object.entries(manifest.peerDependencies ?? {}).filter(
    ([name]) => !manifest.peerDependenciesMeta?.[name]?.optional,
  );
  return [...direct, ...peers].map(([name, range]) => {
    const alias = /^npm:(@[^/]+\/[^@]+|[^@]+)@(.+)$/u.exec(range);
    return alias ? [alias[1]!, alias[2]!] : [name, range];
  });
}

/**
 * Workspace-private packages (ADR-0205): compiler/protocol/ui are inlined
 * into the three retained packages and must never appear as a dependency,
 * peer or optional dependency in a packed tarball. `@openelement/*` alone
 * does not imply private — `@openelement/url-pattern-list` is a published
 * external dependency — so the private set is named explicitly.
 */
const PRIVATE_PACKAGE_NAMES = new Set([
  '@openelement/compiler',
  '@openelement/protocol',
  '@openelement/ui',
]);

export async function planPackedPublish(
  candidates: readonly PackedCandidate[],
  publishedVersions: (name: string) => Promise<readonly string[]>,
): Promise<Map<string, string[]>> {
  const selected = new Map(candidates.map(({ manifest }) => [manifest.name, manifest.version]));
  const retained = new Set(RETAINED_PACKAGE_NAMES);
  const published = new Map<string, Promise<readonly string[]>>();
  const dependencies = new Map<string, string[]>();
  for (const { manifest } of candidates) {
    for (const section of [
      manifest.dependencies,
      manifest.peerDependencies,
      manifest.optionalDependencies,
    ]) {
      for (const [key, range] of Object.entries(section ?? {})) {
        // An `npm:<name>@<range>` alias installs <name> under <key>, so the
        // private check resolves the alias target like hardDependencies does.
        const name = /^npm:(@[^/]+\/[^@]+|[^@]+)@(.+)$/u.exec(range)?.[1] ?? key;
        if (PRIVATE_PACKAGE_NAMES.has(name)) {
          throw new Error(
            `${manifest.name}: packed manifest must not depend on private package ${name} ` +
              '(ADR-0205: private packages are inlined, never published dependencies)',
          );
        }
      }
    }
    const before = new Set<string>();
    for (const [name, range] of hardDependencies(manifest)) {
      if (!retained.has(name)) continue;
      if (validRange(range) === null) {
        throw new Error(`${manifest.name}: invalid packed dependency ${name}@${range}`);
      }
      const version = selected.get(name);
      if (version && satisfies(version, range)) {
        before.add(name);
        continue;
      }
      let versions = published.get(name);
      if (!versions) {
        versions = publishedVersions(name);
        published.set(name, versions);
      }
      if (!(await versions).some((observed) => satisfies(observed, range))) {
        throw new Error(
          `${manifest.name}: packed dependency ${name}@${range} must already be published or included in the publish selection`,
        );
      }
    }
    dependencies.set(manifest.name, [...before]);
  }
  const order = topologicalSort(dependencies);
  return new Map(order.map((name) => [name, dependencies.get(name)!]));
}

/** Bind a publish dry run to the clean checkout and the ordered candidate archives. */
export async function cleanPackedSource(repoRoot: string): Promise<string> {
  const status = await runCaptured(
    ['git', 'status', '--porcelain=v1', '--untracked-files=normal'],
    {
      cwd: repoRoot,
    },
  );
  if (status !== '') {
    throw new Error(`Prepacked dry-run requires a clean checkout:\n${status}`);
  }
  return (await runCaptured(['git', 'rev-parse', 'HEAD'], { cwd: repoRoot })).trim();
}

export async function packedDryRunDigest(
  source: string,
  packages: readonly PackageInfo[],
): Promise<string> {
  const archives = await Promise.all(
    packages.map(async (pkg) => {
      const { manifest, integrity } = await readPackedCandidate(pkg);
      return [manifest.name, manifest.version, integrity];
    }),
  );
  return createHash('sha256')
    .update(JSON.stringify([source, archives]))
    .digest('hex');
}

export async function assertPackedDryRun(repoRoot: string, expected: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/u.test(expected)) {
    throw new Error('Missing or invalid same-job publish dry-run digest');
  }
  const source = await cleanPackedSource(repoRoot);
  const packages = releasePublishOrder(await readPackages(join(repoRoot, 'packages')));
  if ((await packedDryRunDigest(source, packages)) !== expected) {
    throw new Error('Same-job publish dry-run digest differs from the checkout or archives');
  }
  console.log(`Checked ${packages.length} archives from npm publish dry-run at ${source}`);
}
