// Published-manifest preparation for the staged Oros package.
//
// Oros depends on the `@openelement/element` workspace package through pnpm's
// `workspace:` protocol. The staged candidate is packed with `npm pack`, which
// does not rewrite that protocol, so the publish manifest is materialized from
// the workspace package versions before packing and checked fail-closed.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Dependency sections that ship in the published manifest. */
export const PUBLISHED_DEPENDENCY_FIELDS = [
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
];

const WORKSPACE_PROTOCOL = 'workspace:';
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

async function addPackageVersion(versions, directory) {
  let text;
  try {
    text = await readFile(join(directory, 'package.json'), 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return;
    throw error;
  }
  const manifest = JSON.parse(text);
  if (typeof manifest.name !== 'string' || !manifest.name) return;
  // Workspace members without a version (for example the private oros-site)
  // cannot satisfy a dependency on them; omit them rather than failing the scan.
  if (manifest.version === undefined) return;
  if (typeof manifest.version !== 'string' || !EXACT_VERSION.test(manifest.version)) {
    throw new Error(`Oros: ${directory}/package.json has an invalid version`);
  }
  versions.set(manifest.name, manifest.version);
}

/**
 * Read every workspace package name -> version that Oros's publish manifest
 * can reference. The workspace groups mirror pnpm-workspace.yaml; missing
 * optional groups (tools/tests/fixtures) are normal in a minimal fixture.
 */
export async function readWorkspacePackageVersions(repoRoot) {
  const versions = new Map();
  for (const directory of ['oros', 'www', 'oros-site', 'tests/e2e/starter-smoke']) {
    await addPackageVersion(versions, join(repoRoot, directory));
  }
  for (const parent of ['packages', 'tools', 'tests/fixtures']) {
    let entries;
    try {
      entries = await readdir(join(repoRoot, parent), { withFileTypes: true });
    } catch (error) {
      if (error && error.code === 'ENOENT') continue;
      throw error;
    }
    for (const entry of entries
      .filter((candidate) => candidate.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))) {
      await addPackageVersion(versions, join(repoRoot, parent, entry.name));
    }
  }
  return versions;
}

function workspaceRange(specifier, version, name) {
  const range = specifier.slice(WORKSPACE_PROTOCOL.length);
  if (range === '*' || range === '') return `>=${version}`;
  if (range === '^') return `^${version}`;
  if (range === '~') return `~${version}`;
  throw new Error(`Oros: unsupported workspace range ${specifier} for ${name}`);
}

/**
 * Rewrite `workspace:` dependency specifiers in the published dependency
 * sections to concrete semver ranges. Returns a copy; the source manifest is
 * left untouched. Fails closed on an unknown workspace package, an unsupported
 * workspace range, or any residual `workspace:` in the resulting manifest.
 */
export function rewriteWorkspaceProtocol(manifest, workspaceVersions) {
  const published = structuredClone(manifest);
  for (const field of PUBLISHED_DEPENDENCY_FIELDS) {
    const section = published[field];
    if (section === undefined) continue;
    if (typeof section !== 'object' || section === null || Array.isArray(section)) {
      throw new Error(`Oros: published manifest ${field} must be an object`);
    }
    for (const [name, specifier] of Object.entries(section)) {
      if (typeof specifier !== 'string' || !specifier.startsWith(WORKSPACE_PROTOCOL)) continue;
      const version = workspaceVersions.get(name);
      if (typeof version !== 'string' || !EXACT_VERSION.test(version)) {
        throw new Error(
          `Oros: workspace dependency ${name} (${specifier}) has no valid workspace package version`,
        );
      }
      section[name] = workspaceRange(specifier, version, name);
    }
  }
  assertNoWorkspaceProtocol(published);
  return published;
}

/** Fail closed if any field in a manifest to be published still uses workspace:. */
export function assertNoWorkspaceProtocol(manifest) {
  const offending = [];
  for (const [field, section] of Object.entries(manifest)) {
    if (typeof section !== 'object' || section === null || Array.isArray(section)) continue;
    for (const [name, specifier] of Object.entries(section)) {
      if (typeof specifier === 'string' && specifier.includes(WORKSPACE_PROTOCOL)) {
        offending.push(`${field}.${name}=${specifier}`);
      }
    }
  }
  if (offending.length > 0) {
    throw new Error(
      `Oros: published manifest still contains a workspace protocol (${offending.join(', ')})`,
    );
  }
}
